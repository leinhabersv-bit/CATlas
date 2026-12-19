import * as vtopCredentials from '../src/connectors/vtop/vtopPortalCredentials.js';
import {afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi} from 'vitest';
import {PGlite} from '@electric-sql/pglite';
import type {Pool} from 'pg';
import type {Server} from 'node:http';
import {randomBytes} from 'node:crypto';
import {app, runQueuedSync} from '../src/server.js';
import * as persistence from '../src/persistence/sharedStorage.js';
import {SharedStorage, sessionKey} from '../src/persistence/sharedStorage.js';
import * as vtopAuth from '../src/connectors/vtop/vtopAuth.js';
import {VtopConnector} from '../src/connectors/vtop/vtopConnector.js';
import {LmsConnector} from '../src/connectors/lms/lmsConnector.js';
import {VitolConnector} from '../src/connectors/vitol/vitolConnector.js';
import {MoodleError} from '../src/connectors/moodle/moodleClient.js';
import {EventNormalizer} from '../src/adapters/normalizer.js';
import vercelBackend from '../api/backend.js';
import * as queue from '@vercel/queue';
import * as webPush from 'web-push';
import {academicReminderTimes,reminderCandidates,examReminderAt,runExamPush,scheduleExamPush,validPushEndpoint} from '../src/engine/examPush.js';

import {defaultPushPreferences,quietUntil,validPushPreferences} from '../src/domain/pushPreferences.js';

vi.mock('@vercel/queue',{spy:true});
vi.mock('web-push',{spy:true});

let db: PGlite;
let storage: SharedStorage;
let secondInstance: SharedStorage;
let server: Server;
let base: string;

function poolFor(database: PGlite) {
  // PGlite runs the actual SQL engine in-process on one connection. Multiplex
  // standalone queries and transactions without interleaving their commands.
  let tail = Promise.resolve();
  async function acquire() {
    const previous = tail;
    let free!: ()=>void;
    tail = new Promise(resolve=>{free=resolve;});
    await previous;
    return free;
  }
  const query = async (sql:string, values?:unknown[]) => {
    const res = await database.query(sql, values);
    return {...res,rowCount:res.affectedRows || res.rows.length};
  };
  return {
    async query(sql:string, values?:unknown[]) {
      const release = await acquire();
      try {return await query(sql,values);} finally {release();}
    },
    async connect() {return {query,release:await acquire()};},
  } as Pick<Pool,'connect'|'query'>;
}

beforeAll(async ()=>{
  db = new PGlite();
  const pool = poolFor(db);
  const key = randomBytes(32);
  storage = new SharedStorage(pool,key);
  secondInstance = new SharedStorage(pool,key);
  await storage.ready();
  server = app.listen(0,'127.0.0.1');
  server.removeAllListeners('request');
  server.on('request',(req,res)=>req.url?.startsWith('/api/backend?') ? vercelBackend(req,res) : app(req,res));
  await new Promise<void>(resolve=>server.once('listening',resolve));
  base = 'http://127.0.0.1:' + (server.address() as {port:number}).port;
}, 20000);

beforeEach(async ()=>{
  await db.exec('TRUNCATE catalyst_jobs, catalyst_sessions, catalyst_students, catalyst_captcha, catalyst_exam_push, catalyst_exam_push_sent');
  vi.spyOn(persistence,'sharedStorage').mockReturnValue(storage);
  vi.stubEnv('CATALYST_LOCAL_WORKER','true');
  vi.stubEnv('CATALYST_ALLOW_DAILY_SYNC','true');
  vi.stubEnv('CRON_SECRET','synthetic-cron-secret');
});

