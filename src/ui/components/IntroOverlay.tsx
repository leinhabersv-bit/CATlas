import React, {useCallback,useEffect,useRef,useState} from 'react';

interface IntroOverlayProps {
  onComplete: () => void;
  forcePlay?: boolean;
}

export const SESSION_INTRO_KEY = 'catlas-intro-session-played-v2';
export const INTRO_SEEN_KEY = 'catlas-intro-seen-v2';

export function IntroOverlay({onComplete,forcePlay=false}:IntroOverlayProps) {
  const frame=useRef<HTMLIFrameElement>(null);
  const completed=useRef(false);
  const [loaded,setLoaded]=useState(false);
  const [theme]=useState(()=>document.documentElement.classList.contains('dark')?'dark':'light');
  const finish=useCallback(()=>{
    if(completed.current)return;
    completed.current=true;
    try {
      sessionStorage.setItem(SESSION_INTRO_KEY,'1');
      localStorage.setItem(INTRO_SEEN_KEY,'1');
    } catch {}
    onComplete();
  },[onComplete]);
  useEffect(()=>{
    const requested=new URLSearchParams(window.location.search).get('intro');
    try {
      if(!forcePlay && !['true','1'].includes(requested||'') &&
        sessionStorage.getItem(SESSION_INTRO_KEY)==='1'){finish();return;}
    } catch {}
    if(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches){finish();return;}
    const receive=(event:MessageEvent)=>{
      if(event.origin===window.location.origin && event.source===frame.current?.contentWindow &&
         event.data?.type==='catlas-intro-complete')finish();
    };
    const escape=(event:KeyboardEvent)=>{if(event.key==='Escape')finish();};
    window.addEventListener('message',receive);
    window.addEventListener('keydown',escape);
    return ()=>{
      window.removeEventListener('message',receive);
      window.removeEventListener('keydown',escape);
    };
  },[finish,forcePlay]);
  useEffect(()=>{
    if(loaded)return;
    const timer=window.setTimeout(finish,8000);
    return ()=>window.clearTimeout(timer);
  },[loaded,finish]);
  return <section role="dialog" aria-modal="true" aria-label="Welcome to CATlas"
    style={{position:'fixed',inset:0,zIndex:9999,background:theme==='dark'?'#0c1022':'#f5f5ff'}}>
    <iframe ref={frame} src={'/catlas-intro.html?theme='+theme} title="CATlas welcome animation"
      onLoad={()=>{setLoaded(true);frame.current?.focus();}} onError={finish}
      style={{width:'100%',height:'100%',border:0,display:'block'}}/>
    {!loaded && <button type="button" onClick={finish}
      style={{position:'absolute',top:18,right:20,padding:'10px 16px',borderRadius:10,border:'1px solid #888',background:theme==='dark'?'#171d35':'#fff',color:theme==='dark'?'#fff':'#222544',cursor:'pointer'}}>Skip intro</button>}
  </section>;
}
