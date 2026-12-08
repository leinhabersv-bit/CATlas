import React from 'react';
import {ArrowRight, Bell, BookOpen, CalendarDays, GraduationCap, Lock, WifiOff} from 'lucide-react';
import {Button} from '../components/Button.js';

export function LandingScreen({onOpenLogin,onOpenSavedCalendar,installButton}:{onOpenLogin:()=>void;onOpenSavedCalendar?:()=>void;installButton?:React.ReactNode}) {
  return <>
    <section className="workspace-landing-hero">
      <div className="workspace-landing-intro">
        <p className="workspace-kicker">VIT Chennai</p>
        <h1>Know what’s next.</h1>
        <p className="workspace-landing-copy">See your exam schedule, assignment deadlines and quiz windows in a single calendar.</p>
        {new URLSearchParams(window.location.search).has('join') && <p className="workspace-note">Sign in to join the class group from your invite.</p>}
        <div className="workspace-landing-actions">
          <Button className="workspace-connect-button" size="md" variant="primary" onClick={onOpenLogin} rightIcon={<ArrowRight size={17} aria-hidden="true"/>}>Sign in with VTOP</Button>
          {onOpenSavedCalendar && <Button type="button" variant="outline" onClick={onOpenSavedCalendar}>Open saved calendar</Button>}
          {installButton}
        </div>
        <p className="workspace-privacy"><Lock size={14} aria-hidden="true"/> One sign-in for VTOP, LMS and VITOL.</p>
      </div>
      <div className="catlas-landing-preview" aria-hidden="true"><div className="catlas-preview-shell"><div className="catlas-preview-label"><img src="/icons/catlas-atlas-192.png" alt="" width="24" height="24" style={{borderRadius:6}}/> CATlas <span>YOUR SEMESTER</span></div><h2>Everything in sight.</h2><div className="catlas-preview-card"><span className="workspace-icon is-vtop"><CalendarDays size={22}/></span><div><strong>Exams & seating</strong><p>Dates, times, venues and seats</p></div></div><div className="catlas-preview-card"><span className="workspace-icon is-lms"><BookOpen size={22}/></span><div><strong>Assignments</strong><p>Track upcoming due dates</p></div></div><div className="catlas-preview-card"><span className="workspace-icon is-vitol"><GraduationCap size={22}/></span><div><strong>Quizzes</strong><p>Track active quiz windows</p></div></div></div></div>
    </section>
    <ul className="workspace-landing-sources">
        {[
          {Icon:CalendarDays,label:'8 Academic Calendars',detail:'Track instructional days, holidays & exams',tone:'is-vtop'},
          {Icon:WifiOff,label:'Offline Ready',detail:'Saved schedule stays available anywhere',tone:'is-lms'},
          {Icon:Bell,label:'Exam Reminders',detail:'24-hour notifications before every exam',tone:'is-vitol'},
        ].map(({Icon,label,detail,tone})=><li key={label}>
          <span className={`workspace-icon ${tone}`}><Icon size={22} aria-hidden="true"/></span>
          <div><strong>{label}</strong><p>{detail}</p></div>
        </li>)}
    </ul>
  </>;
}
