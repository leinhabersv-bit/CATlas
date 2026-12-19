import React, {useEffect,useState} from 'react';
import {Button} from './Button.js';

export async function currentExamSubscription() {
  const registration=await navigator.serviceWorker?.getRegistration();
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
    if (!navigator.onLine) {
      setLoading(false);
      setMessage('Connect to the internet to manage exam reminders.');
      return;
    }
    let active=true;
    void (async()=>{
      try {
        const [response,worker]=await Promise.all([fetch('/api/exam-push'),navigator.serviceWorker.getRegistration()]);
        if (!response.ok) throw new Error();
        const {publicKey}=await response.json();
        if (!publicKey || !worker?.pushManager) throw new Error();
        const existing=await worker.pushManager.getSubscription();
        const status=existing ? await deviceAction(existing.endpoint,'status') : undefined;
        const activeOnDevice=status?.ok && (await status.json()).enabled===true;
        if (!active) return;
        setRegistration(worker);
        setKey(Uint8Array.from(atob(publicKey.replace(/-/g,'+').replace(/_/g,'/')),char=>char.charCodeAt(0)));
        setEnabled(!!activeOnDevice);
      } catch {
        if (active) setMessage('Exam reminders are temporarily unavailable. Reload CATlas to try again.');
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
    try {
      // Call subscribe directly from the tap so installed iOS apps can prompt.
      const subscription=await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key});
      const response=await fetch('/api/exam-push',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify(subscription.toJSON())});
      if (!response.ok) throw new Error();
      setEnabled(true);
      setMessage('Exam reminders are on for this device.');
    } catch {
      setMessage(Notification.permission==='denied' ? 'Allow notifications for CATlas in your device or browser settings.'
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
        setMessage('Test queued for 12 seconds from now. You can close CATlas.');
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
    </div> : <p>On iPhone or iPad, add CATlas to your Home Screen and open it there to enable reminders. Use a browser with Web Push support on other devices.</p>}
    {message && <p role="status">{message}</p>}
  </section>;
}
