import {describe,it,expect,afterAll,beforeAll,vi} from 'vitest';
import type {Server} from 'node:http';
import {app} from '../src/server.js';
import {SharedStorage} from '../src/persistence/sharedStorage.js';
import {PGlite} from '@electric-sql/pglite';
import {randomBytes,randomUUID} from 'node:crypto';
import {EventNormalizer} from '../src/adapters/normalizer.js';
import {AcademicEventRepository} from '../src/persistence/repository.js';
import {ChangeDetector} from '../src/engine/changeDetector.js';
import {NotificationGenerator} from '../src/engine/notificationGenerator.js';

let server:Server;
let base:string;
beforeAll(async()=>{
  server=app.listen(0,'127.0.0.1');
  await new Promise<void>(resolve=>server.once('listening',resolve));
  const addr=server.address();if(!addr||typeof addr==='string')throw Error('Missing local address');
  base='http://127.0.0.1:'+addr.port;
});
afterAll(async()=>{if(server)await new Promise<void>(resolve=>server.close(()=>resolve()));});
describe('Backend error contracts',()=>{
  it('returns JSON for unknown modifying API routes',async()=>{
    const r=await fetch(base+'/api/nonexistent',{method:'POST'});expect(r.status).toBe(404);expect(await r.json()).toMatchObject({success:false,error:'NOT_FOUND'});
  });
  it('rejects malformed JSON with a client error instead of a server failure',async()=>{
    const r=await fetch(base+'/api/sources/sync',{method:'POST',headers:{'Content-Type':'application/json'},body:'{'});expect(r.status).toBe(400);expect(await r.json()).toMatchObject({success:false});
  });
  it('does not expose retired Microsoft connector endpoints',async()=>{
    for(const path of ['availability','status','teams','schedule']){
      const r=await fetch(base+'/api/microsoft/'+path);expect(r.status).toBe(404);expect(await r.json()).toMatchObject({success:false,error:'NOT_FOUND'});
    }
    for(const path of ['start','complete','discover']){
      const r=await fetch(base+'/api/microsoft/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});expect(r.status).toBe(404);
    }
  });
});
describe('Shared storage recovery',()=>{
  it('recovers an expired lease and carries only same-owner Microsoft connection through session rotation',async()=>{
    const pg=new PGlite();
    try{
      // PGlite is an isolated embedded Postgres; advisory locks are no-ops in this single connection fixture.
      const query=async(sql:string,args:any[]=[])=>{
        if(sql.includes('pg_advisory_xact_lock'))return {rows:[],rowCount:0};
        const r=await pg.query(sql,args);return {rows:r.rows,rowCount:r.affectedRows??r.rows.length};
      };
      const pool={query,connect:async()=>({query,release:()=>{}})};
      const db=new SharedStorage(pool as any,randomBytes(32));
      await db.createSession('old','student-a',{user:'synthetic'},Date.now()+60000);
      const job=await db.reserveJob('student-a','old','all');
      await query("UPDATE catalyst_jobs SET status='running',lease_until=now()-interval '1 minute',lease_id=$2 WHERE id=$1",[job.id,randomUUID()]);
      expect((await db.readSyncStatus('old',job.id))?.job?.status).toBe('failed');
      expect(await db.activeJob('student-a')).toBeUndefined();
      const ms={kind:'connected',email:'synthetic@vitstudent.ac.in',refresh:'synthetic-token'};
      expect(await db.writeMicrosoft('old',null,ms)).toBeTruthy();
      await db.createSession('new','student-a',{user:'synthetic'},Date.now()+60000,'old');
      expect((await db.readMicrosoft('new'))?.state).toEqual(ms);
      expect(await db.readMicrosoft('old')).toBeUndefined();
      await db.createSession('different','student-b',{user:'synthetic'},Date.now()+60000,'new');
      expect(await db.readMicrosoft('different')).toBeUndefined();
    }finally{await pg.close();}
  },20000);
});

describe('Academic event data integrity',()=>{
  const setup=()=>{const repo=new AcademicEventRepository(null);return {repo,detector:new ChangeDetector(repo,new NotificationGenerator(repo))};};
  const raw={sourceEventId:'synthetic-assignment',assignmentName:'Synthetic assignment',courseCode:'TEST1001',classId:'CH01',deadline:'2026-12-03T20:00:00Z'};
  it('keeps completed work completed when a later calendar has no verified completion state',()=>{
    const {repo,detector}=setup();
    const make=(completed:boolean|undefined,at:string)=>({...EventNormalizer.normalizeAssignment({...raw,isCompleted:completed},'OWNER',at),semesterId:'SEM'});
    const old=make(true,'2026-12-01T00:00:00Z');
    detector.processEvent(old);
    expect(detector.processEvent(make(undefined,'2026-12-02T00:00:00Z')).hasChanged).toBe(false);
    expect(repo.getBySourceEventId(raw.sourceEventId,'OWNER')?.status).toBe('completed');
    detector.processEvent(make(false,'2026-12-03T00:00:00Z'));
    expect(repo.getBySourceEventId(raw.sourceEventId,'OWNER')?.status).toBe('scheduled');
  });
  it('does not remove a known quiz close time when only the opening event returns',()=>{
    const {repo,detector}=setup();
    const make=(dueDate:string|undefined,at:string)=>({...EventNormalizer.normalizeQuiz({sourceEventId:'quiz',quizTitle:'Quiz',opensAt:'2026-12-03T00:00:00Z',dueDate},'OWNER',at),semesterId:'SEM'});
    detector.processEvent(make('2026-12-05T00:00:00Z','2026-12-01T00:00:00Z'));
    expect(detector.processEvent(make(undefined,'2026-12-02T00:00:00Z')).hasChanged).toBe(false);
    expect(repo.getBySourceEventId('quiz','OWNER')?.dueAt).toBe('2026-12-05T00:00:00.000Z');
  });
  it('does not mark a newer exam missing when an older batch arrives',()=>{
    const {repo,detector}=setup();
    const exam=(id:string,at:string)=>EventNormalizer.normalizeExam({sourceEventId:id,courseCode:'TEST1001',semesterId:'SEM',examDate:'2026-12-12'},'OWNER',at);
    detector.processEvent(exam('newer','2026-12-03T00:00:00Z'));
    detector.processBatch('vtop',[exam('other','2026-12-01T00:00:00Z')]);
    expect(repo.getBySourceEventId('newer','OWNER')?.status).toBe('scheduled');
  });
  it('keeps assessments absent from a bounded Moodle calendar',()=>{
    const {repo,detector}=setup();
    const make=(id:string)=>({...EventNormalizer.normalizeAssignment({...raw,sourceEventId:id},'OWNER','2026-12-03T00:00:00Z'),semesterId:'SEM'});
    detector.processEvent(make('old'));detector.processBatch('lms',[make('new')]);
    expect(repo.getBySourceEventId('old','OWNER')?.status).toBe('scheduled');
  });
  it('formats new assignment alerts in IST even across midnight',()=>{
    const {repo,detector}=setup();
    detector.processEvent(EventNormalizer.normalizeAssignment(raw,'OWNER','2026-12-01T00:00:00Z'));
    expect(JSON.stringify(repo.snapshot().notifications)).toContain('2026-12-04 01:30');
  });
});

import {readPageRoute} from '../src/pageRoute.js';
import {readFileSync} from 'node:fs';
describe('Retired Teams integration',()=>{
  it('routes old Teams bookmarks to the dashboard',()=>expect(readPageRoute('/teams').screen).toBe('dashboard'));
  it('removes Microsoft Teams from public navigation and sources',()=>{
    for(const path of ['src/ui/App.tsx','src/ui/components/SyncButton.tsx','src/ui/screens/SourcesScreen.tsx'])expect(readFileSync(path,'utf8')).not.toMatch(/Microsoft Teams|TeamsScreen|onOpenTeams|teamsStatus/);
  });
});
