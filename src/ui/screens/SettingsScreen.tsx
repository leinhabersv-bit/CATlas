import React, {useState} from 'react';
import {Bell, EyeOff, LogOut, Moon, Settings, Sun} from 'lucide-react';
import {useApp} from '../context/AppContext.js';
import {Button} from '../components/Button.js';
import {ExamPushSettings} from '../components/ExamPushSettings.js';

export function SettingsScreen() {
  const {theme, toggleTheme, lockScreenMasking, setLockScreenMasking, logout, plannerAlertsEnabled, setPlannerAlerts} = useApp();
  const [signingOut, setSigningOut] = useState(false);
  const [savingAlerts, setSavingAlerts] = useState(false);

  return <div className="classroom-page max-w-3xl">
    <header className="classroom-hero">
      <div className="classroom-hero-main">
        <span className="classroom-hero-icon"><Settings size={26} aria-hidden="true"/></span>
        <h1>Settings</h1>
      </div>
    </header>
    <section className="workspace-panel" aria-labelledby="settings-appearance">
      <div className="classroom-panel-heading"><Sun size={20} aria-hidden="true"/><h2 id="settings-appearance">Appearance</h2></div>
      <p className="workspace-note">Current theme: {theme === 'dark' ? 'Dark' : 'Light'}.</p>
      <Button variant="outline" className="justify-self-start" onClick={toggleTheme}
        leftIcon={theme === 'dark' ? <Sun size={17} aria-hidden="true"/> : <Moon size={17} aria-hidden="true"/>}>
        Switch to {theme === 'dark' ? 'light' : 'dark'} mode
      </Button>
    </section>
    <section className="workspace-panel" aria-labelledby="settings-privacy">
      <div className="classroom-panel-heading"><EyeOff size={20} aria-hidden="true"/><h2 id="settings-privacy">Privacy</h2></div>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={Boolean(lockScreenMasking)} onChange={event=>setLockScreenMasking(event.target.checked)}/>
        <span>Mask exam venue and seat by default</span>
      </label>
      <p className="workspace-note">Hide room and seat details on exam detail views until you tap Reveal.</p>
    </section>
    <section className="workspace-panel" aria-labelledby="settings-alerts">
      <div className="classroom-panel-heading"><Bell size={20} aria-hidden="true"/><h2 id="settings-alerts">Alerts</h2></div>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={plannerAlertsEnabled} disabled={savingAlerts} onChange={async event=>{
          const enabled = event.target.checked;
          setSavingAlerts(true);
          try { await setPlannerAlerts(enabled); } finally { setSavingAlerts(false); }
        }}/>
        <span>Calendar alerts in Updates</span>
      </label>
      <p className="workspace-note">Show items due within 24 hours, all-day events on their date, and recent date changes to shared class reminders.</p>
    </section>
    <ExamPushSettings/>
    <section className="workspace-panel" aria-labelledby="settings-signout">
      <div className="classroom-panel-heading"><LogOut size={20} aria-hidden="true"/><h2 id="settings-signout">Browser session</h2></div>
      <p className="workspace-note">Signing out clears the academic view on this browser. Your saved events and class memberships stay in your account.</p>
      <Button variant="outline" className="justify-self-start" isLoading={signingOut} onClick={async()=>{
        setSigningOut(true);
        try { await logout(); } finally { setSigningOut(false); }
      }}>Sign out of this browser</Button>
    </section>
  </div>;
}
