import React,{useEffect,useRef,useState} from 'react';
import {Download,CheckCircle2} from 'lucide-react';
import {Button} from './Button.js';

const release=import.meta.env.VITE_CATLAS_RELEASE as string|undefined;
const acknowledgedKey='catlas-release-acknowledged-v1';
const updateParam='__catlas_update';
const intervalMs=30000;
type Notice={kind:'available'|'installed';release:string};

export function releaseNotice(current:string,latest:string|undefined,acknowledged:string|null):Notice|null {
  if(latest && latest!==current)return {kind:'available',release:latest};
  if(acknowledged && acknowledged!==current)return {kind:'installed',release:current};
  return null;
}

function readAcknowledged(){
  try{return localStorage.getItem(acknowledgedKey);}catch{return null;}
}
function acknowledge(value:string){
  try{localStorage.setItem(acknowledgedKey,value);}catch{}
}

export function UpdateNotice({busy}:{busy:boolean}){
  const [notice,setNotice]=useState<Notice|null>(null);
  const [online,setOnline]=useState(()=>navigator.onLine);
  const [reloading,setReloading]=useState(false);
  const acknowledged=useRef<string|null>(null);
  useEffect(()=>{
    if(!import.meta.env.PROD || !release)return;
    const current=release;
    let stopped=false,checking=false;
    let registration:ServiceWorkerRegistration|undefined;
    let latest:string|undefined;
    acknowledged.current=readAcknowledged();
    if(!acknowledged.current){acknowledged.current=current;acknowledge(current);}
    const updateView=()=>{if(!stopped)setNotice(releaseNotice(current,latest,acknowledged.current));};
    const url=new URL(location.href);
    if(url.searchParams.has(updateParam)){
      url.searchParams.delete(updateParam);
      history.replaceState(history.state,'',url.pathname+url.search+url.hash);
    }
    updateView();
    const check=async()=>{
      if(stopped||checking||!navigator.onLine||document.hidden)return;
      checking=true;
      try{
        // Version checks do not depend on service worker installation events.
        const response=await fetch('/catlas-version.json?t='+Date.now(),{cache:'no-store',credentials:'same-origin',signal:AbortSignal.timeout(10000)});
        if(!response.ok)return;
        const data=await response.json();
        if(typeof data.release==='string'&&/^[a-zA-Z0-9-]{7,80}$/.test(data.release)){
          latest=data.release;updateView();
        }
      }catch{}finally{checking=false;}
    };
    const onOnline=()=>{setOnline(true);void check();};
    const onOffline=()=>setOnline(false);
    const onResume=()=>{void check();if(navigator.onLine&&!document.hidden)void registration?.update().catch(()=>{});};
    const onStorage=(event:StorageEvent)=>{if(event.key===acknowledgedKey){acknowledged.current=readAcknowledged();updateView();}};
    const sw='serviceWorker' in navigator?navigator.serviceWorker:undefined;
    sw?.addEventListener('controllerchange',onResume);
    if(sw)void sw.register('/sw.js',{updateViaCache:'none'}).then(reg=>{if(!stopped){registration=reg;onResume();}}).catch(()=>{});
    void check();
    const timer=window.setInterval(onResume,intervalMs);
    window.addEventListener('focus',onResume);
    window.addEventListener('pageshow',onResume);
    window.addEventListener('online',onOnline);
    window.addEventListener('offline',onOffline);
    window.addEventListener('storage',onStorage);
    document.addEventListener('visibilitychange',onResume);
    return()=>{stopped=true;window.clearInterval(timer);sw?.removeEventListener('controllerchange',onResume);window.removeEventListener('focus',onResume);window.removeEventListener('pageshow',onResume);window.removeEventListener('online',onOnline);window.removeEventListener('offline',onOffline);window.removeEventListener('storage',onStorage);document.removeEventListener('visibilitychange',onResume);};
  },[]);
  if(!notice)return null;
  const available=notice.kind==='available';
  const update=()=>{
    if(!online||busy||reloading)return;
    setReloading(true);
    const url=new URL(location.href);
    url.searchParams.set(updateParam,notice.release);
    // A distinct navigation URL avoids reusing cached HTML. Keep the route,
    // account cookies, and existing student data intact.
    location.replace(url.href);
  };
  return <aside role="status" aria-live="polite" aria-label={available?'CATlas update available':'CATlas updated'}
    className="workspace-panel" style={{position:'fixed',top:'max(12px,env(safe-area-inset-top))',left:'50%',transform:'translateX(-50%)',width:'min(calc(100% - 24px),420px)',zIndex:10001,boxShadow:'0 12px 48px #0004',border:'1px solid var(--brand)'}}>
    <div className="flex items-start gap-3">
      <span className="workspace-icon">{available?<Download size={20} aria-hidden="true"/>:<CheckCircle2 size={20} aria-hidden="true"/>}</span>
      <div><strong>{available?'CATlas update available':'CATlas has been updated'}</strong>
        <p className="mt-1 text-sm text-[var(--ink-2)]">{available?(busy?'Finish your current activity, then update.':!online?'Reconnect to install the latest version.':'A new version is ready. Update to get the latest improvements.'):'You are now using the latest version.'}</p></div>
    </div>
    <div className="mt-3 flex justify-end">
      {available?<Button size="sm" variant="primary" disabled={busy||!online||reloading} onClick={update}>{reloading?'Updating…':'Update now'}</Button>:
        <Button size="sm" variant="primary" onClick={()=>{if(release){acknowledged.current=release;acknowledge(release);}setNotice(null);}}>Got it</Button>}
    </div>
  </aside>;
}
