import React from 'react';
import {BookOpen, CalendarDays, CircleHelp, RefreshCw, Users} from 'lucide-react';
import {Button} from '../components/Button.js';
import {officialVtopUrl} from '../vtop.js';

const topics = [
  ['sync','Sign in and sync'], ['academics','Exams and assignments'],
  ['calendar','Add a personal event'], ['classrooms','Class groups and reminders'],
] as const;

export function HelpScreen({onStartTutorial}: {onStartTutorial?: () => void}) {
  return <div className="help-screen">
    <header className="classroom-hero">
      <div className="classroom-hero-main">
        <span className="classroom-hero-icon"><CircleHelp size={26} aria-hidden="true"/></span>
        <div><h1>Help</h1><p className="classroom-hero-meta">Step-by-step guides for CATlas.</p></div>
      </div>
      {onStartTutorial && <Button className="classroom-primary" onClick={onStartTutorial}>Start tutorial</Button>}
    </header>
    <nav className="help-topics" aria-label="Help topics">
      {topics.map(([id,label]) => <a key={id} href={'#help-' + id}>{label}</a>)}
    </nav>
    <section className="workspace-panel help-topic" id="help-sync" aria-labelledby="help-sync-title">
      <div className="classroom-panel-heading"><RefreshCw size={20} aria-hidden="true"/><h2 id="help-sync-title">Sign in and sync</h2></div>
      <ol>
        <li>Choose <strong>Connect Student Account</strong> and sign in with your VTOP registration number and password. CATlas prepares the VTOP verification automatically.</li>
        <li>Click <strong>Sync</strong> at the top. Pick <strong>VTOP</strong> for exams, <strong>LMS</strong> for assignments, <strong>VITOL</strong> for quizzes, or <strong>All</strong> for all three.</li>
        <li>Open CATlas online before you go offline. Your last saved schedule stays on this device. Reconnect and use <strong>Sync</strong> to get the latest from VIT. On a shared device, sign out while online to remove the saved copy.</li>
        <li>Keep using CATlas while it syncs. Once it finishes, the app confirms which portal synced. Open <strong>Sources</strong> to see the last successful sync time.</li>
      </ol>
      <details><summary>What if a sync fails?</summary>
        <p>Check the portal’s message in <strong>Sources</strong>. When you see <strong>Reconnect VTOP</strong>, sign in again inside CATlas. You can use a saved password from your browser and CATlas will prepare the VTOP verification flow automatically.</p>
      </details>
      <details><summary>What if sign-in setup fails?</summary>
        <p>Choose <strong>Retry automatic sign-in setup</strong> in the CATlas sign-in form. If VTOP asks for an extra security check, <a className="workspace-text-link" href={officialVtopUrl} target="_blank" rel="noopener noreferrer">open official VTOP</a> to access the university portal directly.</p>
      </details>
      <details><summary>How do I turn on calendar alerts?</summary>
        <p>Open <strong>Settings</strong> and enable <strong>Calendar alerts in Updates</strong>. Upcoming items and recent class reminder date changes will appear in the <strong>Updates</strong> inbox.</p>
      </details>
    </section>
    <section className="workspace-panel help-topic" id="help-academics" aria-labelledby="help-academics-title">
      <div className="classroom-panel-heading"><BookOpen size={20} aria-hidden="true"/><h2 id="help-academics-title">Exams, assignments, and quizzes</h2></div>
      <ul>
        <li><strong>Exams</strong> shows CAT and FAT dates, with venue and seating when VTOP publishes them.</li>
        <li><strong>Assignments</strong> shows LMS deadlines. Click the assignment title to open its LMS page. If the official page asks, sign in there.</li>
        <li><strong>Quizzes</strong> shows quiz times and deadlines from VITOL.</li>
      </ul>
    </section>
    <section className="workspace-panel help-topic" id="help-calendar" aria-labelledby="help-calendar-title">
      <div className="classroom-panel-heading"><CalendarDays size={20} aria-hidden="true"/><h2 id="help-calendar-title">Add a personal event</h2></div>
      <ol>
        <li>Open <strong>Calendar</strong>, choose a date, then click <strong>Add event</strong>.</li>
        <li>Keep <strong>Personal calendar</strong> selected. Enter a title and date. Add a time or notes if needed.</li>
        <li>Click <strong>Save to calendar</strong>. Only you can see your personal event.</li>
        <li>To change the date or details, select the event’s date and click <strong>Edit</strong> next to its name.</li>
      </ol>
    </section>
    <section className="workspace-panel help-topic" id="help-classrooms" aria-labelledby="help-classrooms-title">
      <div className="classroom-panel-heading"><Users size={20} aria-hidden="true"/><h2 id="help-classrooms-title">Class groups and reminders</h2></div>
      <ol>
        <li>Open <strong>Classrooms</strong> in the bottom navigation on phones or in the sidebar on laptops.</li>
        <li>Choose <strong>Create group</strong> and give it a name, or open an invite link and sign in to join an existing group.</li>
        <li>In your group, choose <strong>Share invite</strong> to copy the link or show its QR code.</li>
        <li>To add a reminder, enter its title and date on the group page. Leaders and helpers can click <strong>Publish reminder</strong> to add it to everyone’s calendar. Members can <strong>Submit suggestion</strong> for approval.</li>
        <li>Leaders and helpers can click <strong>Edit</strong> next to a shared reminder to reschedule it for the group.</li>
      </ol>
      <details><summary>Manage helpers or delete a group</summary>
        <p>As leader, use <strong>Members → Make helper</strong> to let someone publish reminders and review suggestions. To permanently delete the group and its shared reminders, open <strong>Group settings → Delete class group</strong> and type the group’s exact name.</p>
      </details>
    </section>
  </div>;
}
