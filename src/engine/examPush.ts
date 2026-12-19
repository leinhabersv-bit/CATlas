import {sendNotification,type PushSubscription} from 'web-push';
import {send} from '@vercel/queue';
import type {CanonicalEvent, NotificationRecord} from '../domain/types.js';
import type {AcademicEventRepository} from '../persistence/repository.js';
import {quietUntil} from '../domain/pushPreferences.js';
import {type SharedStorage, sessionKey} from '../persistence/sharedStorage.js';

const day = 24 * 60 * 60 * 1000;
const topic = 'catalyst-exam-push';
const endpointHosts = new Set(['fcm.googleapis.com','updates.push.services.mozilla.com']);

export function pushKeys() {
  const publicKey = process.env.CATALYST_PUSH_PUBLIC_KEY;
  const privateKey = process.env.CATALYST_PUSH_PRIVATE_KEY;
  return publicKey && privateKey ? {publicKey,privateKey,subject:'https://catalystcc.vercel.app/'} : undefined;
}

export function validPushEndpoint(value:unknown): value is string {
  if (typeof value !== 'string' || value.length > 2048) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port && !url.hash &&
      (endpointHosts.has(url.hostname) || url.hostname.endsWith('.push.apple.com') || url.hostname.endsWith('.notify.windows.com'));
  } catch { return false; }
}

export function validExamSubscription(value:unknown): value is PushSubscription {
  const sub=value as Partial<PushSubscription> | undefined;
  return validPushEndpoint(sub?.endpoint) && /^[A-Za-z0-9_-]{87}$/.test(sub?.keys?.p256dh ?? '') &&
    /^[A-Za-z0-9_-]{22}$/.test(sub?.keys?.auth ?? '');
}

export function examReminderAt(event:CanonicalEvent) {
  if (event.origin !== 'vtop' || event.provenance !== 'official' ||
      !['cat','fat','exam'].includes(event.kind) || !['scheduled','moved'].includes(event.status) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(event.startsOn ?? '') || !/^([01]\d|2[0-3]):[0-5]\d$/.test(event.startsAt ?? '')) return undefined;
  const start=Date.parse(`${event.startsOn}T${event.startsAt}:00+05:30`);
  return Number.isFinite(start) ? start-day : undefined;
}

type Reminder = {owner:string; eventId:string; dueAt:number;leadMinutes?:number};
type Alert = {owner:string;notificationId:string;deviceId?:string;notBefore?:number};
type Message = Reminder | Alert | {after:string} | {scheduleOwner:string} | {test:{owner:string;id:string}};
const hour=60*60*1000;
type Device = Awaited<ReturnType<SharedStorage['examPushSubscriptions']>>[number];
function eventCategory(origin:string):'exams'|'assignments'|'quizzes'{return origin==='lms'?'assignments':origin==='vitol'?'quizzes':'exams';}
export function reminderCandidates(event:CanonicalEvent,now:number){
  const all=academicReminderTimes(event).filter(item=>item.target>now);
  const upcoming=all.filter(item=>item.dueAt>=now);
  if(upcoming.length)return upcoming;
  const latest=all.sort((a,b)=>b.dueAt-a.dueAt)[0];
  return latest&&now-latest.dueAt<=2*hour?[latest]:[];
}
export function academicReminderTimes(event:CanonicalEvent) {
  if(event.provenance!=='official'||!['scheduled','moved'].includes(event.status))return [];
  const exam=examReminderAt(event);
  const target=event.origin==='vtop' && exam!==undefined ? exam+day : (event.origin==='lms'||event.origin==='vitol') && event.dueAt ? Date.parse(event.dueAt) : NaN;
  if(!Number.isFinite(target))return [];
  const leads=event.origin==='vtop'?[60]:event.origin==='lms'?[1440,120]:[60,30];
  return leads.map(leadMinutes=>({leadMinutes,dueAt:target-leadMinutes*60000,target}));
}
const alertTypes=new Set(['new_event','quiz_published','schedule_changed','seating_allotted','deadline_moved','event_cancelled','source_health_alert']);
function alertPayload(repo:AcademicEventRepository,owner:string,notification:NotificationRecord,now:number){
  if(notification.userId!==owner||notification.channel!=='in_app'||!alertTypes.has(notification.notificationType)||notification.isRead||Date.parse(notification.createdAt)<now-day)return;
  const tag=sessionKey(notification.idempotencyKey);
  if(notification.notificationType==='source_health_alert'){
    const source=notification.payload?.source;
    if(typeof source!=='string'||!['vtop','lms','vitol'].includes(source)||!repo.portalReconnectPending(owner,source))return;
    return {title:'Reconnect '+source.toUpperCase(),body:'University sign-in expired. Open CATlas to reconnect; saved reminders still work.',url:'/sources',tag};
  }
  if(!notification.eventId)return;
  const event=repo.getAllEvents(owner).find(item=>item.id===notification.eventId);
  if(!event||event.ownerUserId!==owner||!repo.academicPushEligible(owner,event.id)||event.currentVersion!==notification.eventVersion)return;
  if(event.status==='completed'||(event.status==='cancelled'&&notification.notificationType!=='event_cancelled'))return;
  const url=event.origin==='lms'?'/assignments':event.origin==='vitol'?'/quizzes':'/calendar';
  const label=event.origin==='lms'?'assignment':event.origin==='vitol'?'quiz':'exam';
  if(notification.notificationType==='new_event'||notification.notificationType==='quiz_published'){
    if(event.dueAt&&Date.parse(event.dueAt)<=now)return;
    if(event.origin==='vtop'&&examReminderAt(event)!==undefined&&examReminderAt(event)!+day<=now)return;
    return {title:'New '+label,body:'New academic work was found in your latest sync. Open CATlas for details.',url,tag};
  }
  const title=notification.notificationType==='deadline_moved'?'Deadline updated':notification.notificationType==='seating_allotted'?'Exam seating updated':notification.notificationType==='event_cancelled'?'Assessment cancelled':'Academic schedule updated';
  return {title,body:'Details changed in your latest university sync. Open CATlas to review.',url,tag};
}

