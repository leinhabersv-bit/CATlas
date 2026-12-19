import React,{useEffect,useState} from 'react';
import {Eye,EyeOff} from 'lucide-react';

export function PasswordInput(props:React.InputHTMLAttributes<HTMLInputElement>) {
  const [visible,setVisible]=useState(false);
  useEffect(()=>{if(props.value==='')setVisible(false);},[props.value]);
  return <div className="relative">
    <input {...props} type={visible?'text':'password'} className={`${props.className || ''} pr-12`}/>
    <button type="button" aria-label={visible?'Hide password':'Show password'} aria-pressed={visible}
      onClick={()=>setVisible(v=>!v)} className="absolute right-0 top-1/2 grid size-11 -translate-y-1/2 cursor-pointer place-items-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text)]">
      {visible?<EyeOff size={18} aria-hidden="true"/>:<Eye size={18} aria-hidden="true"/>}
    </button>
  </div>;
}
