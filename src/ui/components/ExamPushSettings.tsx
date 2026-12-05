import React, {useEffect,useState} from 'react';
import {Button} from './Button.js';

async function readyServiceWorker(timeoutMs = 5000): Promise<ServiceWorkerRegistration | undefined> {
  if (!('serviceWorker' in navigator) || !navigator.serviceWorker) return undefined;
  const sw = navigator.serviceWorker;
  const existing = await sw.getRegistration();
  if (existing?.active) return existing;
  if (!sw.ready) return existing;
  let timer: number | undefined;
  try {
    return await Promise.race([
      sw.ready,
      new Promise<ServiceWorkerRegistration | undefined>((resolve) => {
        timer = window.setTimeout(() => resolve(existing), timeoutMs);
      }),
    ]);
  } finally {
    window.clearTimeout(timer);
  }
}

export async function currentExamSubscription() {
  if (!('serviceWorker' in navigator) || !navigator.serviceWorker) return undefined;
  const existing = await navigator.serviceWorker.getRegistration();
  if (!existing) return undefined;
  const registration = existing.active ? existing : await readyServiceWorker(2000);
  return registration?.pushManager?.getSubscription();
}

function deviceAction(endpoint:string,action:'status'|'disable'|'test') {
  return fetch('/api/exam-push/device',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({endpoint,action})});
}

export function ExamPushSettings() {
  const supported='serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const [registration,setRegistration]=useState<ServiceWorkerRegistration>();
  const [key,setKey]=useState<Uint8Array<ArrayBuffer>>();
  const [enabled,setEnabled]=useState(false);
  const [loading,setLoading]=useState(supported);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');

  useEffect(()=>{
    if (!supported) return;
    let active=true;
    void (async()=>{
      try {
        const [response,worker]=await Promise.all([fetch('/api/exam-push'),readyServiceWorker()]);
        if (!response.ok) {
          const body=await response.json().catch(()=>null);
          throw new Error(typeof body?.message==='string' ? body.message : 'Exam reminders are temporarily unavailable. Reload CATalyst to try again.');
        }
        const {publicKey}=await response.json();
        if (!publicKey || !worker?.pushManager) throw new Error('Exam reminders are temporarily unavailable. Reload CATalyst to try again.');
        const existing=await worker.pushManager.getSubscription();
        let activeOnDevice=false;
        let statusError='';
        if (existing) {
          const status=await deviceAction(existing.endpoint,'status');
          if (status.status===410) {
            await existing.unsubscribe().catch(()=>false);
          } else if (!status.ok) {
            const body=await status.json().catch(()=>null);
            statusError=typeof body?.message==='string' ? body.message : 'Could not verify exam reminder status on this device.';
          } else {
            activeOnDevice=(await status.json()).enabled===true;
          }
        }
        if (!active) return;
        setRegistration(worker);
        setKey(Uint8Array.from(atob(publicKey.replace(/-/g,'+').replace(/_/g,'/')),char=>char.charCodeAt(0)));
        setEnabled(activeOnDevice);
        if (statusError) setMessage(statusError);
      } catch (err) {
        if (active) setMessage(err instanceof Error && err.message ? err.message : 'Exam reminders are temporarily unavailable. Reload CATalyst to try again.');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return ()=>{active=false;};
  },[supported]);

  const enable=async()=>{
    if (!registration || !key) return;
    setBusy(true);
    setMessage('');
    let subscription: PushSubscription | undefined;
    try {
      // Call subscribe directly from the tap so installed iOS apps can prompt.
      subscription=await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key});
      const response=await fetch('/api/exam-push',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify(subscription.toJSON())});
      if (!response.ok) {
        const body=await response.json().catch(()=>null);
        await subscription.unsubscribe().catch(()=>false);
        setMessage(typeof body?.message==='string' ? body.message : 'Could not save exam reminders on the server. Try again.');
        return;
      }
      setEnabled(true);
      setMessage('Exam reminders are on for this device.');
    } catch {
      if (subscription) await subscription.unsubscribe().catch(()=>false);
      setMessage(Notification.permission==='denied' ? 'Allow notifications for CATalyst in your device or browser settings.'
        : 'Could not enable exam reminders. Try again.');
    } finally {setBusy(false);}
  };

  const update=async(action:'disable'|'test')=>{
    setBusy(true);
    setMessage('');
    try {
      const subscription=await currentExamSubscription();
      if (!subscription) {
        setEnabled(false);
        setMessage('Enable exam reminders again to register this device.');
        return;
      }
      const response=await deviceAction(subscription.endpoint,action);
      if (response.status===410) {
        await subscription.unsubscribe().catch(()=>false);
        setEnabled(false);
        setMessage('This device’s subscription expired. Enable exam reminders again.');
      } else if (response.status===429) {
        setMessage('Wait a minute before sending another test.');
      } else if (!response.ok) {
        setMessage('Could not complete the request. Try again.');
      } else if (action==='disable') {
        await subscription.unsubscribe().catch(()=>false);
        setEnabled(false);
        setMessage('Exam reminders are off for this device.');
      } else {
        setMessage('Test queued for 12 seconds from now. You can close CATalyst.');
      }
    } catch {setMessage('Could not complete the request. Try again.');}
    finally {setBusy(false);}
  };

  return <section className="workspace-panel" aria-labelledby="exam-push-heading">
    <h2 id="exam-push-heading" className="font-semibold">Exam push reminders</h2>
    <p className="workspace-note">Get a phone notification 24 hours before each synced VTOP exam with a published start time. Enable on each device you use.</p>
    {supported ? <div className="flex flex-wrap gap-2">
      {enabled ? <>
        <Button variant="outline" disabled={busy} onClick={()=>void update('test')}>Send test notification</Button>
        <Button variant="ghost" disabled={busy} onClick={()=>void update('disable')}>Turn off on this device</Button>
      </> : <Button disabled={busy || loading || !key} onClick={()=>void enable()}>Enable exam reminders</Button>}
    </div> : <p>On iPhone or iPad, add CATalyst to your Home Screen and open it there to enable reminders. Use a browser with Web Push support on other devices.</p>}
    {message && <p role="status">{message}</p>}
  </section>;
}