afterEach(()=>{
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

afterAll(async ()=>{
  server?.closeAllConnections();
  if (server) await new Promise<void>(resolve=>server.close(()=>resolve()));
  await db?.close();
});

function request(route:string, cookie?:string, init:RequestInit={}) {
  return fetch(base+route,{
    ...init,headers:{...(cookie ? {Cookie:cookie} : {}),...init.headers},
  });
}
const post = (body:unknown):RequestInit=>({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
const future = ()=>Date.now()+3600000;

describe('Shared PostgreSQL and queued sync',()=>{
  it('shares classroom data across storage instances without exposing personal events or member IDs',async()=>{
    const leader = {studentId:'LEADER_FIXTURE',name:'Fictional Leader'};
    const member = {studentId:'MEMBER_FIXTURE',name:'Fictional Member'};
    const outsider = {studentId:'OUTSIDER_FIXTURE',name:'Fictional Outsider'};
    const roomId = (await storage.classrooms.apply(leader,{type:'create',name:'Sample Class',courseCode:'TEST1001'}))!;
    const created = (await secondInstance.classrooms.snapshot(leader.studentId)).rooms[0]!;
    expect(created).toMatchObject({id:roomId,name:'Sample Class',userRole:'cr'});
    const joining = {type:'join',token:created.inviteToken} as const;
    await Promise.all([storage.classrooms.apply(member,joining),secondInstance.classrooms.apply(member,joining)]);
    const event = {title:'Fictional class project',kind:'project',date:'2026-12-03',time:'16:30'} as const;
    await expect(storage.classrooms.apply(outsider,{type:'add',roomId,event})).rejects.toMatchObject({status:404});
    const joined = (await storage.classrooms.snapshot(member.studentId)).rooms[0]!;
    expect(joined).toMatchObject({memberCount:2,userRole:'member'});
    expect(JSON.stringify(joined)).not.toMatch(/LEADER_FIXTURE|MEMBER_FIXTURE/);
    const memberId = joined.members.find(person => person.role==='member')!.id;
    const deletion = {type:'delete',roomId,name:created.name} as const;
    await expect(storage.classrooms.apply(member,deletion)).rejects.toMatchObject({status:403});
    await expect(storage.classrooms.apply(outsider,deletion)).rejects.toMatchObject({status:404});
    await expect(storage.classrooms.apply(member,{type:'role',roomId,memberId,role:'moderator'})).rejects.toMatchObject({status:403});
    await storage.classrooms.apply(member,{type:'add',roomId,event:{...event,title:'Fictional suggestion'}});
    expect((await storage.classrooms.snapshot(leader.studentId)).rooms[0]?.deadlines).toHaveLength(0);
    await storage.classrooms.apply(leader,{type:'role',roomId,memberId,role:'moderator'});
    await Promise.all([
      storage.classrooms.apply(leader,{type:'add',roomId,event}),
      secondInstance.classrooms.apply(member,{type:'add',roomId,event:{...event,title:'Helper reminder'}}),
    ]);
    await secondInstance.classrooms.apply(member,{type:'personal-add',event:{...event,title:'Private event'}});
    const seen = await secondInstance.classrooms.snapshot(leader.studentId);
    expect(seen.personalEvents).toEqual([]);
    expect(seen.rooms[0]?.deadlines.map(item=>item.title).sort()).toEqual(['Fictional class project','Helper reminder']);
    expect(seen.rooms[0]?.moderationQueue).toHaveLength(1);
    const project = seen.rooms[0]!.deadlines.find(item=>item.title===event.title)!;
    const reschedule = {type:'edit',roomId,eventId:project.id,revision:0,event:{...event,date:'2026-12-04'}} as const;
    await expect(storage.classrooms.apply(outsider,reschedule)).rejects.toMatchObject({status:404});
    await secondInstance.classrooms.apply(member,reschedule);
    await expect(storage.classrooms.apply(leader,reschedule)).rejects.toMatchObject({status:409});
    const rescheduled = (await storage.classrooms.snapshot(leader.studentId)).rooms[0]?.deadlines.find(item=>item.id===project.id);
    expect(rescheduled).toMatchObject({date:'2026-12-04',revision:1,rescheduledAt:expect.any(String)});
    await storage.mutateRepository(leader.studentId,repo=>{
      repo.setPlannerAlerts(leader.studentId,true);
      repo.markPlannerAlertsRead(leader.studentId,['fixture-alert']);
    });
    const alertState = await secondInstance.getRepository(leader.studentId);
    expect(alertState.plannerAlertsEnabled(leader.studentId)).toBe(true);
    expect(alertState.plannerReadIds(leader.studentId)).toEqual(new Set(['fixture-alert']));
    const complete = {type:'complete',roomId,eventId:project.id,completed:true} as const;
    await expect(storage.classrooms.apply(outsider,complete)).rejects.toMatchObject({status:404});
    await Promise.all([storage.classrooms.apply(member,complete),secondInstance.classrooms.apply(member,complete)]);
    expect((await storage.classrooms.snapshot(member.studentId)).rooms[0]?.deadlines.find(item=>item.id===project.id)?.isCompleted).toBe(true);
    expect((await storage.classrooms.snapshot(leader.studentId)).rooms[0]?.deadlines.find(item=>item.id===project.id)?.isCompleted).toBe(false);
    expect((await storage.classrooms.snapshot(member.studentId)).personalEvents).toHaveLength(1);
    expect(await storage.classrooms.snapshot(outsider.studentId)).toEqual({rooms:[],personalEvents:[]});
    await expect(secondInstance.classrooms.apply(member,deletion)).rejects.toMatchObject({status:403});
    await expect(storage.classrooms.apply(leader,{...deletion,name:'Wrong group name'})).rejects.toMatchObject({status:400});
    expect((await storage.classrooms.snapshot(member.studentId)).rooms[0]?.deadlines).toHaveLength(2);
    await storage.classrooms.apply(leader,deletion);
    expect((await secondInstance.classrooms.snapshot(leader.studentId)).rooms).toEqual([]);
    expect(await secondInstance.classrooms.snapshot(member.studentId)).toMatchObject({
      rooms:[], personalEvents:[{title:'Private event'}],
    });
    await expect(secondInstance.classrooms.apply(outsider,joining)).rejects.toMatchObject({status:404});
  });

  it('uses encrypted expiring login state across independent storage instances and consumes it exactly once',async()=>{
    await storage.putCaptcha('one-attempt',{cookies:['private-fixture-cookie'],csrf:'private-fixture-CSRF'},future());
    const raw = await db.query<{payload:string}>('SELECT payload FROM catalyst_captcha');
    expect(raw.rows[0]?.payload).not.toContain('private-fixture');
    const results = await Promise.all([storage.takeCaptcha('one-attempt'),secondInstance.takeCaptcha('one-attempt')]);
    expect(results.filter(Boolean)).toEqual([{cookies:['private-fixture-cookie'],csrf:'private-fixture-CSRF'}]);
    await storage.putCaptcha('expired',{csrf:'expired-fixture'},Date.now()-1);
    expect(await secondInstance.takeCaptcha('expired')).toBeUndefined();
  });

  it('deduplicates jobs, respects the global lease cap and rejects stale commits after logout',async()=>{
    await storage.createSession('fixture-session','a',{secret:'sentinel-cookie'},future());
    const [first,duplicate] = await Promise.all([
      storage.reserveJob('a','fixture-session','vtop'),
      secondInstance.reserveJob('a','fixture-session','lms'),
    ]);
    expect(first.id).toBe(duplicate.id);
    const claimed = await storage.claimJob(first.id);
    expect(claimed).toMatchObject({status:'running',attempts:1});
    expect(await secondInstance.claimJob(first.id)).toBe('busy');

    for (const owner of ['b','c','d']) {
      const job = await storage.reserveJob(owner,'other-session','vtop');
      expect(await storage.claimJob(job.id)).toMatchObject({status:'running'});
    }
    const waiting = await storage.reserveJob('e','other-session','vtop');
    expect(await secondInstance.claimJob(waiting.id)).toBe('busy');
    expect(await secondInstance.jobForOwner(first.id,'b')).toBeUndefined();

    await secondInstance.deleteSession('fixture-session');
    await storage.finishJob(claimed as Exclude<typeof claimed,string|undefined>,'succeeded','done',{
      revision:0,session:{secret:'rotated'},edit:()=>{throw new Error('Revoked sync must not write');},
    });
    expect(await storage.jobForOwner(first.id,'a')).toMatchObject({status:'auth_required'});
  });

  it('selects only opted-in students with valid sessions for one daily job',async()=>{
    for (const owner of ['yes','no','expired']) {
      await storage.createSession(owner,owner,{owner},owner === 'expired' ? Date.now()-500 : future());
    }
    expect(await storage.dailyEnabled('yes')).toBe(true);
    await storage.setDaily('no',false);
    await storage.setDaily('expired',true);
    await storage.createSession('no-again','no',{owner:'no'},future());
    expect(await storage.dailyEnabled('no')).toBe(false);
    expect(await storage.dailyBatch('2026-11-21')).toEqual([{owner:'yes',id:'yes'}]);
    const job = await storage.reserveJob('yes','yes','all',undefined,'2026-11-21');
    expect(await secondInstance.dailyBatch('2026-11-21')).toEqual([]);
    expect((await secondInstance.reserveJob('yes','yes','all',undefined,'2026-11-21')).id).toBe(job.id);
    expect((await request('/api/internal/daily-sync')).status).toBe(401);
  });

  it('revokes the account and pending CAPTCHA on logout and requires fresh credentials', async () => {
    vi.stubEnv('CATALYST_LOCAL_WORKER','false');
    const fixture = {cookies:['private-fixture'], csrf:'csrf-fixture', createdAt:Date.now()};
    const credentials = {username:'SAMPLE', password:'fictional-password', captchaStr:'MANUAL'};
    const authenticate = vi.spyOn(vtopAuth,'authenticateVtop').mockImplementation(async (id,_student,_pw,_captcha,take)=>{
      if (!await take?.(id)) return {success:false,error:'SESSION_EXPIRED'};
      return {success:true,studentId:'STUDENT_TEST',authorizedID:'server-fixture',cookies:'upstream=private',csrf:'private-csrf'};
    });
    const signIn = (id:string, password = credentials.password) => request('/api/sources/vtop/login',
      'catalyst_login='+id, post({...credentials,sessionId:id,password}));

    await storage.putCaptcha('first-attempt',fixture,future());
    const dayMs = 24 * 60 * 60 * 1000;
    const signedInAt = Date.now() - 2 * dayMs;
    const clock = vi.spyOn(Date,'now').mockReturnValue(signedInAt);
    const initial = await signIn('first-attempt').finally(() => clock.mockRestore());
    expect(initial.status).toBe(200);
    const sessionCookie = initial.headers.getSetCookie()[0]!;
    expect(sessionCookie).toContain('Max-Age=15552000');
    const session = sessionCookie.split(';')[0]!;
    const key = sessionKey(session.split('=')[1]!);
    const saved = await secondInstance.readSession(key);
    expect(saved).toBeDefined();
    expect(JSON.stringify(saved)).not.toContain(credentials.password);
    const {rows} = await db.query<{expires_at:Date}>('SELECT expires_at FROM catalyst_sessions WHERE id=$1',[key]);
    expect(new Date(rows[0]!.expires_at).getTime()).toBe(signedInAt + 180 * dayMs);
    const earlierExpiry = future();
    await db.query('UPDATE catalyst_sessions SET expires_at=$2 WHERE id=$1',[key,new Date(earlierExpiry)]);
    const workspace = await request('/api/workspace',session);
    expect(workspace.status).toBe(200);
    const workspaceData = await workspace.json();
    expect(workspaceData.expiresAt).toBeGreaterThan(earlierExpiry);
    expect(workspace.headers.getSetCookie()[0]).toContain('HttpOnly');
    expect((await secondInstance.readWorkspace(key))?.expiresAt).toBe(workspaceData.expiresAt);
    expect(workspaceData.syncJob).toBeUndefined();
    const retry = await request('/api/sources/sync',session,post({source:'vtop'}));
    expect(retry.status).toBe(503);
    expect((await (await request('/api/workspace',session)).json()).syncJob).toBeUndefined();

    await storage.putCaptcha('old-attempt',fixture,future());
    const logout = await request('/api/sources/vtop/logout',session+'; catalyst_login=old-attempt',{method:'POST'});
    expect(logout.status).toBe(200);
    expect(logout.headers.getSetCookie()).toEqual([
      expect.stringMatching(/catalyst_session=; Path=\/;.*Max-Age=0/),
      expect.stringMatching(/catalyst_login=; Path=\/api;.*Max-Age=0/),
      expect.stringMatching(/catalyst_login=; Path=\/api\/sources\/vtop;.*Max-Age=0/),
    ]);
    expect(await secondInstance.readSession(key)).toBeUndefined();
    expect((await request('/api/workspace',session)).status).toBe(401);
    expect((await signIn('old-attempt')).status).toBe(401);

    await storage.putCaptcha('new-attempt',fixture,future());
    authenticate.mockClear();
    expect((await signIn('new-attempt','')).status).toBe(400);
    expect(authenticate).not.toHaveBeenCalled();
    expect((await signIn('new-attempt')).status).toBe(200);
  });

  it('schedules the push 24 hours before the published time and delivers once per subscribed device',async()=>{
    vi.stubEnv('CATALYST_PUSH_PUBLIC_KEY','fixture-public-key');
    vi.stubEnv('CATALYST_PUSH_PRIVATE_KEY','fixture-private-key');
    vi.stubEnv('VERCEL','1');
    const enqueue=vi.spyOn(queue,'send').mockResolvedValue({messageId:'fixture'});
    const deliver=vi.spyOn(webPush,'sendNotification').mockResolvedValue({statusCode:201,headers:{},body:''});
    const owner='STUDENT_TEST';
    const exam=EventNormalizer.normalizeExam({sourceEventId:'fixture-exam',courseCode:'TEST1001',
      examDate:'2099-12-12',examTime:'14:00'},owner);
    const dueAt=Date.parse('2099-12-11T14:00:00+05:30');
    expect(examReminderAt(exam)).toBe(dueAt);
    expect(examReminderAt({...exam,startsAt:undefined})).toBeUndefined();
    expect(validPushEndpoint('https://fcm.googleapis.com.example.test/fixture')).toBe(false);
    const subscription={endpoint:'https://fcm.googleapis.com/fcm/send/fixture',keys:{p256dh:'a'.repeat(87),auth:'b'.repeat(22)}};
    await storage.saveExamPush(owner,subscription);
    await storage.mutateRepository(owner,repo=>repo.saveEvent(exam));
    await scheduleExamPush(storage,owner,dueAt-62000);
    const message={owner,eventId:exam.id,dueAt};
    expect(enqueue).toHaveBeenCalledExactlyOnceWith('catalyst-exam-push',message,expect.objectContaining({delaySeconds:62}));
    await expect(runExamPush(storage,message,dueAt-65000)).rejects.toThrow('EXAM_PUSH_NOT_DUE_YET');
    expect(deliver).not.toHaveBeenCalled();
    await storage.mutateRepository(owner,repo=>repo.saveEvent({...exam,startsAt:'15:00'}));
    await runExamPush(storage,message,dueAt);
    expect(deliver).not.toHaveBeenCalled();
    await storage.mutateRepository(owner,repo=>repo.saveEvent(exam));
    await Promise.all([runExamPush(storage,message,dueAt-30000),runExamPush(storage,message,dueAt)]);
    expect(deliver).toHaveBeenCalledOnce();
    expect(JSON.parse(deliver.mock.calls[0]![1] as string)).toMatchObject({title:'Exam reminder',url:'/calendar'});
    await storage.mutateRepository(owner,repo=>repo.saveEvent({...exam,status:'cancelled'}));
    await runExamPush(storage,message,dueAt);
    expect(deliver).toHaveBeenCalledOnce();
  });

  it('delivers opted-in academic reminders from persisted verified data without a portal session, suppresses revoked work, and deduplicates reconnect alerts',async()=>{
    vi.stubEnv('CATALYST_PUSH_PUBLIC_KEY','fixture-public-key');
    vi.stubEnv('CATALYST_PUSH_PRIVATE_KEY','fixture-private-key');
    vi.stubEnv('VERCEL','1');
    const enqueue=vi.spyOn(queue,'send').mockResolvedValue({messageId:'fixture'});
    const deliver=vi.spyOn(webPush,'sendNotification').mockResolvedValue({statusCode:201,headers:{},body:''});
    // The module-level spy is shared with the preceding legacy reminder test.
    enqueue.mockClear();deliver.mockClear();
    const owner='ACADEMIC_PUSH_OWNER';
    const now=Date.now();
    const event={...EventNormalizer.normalizeAssignment({sourceEventId:'da-1',courseCode:'TEST1001',deadline:new Date(now+3*3600000).toISOString()},owner),personalCalendarVerified:true};
    const subscription={endpoint:'https://fcm.googleapis.com/fcm/send/academic',keys:{p256dh:'a'.repeat(87),auth:'b'.repeat(22)}};
    await storage.saveExamPush(owner,subscription,now-1000);
    await storage.mutateRepository(owner,repo=>{repo.saveEvent(event);repo.setAcademicPushVisibility(owner,[event]);repo.setPortalReconnect(owner,'vtop',true);repo.setPortalReconnect(owner,'vtop',true);});
    const persisted=await secondInstance.getRepository(owner);
    expect(persisted.getAllNotifications(owner)).toHaveLength(1);
    expect(persisted.academicPushEligible(owner,event.id)).toBe(true);
    await scheduleExamPush(storage,owner,now);
    const reminder=academicReminderTimes(event).find(item=>item.leadMinutes===120)!;
    const message={owner,eventId:event.id,dueAt:reminder.dueAt,leadMinutes:120};
    expect(enqueue).toHaveBeenCalledWith('catalyst-exam-push',message,expect.any(Object));
    await runExamPush(secondInstance,message,reminder.dueAt);
    await runExamPush(secondInstance,message,reminder.dueAt);
    expect(deliver).toHaveBeenCalledOnce();
    const notice=persisted.getAllNotifications(owner)[0]!;
    await runExamPush(storage,{owner,notificationId:notice.id},now+1000);
    expect(deliver).toHaveBeenCalledTimes(2);
    await storage.mutateRepository(owner,repo=>{repo.setAcademicPushVisibility(owner,[]);repo.setPortalReconnect(owner,'vtop',false);});
    await runExamPush(storage,{...message,dueAt:reminder.dueAt},reminder.dueAt);
    await runExamPush(storage,{owner,notificationId:notice.id},now+2000);
    expect(deliver).toHaveBeenCalledTimes(2);
  });

  it('catches up a short-notice quiz without scheduling two overdue reminders, and handles overnight quiet hours in IST',()=>{
    const now=Date.parse('2026-12-14T23:15:00+05:30');
    const quiz=EventNormalizer.normalizeQuiz({sourceEventId:'short',courseCode:'TEST1001',dueDate:new Date(now+10*60000).toISOString()},'OWNER');
    expect(reminderCandidates(quiz,now).map(item=>item.leadMinutes)).toEqual([30]);
    expect(reminderCandidates({...quiz,status:'completed'},now)).toEqual([]);
    const preferences={...defaultPushPreferences,quietEnabled:true};
    expect(quietUntil(preferences,now)).toBe(Date.parse('2026-12-15T07:00:00+05:30'));
    expect(quietUntil(preferences,Date.parse('2026-12-15T10:00:00+05:30'))).toBeUndefined();
    expect(validPushPreferences({...preferences,quietEnd:23})).toBe(false);
  });
  it('stores device preferences independently and rejects another owner',async()=>{
    const sub={endpoint:'https://fcm.googleapis.com/fcm/send/prefs',keys:{p256dh:'a'.repeat(87),auth:'b'.repeat(22)}};
    await storage.saveExamPush('OWNER',sub,Date.now());
    const id=sessionKey(sub.endpoint);
    const prefs={...defaultPushPreferences,quizzes:false};
    expect(await storage.updatePushPreferences('OTHER',id,prefs)).toBe(false);
    expect(await storage.updatePushPreferences('OWNER',id,prefs)).toBe(true);
    expect((await secondInstance.examPushSubscriptions('OWNER'))[0]?.preferences.quizzes).toBe(false);
  });

  it('throttles automatic checks across devices and rejects opt-out, invalid and foreign sessions',async()=>{
    await storage.createSession('auto-session','AUTO_OWNER',{owner:'AUTO_OWNER'},future());
    await storage.setDaily('AUTO_OWNER',false); // Existing account defaults enable scheduled sync; test explicit opt-out.
    expect(await storage.reserveAutomaticJob('AUTO_OWNER','auto-session')).toBeUndefined();
    await storage.setDaily('AUTO_OWNER',true);
    expect(await storage.reserveAutomaticJob('AUTO_OWNER','unknown')).toBeUndefined();
    expect(await storage.reserveAutomaticJob('OTHER','auto-session')).toBeUndefined();
    const results=await Promise.all([storage.reserveAutomaticJob('AUTO_OWNER','auto-session'),secondInstance.reserveAutomaticJob('AUTO_OWNER','auto-session')]);
    const job=results.find(Boolean)!;
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(job.automatic).toBe(true);
    await storage.failUndispatchedJob(job.id);
    expect(await secondInstance.reserveAutomaticJob('AUTO_OWNER','auto-session')).toBeUndefined();
  });

  it('selects only academic-notification subscribers for bounded background checks',async()=>{
    const sub=(id:string)=>({endpoint:'https://fcm.googleapis.com/fcm/send/'+id,keys:{p256dh:'a'.repeat(87),auth:'b'.repeat(22)}});
    for(const owner of ['ACTIVE','LEGACY','OPT_OUT','EXPIRED']){
      await storage.createSession(owner,owner,{owner},owner==='EXPIRED'?Date.now()-1000:future());
      await storage.saveExamPush(owner,sub(owner),owner==='LEGACY'?undefined:Date.now());
    }
    await storage.setDaily('OPT_OUT',false);
    expect(await storage.academicFreshnessBatch(8)).toEqual([{owner:'ACTIVE',id:'ACTIVE'}]);
    const job=await storage.reserveAutomaticJob('ACTIVE','ACTIVE');
    expect(job?.automatic).toBe(true);
    expect(await storage.academicFreshnessBatch(8)).toEqual([]);
  });

  it('returns source-specific outcomes and still queues Sync All after VTOP disconnect',async()=>{
    await storage.putCaptcha('sync-all-attempt',{cookies:['fixture'],csrf:'csrf-fixture',createdAt:Date.now()},future());
    vi.spyOn(vtopAuth,'authenticateVtop').mockImplementation(async (id,_student,_pw,_captcha,take)=>{
      if (!await take?.(id)) return {success:false,error:'SESSION_EXPIRED'};
      return {success:true,studentId:'STUDENT_TEST',authorizedID:'server-fixture',cookies:'upstream=private',csrf:'private-csrf'};
    });
    vi.spyOn(VtopConnector.prototype,'sync').mockResolvedValue({
      source:'vtop',success:true,items:[],normalizedEvents:[],isPartial:false,
      sourceStatus:'live_synced',connectionMethod:'attended_session',fetchedAt:new Date().toISOString(),
    });
    vi.spyOn(VtopConnector.prototype,'fetchPortalAccount').mockRejectedValue(new vtopCredentials.PortalCredentialError('ENDPOINT_UNAVAILABLE','Synthetic credentials page unavailable.'));
    const response=await request('/api/sources/vtop/login','catalyst_login=sync-all-attempt',
      post({sessionId:'sync-all-attempt',username:'SAMPLE',password:'fictional-password',captchaStr:'MANUAL',syncAll:true}));
    expect(response.status).toBe(200);
    const cookie=response.headers.getSetCookie()[0]!.split(';')[0]!;
    const {syncJob}=await response.json();
    expect(syncJob).toMatchObject({source:'all',status:'queued'});
    await vi.waitFor(async()=>{
      const result=await request('/api/sources/sync/'+syncJob.id,cookie);
      expect((await result.json()).job).toMatchObject({status:'succeeded',results:{
        vtop:{state:'verified_empty'}, lms:{state:'upstream_unavailable',dependency:'vtop'}, vitol:{state:'upstream_unavailable',dependency:'vtop'},
      }});
    });
    const disconnected=await request('/api/sources/disconnect',cookie,post({source:'vtop'}));
    expect(disconnected.status).toBe(200);
    const attempt=await request('/api/sources/sync',cookie,post({source:'all'}));
    expect(attempt.status).toBe(202);
    expect(await attempt.json()).toMatchObject({job:{results:{vtop:{state:'queued'},lms:{state:'queued'},vitol:{state:'queued'}}}});
  });

  it('serves a dashboard burst from saved records while a worker waits for the portal',async()=>{
    const event = EventNormalizer.normalizeExam({sourceEventId:'fictional-event',courseCode:'TEST1001',examDate:'2099-12-12'},'STUDENT_TEST');
    let release!:()=>void;
    const upstream = new Promise<void>(resolve=>{release=resolve;});
    const sync = vi.spyOn(VtopConnector.prototype,'sync').mockImplementation(async () => {
      await upstream;
      return {source:'vtop',success:true,items:[],normalizedEvents:[event],
        isPartial:false,sourceStatus:'live_synced',connectionMethod:'attended_session',fetchedAt:new Date().toISOString()};
    });
    await storage.putCaptcha('browser-attempt',{cookies:['private-fixture'],csrf:'csrf-fixture',createdAt:Date.now()},future());
    vi.spyOn(vtopAuth,'authenticateVtop').mockImplementation(async (id,_student,_pw,_captcha,take)=>{
      if (!await take?.(id)) return {success:false,error:'SESSION_EXPIRED'};
      return {success:true,studentId:'STUDENT_TEST',authorizedID:'server-fixture',cookies:'upstream=private',csrf:'private-csrf'};
    });

    const response = await request('/api/sources/vtop/login','catalyst_login=browser-attempt',
      post({sessionId:'browser-attempt',username:'SAMPLE',password:'fictional-password',captchaStr:'MANUAL'}));
    expect(response.status).toBe(200);
    const cookie = response.headers.getSetCookie()[0]!.split(';')[0]!;
    const token = cookie.split('=')[1]!;
    const data = await response.json();
    expect(data).toMatchObject({success:true,report:{status:'connected',isConfigured:true},syncJob:{status:'queued',source:'vtop'}});
    expect(JSON.stringify(data)).not.toMatch(/fictional-password|server-fixture|private-csrf|upstream=private/);
    const id = data.syncJob.id;
    await vi.waitFor(()=>expect(sync).toHaveBeenCalledTimes(1));
    await storage.mutateRepository('STUDENT_TEST',repo=>repo.saveEvent(event));
    const saved = (await secondInstance.readSession<{user:{id:string;studentId:string;name:string}}>(sessionKey(token)))!;
    const secondToken = 'other-fictional-session';
    await storage.createSession(sessionKey(secondToken),'OTHER_TEST',
      {...saved.state,user:{id:'other',studentId:'OTHER_TEST',name:'Other Student'}},future());
    const otherCookie = 'catalyst_session=' + secondToken;
    const requests = await Promise.all(Array.from({length:48},(_,index)=>request('/api/workspace',index % 2 ? otherCookie : cookie)));
    expect(requests.every(item=>item.status===200)).toBe(true);
    const inFlight = await Promise.all(requests.map(item=>item.json()));
    for (const [index, item] of inFlight.entries()) {
      expect(item.events.map((entry:{id:string})=>entry.id)).toEqual(index % 2 ? [] : [event.id]);
      expect(item.user.studentId).toBe(index % 2 ? 'OTHER_TEST' : 'STUDENT_TEST');
      expect(item.syncJob?.id).toBe(index % 2 ? undefined : id);
      expect(JSON.stringify(item)).not.toMatch(/server-fixture|private-csrf|upstream=private/);
    }
    const duplicate = await request('/api/sources/sync',cookie,post({source:'vtop'}));
    expect(duplicate.status).toBe(202);
    expect((await duplicate.json()).job.id).toBe(id);
    expect((await request('/api/sources/sync/'+id)).status).toBe(401);
    expect((await request('/api/sources/sync/'+id,otherCookie)).status).toBe(404);
    const encrypted = await db.query<{payload:string}>('SELECT payload FROM catalyst_sessions');
    expect(encrypted.rows[0]?.payload).not.toMatch(/fictional-password|server-fixture|private-csrf/);
    expect(await secondInstance.readSession(sessionKey(token))).toBeDefined();
    const viaVercel = await request('/api/backend?__catalystRoute=auth/session',cookie);
    expect(await viaVercel.json()).toMatchObject({authenticated:true});

    vi.spyOn(storage,'finishJob').mockRejectedValueOnce(new Error('Temporary database outage'));
    release();
    await vi.waitFor(async()=>{
      expect((await (await request('/api/sources/sync/'+id,cookie)).json()).job).toMatchObject({
        status:'queued',message:'CATlas was temporarily unavailable. Retrying.',
      });
    });
    await vi.waitFor(async()=>{
      expect((await (await request('/api/sources/sync/'+id,cookie)).json()).job.status).toBe('succeeded');
    },{timeout:4000});
    const synced = await (await request('/api/workspace',cookie)).json();
    expect(synced.events).toHaveLength(1);
    expect(synced.syncJob).toBeUndefined();
    expect((await (await request('/api/workspace',otherCookie)).json()).events).toEqual([]);
    expect((await secondInstance.getRepository('STUDENT_TEST')).getAllEvents()).toHaveLength(1);
    expect((await secondInstance.getRepository('OTHER_TEST')).getAllEvents()).toHaveLength(0);
    await runQueuedSync({id});
    expect(sync).toHaveBeenCalledTimes(2);

    const accountLookup = vi.spyOn(VtopConnector.prototype,'fetchPortalAccount');
    await storage.setDaily('OTHER_TEST',false);
    expect((await request('/api/sources/daily-sync',cookie,post({enabled:true}))).status).toBe(200);
    const cron = {headers:{Authorization:'Bearer synthetic-cron-secret'}};
    expect((await (await request('/api/internal/daily-sync',undefined,cron)).json()).queued).toBe(1);
    await vi.waitFor(async()=>{
      const {rows} = await db.query<{status:string;results:unknown}>("SELECT status, results FROM catalyst_jobs WHERE daily_day IS NOT NULL");
      expect(rows[0]).toMatchObject({status:'succeeded',results:{vtop:{state:'synchronized'},lms:{state:'not_connected'},vitol:{state:'not_connected'}}});
    },{timeout:4000});
    expect(sync).toHaveBeenCalledTimes(3);
    expect(accountLookup).not.toHaveBeenCalled();
    expect((await (await request('/api/internal/daily-sync',undefined,cron)).json()).queued).toBe(0);
    expect((await secondInstance.getRepository('STUDENT_TEST')).getAllEvents()).toHaveLength(1);
  }, 15_000);

  it('queues LMS sync in shared mode, maps portal connect errors, and releases failed push test claims', async () => {
    vi.stubEnv('CATALYST_LOCAL_WORKER', 'false');
    vi.stubEnv('CATALYST_PUSH_PUBLIC_KEY', 'fixture-public-key');
    vi.stubEnv('CATALYST_PUSH_PRIVATE_KEY', 'fixture-private-key');
    vi.stubEnv('VERCEL', '1');
    const sendSpy = vi.spyOn(queue, 'send');
    const token = 'shared-hardening-token';
    const key = sessionKey(token);
    const vtop = new VtopConnector();
    vtop.setSession({source:'vtop', cookies:'JSESSIONID=s', authorizedId:'auth-1', csrfToken:'csrf-1', createdAt:new Date().toISOString()}, false, true);
    await storage.createSession(key, 'STUDENT_H', {
      user: {id:'user_student_h', studentId:'STUDENT_H', name:'Student H', vtopConnected:true},
      createdAt: Date.now(),
      vtop: vtop.exportState(),
      lms: new LmsConnector().exportState(),
      vitol: new VitolConnector().exportState(),
    }, future());
    const cookie = 'catalyst_session=' + token;

    // 1. exam-push test failure calls retryExamPush so retry within same minute is not 429
    const subscription = {endpoint:'https://fcm.googleapis.com/fcm/send/device-1', keys:{p256dh:'a'.repeat(87), auth:'b'.repeat(22)}};
    await storage.saveExamPush('STUDENT_H', subscription);
    sendSpy.mockRejectedValueOnce(new Error('Queue down'));
    expect((await request('/api/exam-push/device', cookie, post({endpoint:subscription.endpoint, action:'test'}))).status).toBe(502);
    sendSpy.mockResolvedValueOnce({messageId:'msg-1'});
    expect((await request('/api/exam-push/device', cookie, post({endpoint:subscription.endpoint, action:'test'}))).status).toBe(202);

    // 2. RATE_LIMITED and AUTH_EXPIRED error mapping + state persistence on portal connect routes
    vi.spyOn(LmsConnector.prototype, 'authenticatePublished').mockRejectedValueOnce(
      new MoodleError('RATE_LIMITED', 'Too fast', undefined, Date.now() + 30_000)
    );
    const rateRes = await request('/api/sources/lms/connect', cookie, post({password:'pw'}));
    expect(rateRes.status).toBe(429);
    expect(Number(rateRes.headers.get('Retry-After'))).toBeGreaterThan(0);

    vi.spyOn(VtopConnector.prototype, 'fetchPortalAccountOptions').mockRejectedValueOnce(
      new vtopCredentials.PortalCredentialError('AUTH_EXPIRED', 'VTOP expired')
    );
    expect((await request('/api/sources/vitol/published-accounts', cookie, post({}))).status).toBe(409);

    // 3. LMS connect in shared mode persists session and queues an 'lms' sync job without running sync inline
    vi.spyOn(LmsConnector.prototype, 'authenticatePublished').mockImplementationOnce(async function(this: LmsConnector) {
      this.setSession({source:'lms', cookies:'MoodleSession=lms1', csrfToken:'k1', authorizedId:'42', createdAt:new Date().toISOString()});
    });
    const syncSpy = vi.spyOn(LmsConnector.prototype, 'sync');
    sendSpy.mockResolvedValueOnce({messageId:'lms-job-1'});
    const connectRes = await request('/api/sources/lms/connect', cookie, post({password:'pw'}));
    expect(connectRes.status).toBe(200);
    const connectJson = await connectRes.json() as any;
    expect(connectJson.syncJob).toMatchObject({source:'lms', status:'queued'});
    expect(syncSpy).not.toHaveBeenCalled();

    // 4. keepAlive returns busy while job is active
    const keepAliveBusy = await request('/api/v1/vtop-keepalive', cookie, post({}));
    expect(await keepAliveBusy.json()).toEqual({success:true, alive:true, busy:true});

    // 5. enqueue does not fail job when markDispatched throws after send succeeded
    await db.exec('TRUNCATE catalyst_jobs');
    sendSpy.mockResolvedValueOnce({messageId:'vtop-job-1'});
    vi.spyOn(storage, 'markDispatched').mockRejectedValueOnce(new Error('DB blip'));
    const syncRes = await request('/api/sources/sync', cookie, post({source:'vtop'}));
    expect(syncRes.status).toBe(202);
    const syncJson = await syncRes.json() as any;
    expect((await storage.jobForOwner(syncJson.job.id, 'STUDENT_H'))?.status).toBe('queued');
  });
});
