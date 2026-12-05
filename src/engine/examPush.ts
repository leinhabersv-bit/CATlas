import {sendNotification,type PushSubscription} from 'web-push';
import {send} from '@vercel/queue';
import type {CanonicalEvent} from '../domain/types.js';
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

type Reminder = {owner:string; eventId:string; dueAt:number};
type Message = Reminder | {after:string} | {test:{owner:string;id:string}};

export async function scheduleExamPush(store:SharedStorage,owner:string,now=Date.now()) {
  if (!pushKeys() || process.env.VERCEL !== '1' || !await store.hasExamPush(owner)) return;
  const repo=await store.getRepository(owner);
  for (const event of repo.getAllEvents(owner)) {
    const dueAt=examReminderAt(event);
    if (dueAt===undefined || dueAt < now || dueAt > now+2*day) continue;
    const message:Reminder={owner,eventId:event.id,dueAt};
    await send(topic,message,{delaySeconds:Math.ceil((dueAt-now)/1000),retentionSeconds:3*86400,
      idempotencyKey:sessionKey(JSON.stringify(message))});
  }
}

export async function queueExamPushSweep(after='',dayKey?:string) {
  if (!pushKeys() || process.env.VERCEL !== '1') return;
  await send(topic,{after},dayKey ? {idempotencyKey:'sweep-'+dayKey} : undefined);
}

export async function queueExamPushTest(owner:string,id:string) {
  await send(topic,{test:{owner,id}},{delaySeconds:12,retentionSeconds:120});
}

export async function sendExamPush(subscription:PushSubscription, payload:{title:string;body:string;tag:string;url:string}) {
  const vapidDetails=pushKeys();
  if (!vapidDetails || !validExamSubscription(subscription)) throw new Error('Push unavailable.');
  return sendNotification(subscription,JSON.stringify(payload),{vapidDetails,TTL:3600,timeout:8000,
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
      await sendExamPush(device.subscription,{title:'CATalyst test',body:'Exam push notifications work on this device.',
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
    const started=Date.now();
    const chunkSize=5;
    for (let start=0; start<owners.length; start+=chunkSize) {
      if (start>0 && Date.now()-started>=40000) {
        await queueExamPushSweep(owners[start-1]);
        return;
      }
      await Promise.all(owners.slice(start,start+chunkSize).map(owner=>scheduleExamPush(store,owner,now)));
    }
    if (owners.length===50) await queueExamPushSweep(owners[49]);
    return;
  }
  const {owner,eventId,dueAt}=message;
  if (typeof owner!=='string' || typeof eventId!=='string' || !Number.isFinite(dueAt) || now>dueAt+2*60*60*1000) return;
  if (now<dueAt) {
    if (dueAt-now<=3*day && process.env.VERCEL==='1') {
      const repo=await store.getRepository(owner);
      const event=repo.getAllEvents(owner).find(item=>item.id===eventId);
      if (event && examReminderAt(event)===dueAt && await store.hasExamPush(owner)) {
        await send(topic,{owner,eventId,dueAt},{delaySeconds:Math.max(1,Math.ceil((dueAt-now)/1000)),retentionSeconds:3*86400});
      }
    }
    return;
  }
  const repo=await store.getRepository(owner);
  const event=repo.getAllEvents(owner).find(item=>item.id===eventId);
  if (!event || examReminderAt(event)!==dueAt) return;
  const tag=sessionKey(JSON.stringify({eventId,dueAt}));
  let failed=false;
  for (const {id,subscription} of await store.examPushSubscriptions(owner)) {
    const key=sessionKey(owner+':'+id+':'+tag);
    if (!await store.claimExamPush(key,dueAt+2*day)) continue;
    try {
      await sendExamPush(subscription,{title:'Exam reminder',body:'A VTOP exam is coming up. Open CATalyst for details.',tag,url:'/calendar'});
    } catch(error) {
      const status=(error as {statusCode?:number}).statusCode;
      if (status===404 || status===410) await store.deleteExamPush(owner,id);
      else { await store.retryExamPush(key); failed=true; }
    }
  }
  if (failed) throw new Error('Some exam reminders could not be sent.');
}