export async function scheduleExamPush(store:SharedStorage,owner:string,now=Date.now()) {
  if (!pushKeys() || process.env.VERCEL !== '1' || !await store.hasExamPush(owner)) return;
  const repo=await store.getRepository(owner);
  const devices=await store.examPushSubscriptions(owner);
  const academic=devices.filter(device=>typeof device.academicSince==='number');
  for (const event of repo.getAllEvents(owner)) {
    const dueAt=examReminderAt(event);
    const reminders:Reminder[]=[];
    if(dueAt!==undefined)reminders.push({owner,eventId:event.id,dueAt});
    if(academic.some(device=>device.preferences[eventCategory(event.origin)]) && repo.academicPushEligible(owner,event.id))for(const reminder of reminderCandidates(event,now))reminders.push({owner,eventId:event.id,dueAt:reminder.dueAt,leadMinutes:reminder.leadMinutes});
    for(const message of reminders){
      if((message.dueAt<now&&message.leadMinutes===undefined)||message.dueAt>now+2*day)continue;
      await send(topic,message,{delaySeconds:Math.max(0,Math.ceil((message.dueAt-now)/1000)),retentionSeconds:3*86400,idempotencyKey:sessionKey(JSON.stringify(message))});
    }
  }
  if(academic.length){
    const earliest=Math.min(...academic.map(device=>device.academicSince!));
    const alerts=repo.getAllNotifications(owner).filter(n=>Date.parse(n.createdAt)>=earliest&&alertPayload(repo,owner,n,now)).slice(0,40);
    for(const notification of alerts){const message:Alert={owner,notificationId:notification.id};await send(topic,message,{retentionSeconds:86400,idempotencyKey:sessionKey(JSON.stringify(message))});}
  }
}

export async function queueExamPushSweep(after='',dayKey?:string) {
  if (!pushKeys() || process.env.VERCEL !== '1') return;
  await send(topic,{after},dayKey ? {idempotencyKey:'sweep-'+dayKey} : undefined);
}

export async function queueExamPushTest(owner:string,id:string) {
  await send(topic,{test:{owner,id}},{delaySeconds:12,retentionSeconds:120});
}

export async function sendExamPush(subscription:PushSubscription, payload:{title:string;body:string;tag:string;url:string},ttl=3600) {
  const vapidDetails=pushKeys();
  if (!vapidDetails || !validExamSubscription(subscription)) throw new Error('Push unavailable.');
  return sendNotification(subscription,JSON.stringify(payload),{vapidDetails,TTL:Math.max(0,Math.min(3600,Math.floor(ttl))),timeout:8000,
    topic:sessionKey(payload.tag).slice(0,32)});
}

