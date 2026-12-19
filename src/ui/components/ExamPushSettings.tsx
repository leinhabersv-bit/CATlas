import React, {useEffect,useState} from 'react';
import {Button} from './Button.js';
import {defaultPushPreferences,readPushPreferences,type AcademicPushPreferences} from '../../domain/pushPreferences.js';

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
  const [existingSubscription,setExistingSubscription]=useState<PushSubscription>();
  const [key,setKey]=useState<Uint8Array<ArrayBuffer>>();
  const [enabled,setEnabled]=useState(false);
  const [academic,setAcademic]=useState(false);
  const [loading,setLoading]=useState(supported);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const [preferences,setPreferences]=useState<AcademicPushPreferences>({...defaultPushPreferences});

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
        const device=status?.ok ? await status.json() : undefined;
        const activeOnDevice=device?.enabled===true;
        if (!active) return;
        setRegistration(worker);setExistingSubscription(existing??undefined);
        setKey(Uint8Array.from(atob(publicKey.replace(/-/g,'+').replace(/_/g,'/')),char=>char.charCodeAt(0)));
        setEnabled(!!activeOnDevice);setAcademic(device?.academic===true);setPreferences(readPushPreferences(device?.preferences));
      } catch {
        if (active) setMessage('Notifications are temporarily unavailable. Reload CATlas to try again.');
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
      const subscription=existingSubscription ?? await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key});
      const response=await fetch('/api/exam-push',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({...subscription.toJSON(),academic:true})});
      if (!response.ok) throw new Error();
      setExistingSubscription(subscription);setEnabled(true);setAcademic(true);
      setMessage('Academic notifications are on for this device.');
    } catch {
      setMessage(Notification.permission==='denied' ? 'Allow notifications for CATlas in your device or browser settings.'
        : 'Could not enable notifications. Try again.');
    } finally {setBusy(false);}
  };

  const savePreferences=async()=>{
    if(!existingSubscription)return;
    if(preferences.quietStart===preferences.quietEnd){setMessage('Choose different quiet-hour start and end times.');return;}
    setBusy(true);setMessage('');
    try{
      const response=await fetch('/api/exam-push/device',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({endpoint:existingSubscription.endpoint,action:'preferences',preferences})});
      if(!response.ok)throw new Error();
      setMessage('Notification preferences saved for this device.');
    }catch{setMessage('Could not save preferences. Try again.');}finally{setBusy(false);}
  };
  const update=async(action:'disable'|'test')=>{
    setBusy(true);
    setMessage('');
    try {
      const subscription=await currentExamSubscription();
      if (!subscription) {
        setExistingSubscription(undefined);setEnabled(false);setAcademic(false);
        setMessage('Enable notifications again to register this device.');
        return;
      }
      const response=await deviceAction(subscription.endpoint,action);
      if (response.status===410) {
        await subscription.unsubscribe().catch(()=>false);
        setExistingSubscription(undefined);setEnabled(false);setAcademic(false);
        setMessage('This device’s subscription expired. Enable notifications again.');
      } else if (response.status===429) {
        setMessage('Wait a minute before sending another test.');
      } else if (!response.ok) {
        setMessage('Could not complete the request. Try again.');
      } else if (action==='disable') {
        await subscription.unsubscribe().catch(()=>false);
        setExistingSubscription(undefined);setEnabled(false);setAcademic(false);
        setMessage('Notifications are off for this device.');
      } else {
        setMessage('Test queued for 12 seconds from now. You can close CATlas.');
      }
    } catch {setMessage('Could not complete the request. Try again.');}
    finally {setBusy(false);}
  };

  return <section className="workspace-panel" aria-labelledby="exam-push-heading">
    <h2 id="exam-push-heading" className="font-semibold">Academic notifications</h2>
    <p className="workspace-note">Get exam and assignment reminders, quiz closing alerts, new or changed academic work, and reconnection alerts. Saved reminders work while CATlas is closed. Fresh updates depend on successful university sync; enable automatic sync in Sources for periodic background checks (target: 30 minutes, subject to capacity) and foreground checks. Notifications hide course details on the lock screen.</p>
    {supported ? <div className="flex flex-wrap gap-2">
      {enabled ? <>
        {!academic && <Button disabled={busy || loading || !key} onClick={()=>void enable()}>Enable all academic notifications</Button>}
        <Button variant="outline" disabled={busy} onClick={()=>void update('test')}>Send test notification</Button>
        <Button variant="ghost" disabled={busy} onClick={()=>void update('disable')}>Turn off on this device</Button>
      </> : <Button disabled={busy || loading || !key} onClick={()=>void enable()}>Enable academic notifications</Button>}
    </div> : <p>On iPhone or iPad, add CATlas to your Home Screen and open it there to enable reminders. Use a browser with Web Push support on other devices.</p>}
    {enabled&&academic&&<fieldset disabled={busy} className="space-y-3 mt-4">
      <legend className="font-semibold">Notification preferences</legend>
      {([['exams','Exam alerts'],['assignments','LMS assignments'],['quizzes','VITOL quizzes'],['changes','Schedule and deadline changes'],['reconnect','Reconnection alerts']] as const).map(([key,label])=><label key={key} className="flex items-center gap-3"><input type="checkbox" checked={preferences[key]} onChange={event=>setPreferences(prev=>({...prev,[key]:event.target.checked}))}/><span>{label}</span></label>)}
      <label className="flex items-center gap-3"><input type="checkbox" checked={preferences.quietEnabled} onChange={event=>setPreferences(prev=>({...prev,quietEnabled:event.target.checked}))}/>Quiet hours for new and changed work</label>
      {preferences.quietEnabled&&<div className="flex flex-wrap gap-3">{(['quietStart','quietEnd'] as const).map(key=><label key={key}>{key==='quietStart'?'From':'Until'} <select className="ml-2" value={preferences[key]} onChange={event=>setPreferences(prev=>({...prev,[key]:Number(event.target.value)}))}>{Array.from({length:24},(_,hour)=><option key={hour} value={hour}>{String(hour).padStart(2,'0')}:00</option>)}</select></label>)}</div>}
      <p className="workspace-note">Quiet hours use IST. Updates and reconnection alerts wait until quiet hours end; time-sensitive exam, assignment and quiz reminders still arrive.</p>
      <Button variant="outline" disabled={busy} onClick={()=>void savePreferences()}>Save preferences</Button>
    </fieldset>}
    {message && <p role="status">{message}</p>}
  </section>;
}
