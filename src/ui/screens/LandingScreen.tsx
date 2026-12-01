import React, {useState} from 'react';
import {ArrowRight, BookOpen, CalendarDays, GraduationCap, Lock} from 'lucide-react';
import {Button} from '../components/Button.js';
import {VtopConnectModal} from '../components/VtopConnectModal.js';

export function LandingScreen({onOpenLogin,installButton}:{onOpenLogin?:()=>void;installButton?:React.ReactNode}) {
  const [showLogin,setShowLogin]=useState(false);
  return <>
    {!onOpenLogin && <VtopConnectModal isOpen={showLogin} onClose={()=>setShowLogin(false)}/>}
    <section className="workspace-landing-hero">
      <div className="workspace-landing-intro">
        <p className="workspace-kicker">VIT Chennai</p>
        <h1>Your semester,<br/>in one place.</h1>
        <p className="workspace-landing-copy">See your exam schedule, assignment deadlines and quiz windows in a single calendar.</p>
        {new URLSearchParams(window.location.search).has('join') && <p className="workspace-note">Sign in to join the class group from your invite.</p>}
        <div className="workspace-landing-actions">
          <Button className="workspace-connect-button" size="lg" variant="primary" onClick={onOpenLogin || (()=>setShowLogin(true))} rightIcon={<ArrowRight size={17} aria-hidden="true"/>}>Connect Student Account</Button>
          {installButton}
        </div>
        <p className="workspace-privacy"><Lock size={14} aria-hidden="true"/> CATalystCC never stores your university password.</p>
      </div>
      <div className="workspace-landing-photo" aria-hidden="true"/>
    </section>
    <ul className="workspace-landing-sources">
        {[
          {Icon:CalendarDays,label:'Exam schedule',detail:'VTOP dates, rooms and seating',tone:'is-vtop'},
          {Icon:BookOpen,label:'Assignment deadlines',detail:'Moodle LMS submission links',tone:'is-lms'},
          {Icon:GraduationCap,label:'Online quizzes',detail:'VITOL assessment windows',tone:'is-vitol'},
        ].map(({Icon,label,detail,tone})=><li key={label}>
          <span className={`workspace-icon ${tone}`}><Icon size={22} aria-hidden="true"/></span>
          <div><strong>{label}</strong><p>{detail}</p></div>
        </li>)}
    </ul>
  </>;
}
