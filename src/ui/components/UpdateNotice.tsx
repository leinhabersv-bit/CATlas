import React,{useEffect,useState} from 'react';
import {Download} from 'lucide-react';
import {Button} from './Button.js';

export function UpdateNotice({busy}:{busy:boolean}){
  const [available,setAvailable]=useState(false);
  const [dismissed,setDismissed]=useState(false);
  useEffect(()=>{
    if(!import.meta.env.PROD || !('serviceWorker' in navigator))return;
    const sw=navigator.serviceWorker;
    let stopped=false,registration:ServiceWorkerRegistration|undefined;
    let controller=sw.controller;
    const onChange=()=>{
      const next=sw.controller;
      if(controller && next && next!==controller){setAvailable(true);setDismissed(false);}
      controller=next;
    };
    const check=()=>{if(navigator.onLine && !document.hidden)void registration?.update().catch(()=>{});};
    sw.addEventListener('controllerchange',onChange);
    void sw.register('/sw.js',{updateViaCache:'none'}).then(reg=>{if(!stopped){registration=reg;check();}}).catch(()=>{});
    const interval=window.setInterval(check,5*60*1000);
    window.addEventListener('focus',check);
    window.addEventListener('online',check);
    document.addEventListener('visibilitychange',check);
    return()=>{stopped=true;sw.removeEventListener('controllerchange',onChange);window.clearInterval(interval);window.removeEventListener('focus',check);window.removeEventListener('online',check);document.removeEventListener('visibilitychange',check);};
  },[]);
  if(!available||dismissed||busy)return null;
  return <aside className="workspace-panel mb-4" role="status" aria-label="CATlas update available">
    <div className="flex items-start gap-3">
      <span className="workspace-icon"><Download size={20} aria-hidden="true"/></span>
      <div><strong>CATlas update available</strong><p className="mt-1 text-sm text-[var(--ink-2)]">A new version is ready. Reload to get the latest improvements.</p></div>
    </div>
    <div className="mt-3 flex flex-wrap gap-2">
      <Button size="sm" variant="outline" onClick={()=>setDismissed(true)}>Later</Button>
      <Button size="sm" variant="primary" onClick={()=>window.location.reload()}>Update now</Button>
    </div>
  </aside>;
}