export async function runExamPush(store:SharedStorage,raw:unknown,now=Date.now()) {
  if (!pushKeys() || !raw || typeof raw !== 'object') return;
  const message=raw as Message;
  if ('test' in message) {
    const {owner,id}=message.test || {};
    if (typeof owner!=='string' || typeof id!=='string') return;
    const device=(await store.examPushSubscriptions(owner)).find(item=>item.id===id);
    if (!device) return;
    try {
      await sendExamPush(device.subscription,{title:'CATlas test',body:'CATlas push notifications work on this device.',
        tag:'catalyst-test',url:'/settings'});
    } catch(error) {
      const status=(error as {statusCode?:number}).statusCode;
      if (status===404 || status===410) await store.deleteExamPush(owner,id);
      else throw error;
    }
    return;
  }
  if ('after' in message) {
    if (typeof message.after !== 'string') return;
    if (!message.after) await store.sweepExamPush();
    const owners=await store.examPushOwners(message.after);
    for(const owner of owners)await send(topic,{scheduleOwner:owner},{retentionSeconds:86400,idempotencyKey:sessionKey('owner-sweep:'+owner+':'+Math.floor(now/day))});
    if (owners.length===50) await queueExamPushSweep(owners[49]);
    return;
  }
  if('scheduleOwner' in message){if(typeof message.scheduleOwner==='string')await scheduleExamPush(store,message.scheduleOwner,now);return;}
  if ('notificationId' in message) {
    const {owner,notificationId,deviceId,notBefore}=message;
    if(typeof owner!=='string'||typeof notificationId!=='string'||(deviceId!==undefined&&typeof deviceId!=='string'))return;
    if(notBefore!==undefined&&now<notBefore-1000)throw new Error('PUSH_NOT_DUE_YET');
    const repo=await store.getRepository(owner);
    const notification=repo.getAllNotifications(owner).find(item=>item.id===notificationId);
    const payload=notification&&alertPayload(repo,owner,notification,now);
    if(!notification||!payload)return;
    const isReconnect=notification.notificationType==='source_health_alert';
    const isNew=notification.notificationType==='new_event'||notification.notificationType==='quiz_published';
    const event=notification.eventId?repo.getAllEvents(owner).find(item=>item.id===notification.eventId):undefined;
    const eligible=(device:Device)=>typeof device.academicSince==='number'&&device.academicSince<=Date.parse(notification.createdAt)&&(!deviceId||device.id===deviceId)&&(isReconnect?device.preferences.reconnect:!!event&&device.preferences[eventCategory(event.origin)]&&(isNew||device.preferences.changes));
    const deferred=new Set<string>();
    for(const device of await store.examPushSubscriptions(owner)){
      if(!eligible(device))continue;
      const next=quietUntil(device.preferences,now);
      if(next!==undefined){
        deferred.add(device.id);
        if(next<Date.parse(notification.createdAt)+day){
          const later:Alert={owner,notificationId,deviceId:device.id,notBefore:next};
          await send(topic,later,{delaySeconds:Math.ceil((next-now)/1000),retentionSeconds:86400,idempotencyKey:sessionKey(JSON.stringify(later))});
        }
      }
    }
    await deliverToDevices(store,owner,payload,now+2*day,device=>eligible(device)&&!deferred.has(device.id));
    return;
  }
  const {owner,eventId,dueAt,leadMinutes}=message;
  if (typeof owner!=='string' || typeof eventId!=='string' || !Number.isFinite(dueAt) || now>dueAt+2*60*60*1000) return;
  if (now < dueAt - 60_000) throw new Error('EXAM_PUSH_NOT_DUE_YET');
  const repo=await store.getRepository(owner);
  const event=repo.getAllEvents(owner).find(item=>item.id===eventId);
  if(!event)return;
  if(leadMinutes!==undefined){
    const reminder=academicReminderTimes(event).find(item=>item.dueAt===dueAt&&item.leadMinutes===leadMinutes);
    if(!reminder||now>=reminder.target||!repo.academicPushEligible(owner,eventId))return;
    const title=event.origin==='lms'?'Assignment reminder':event.origin==='vitol'?'Quiz closing soon':'Exam reminder';
    const url=event.origin==='lms'?'/assignments':event.origin==='vitol'?'/quizzes':'/calendar';
    await deliverToDevices(store,owner,{title,body:'Based on your last verified sync. Open CATlas for the published time.',url,tag:sessionKey(JSON.stringify({eventId,dueAt,leadMinutes}))},dueAt+2*day,device=>typeof device.academicSince==='number'&&device.preferences[eventCategory(event.origin)],Math.floor((reminder.target-now)/1000));
    return;
  }
  if(examReminderAt(event)!==dueAt)return;
  const tag=sessionKey(JSON.stringify({eventId,dueAt}));
  await deliverToDevices(store,owner,{title:'Exam reminder',body:'A VTOP exam is coming up. Open CATlas for details.',tag,url:'/calendar'},dueAt+2*day,device=>!device.academicSince||device.preferences.exams);
}

async function deliverToDevices(store:SharedStorage,owner:string,payload:{title:string;body:string;tag:string;url:string},expiresAt:number,eligible:(device:Awaited<ReturnType<SharedStorage['examPushSubscriptions']>>[number])=>boolean,ttl=3600){
  let failed=false;
  for(const device of await store.examPushSubscriptions(owner)){
    if(!eligible(device))continue;
    const {id,subscription}=device;
    const tag=payload.tag;
    const key=sessionKey(owner+':'+id+':'+tag);
    if (!await store.claimExamPush(key,expiresAt)) continue;
    try {
      await sendExamPush(subscription,payload,ttl);
    } catch(error) {
      const status=(error as {statusCode?:number}).statusCode;
      if (status===404 || status===410) await store.deleteExamPush(owner,id);
      else { await store.retryExamPush(key); failed=true; }
    }
  }
  if (failed) throw new Error('Some exam reminders could not be sent.');
}
