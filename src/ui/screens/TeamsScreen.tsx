import React,{useEffect,useRef,useState} from 'react';
import {Button} from '../components/Button.js';
import {useApp} from '../context/AppContext.js';

type Option={id:string;name:string};
type Item={id:string;title:string;author?:string;createdAt?:string;modifiedAt?:string;modifiedBy?:string;summary?:string;date?:string;timezone?:string;url?:string};
type Status={available:boolean;connected:boolean;email?:string;features?:{files:boolean;calendar:boolean;messages:boolean;assignments:boolean}};
type Activity={files:Item[];posts:Item[];warnings:string[];partial:boolean};
type Schedule={events:Item[];assignments:Item[];warnings:string[];partial:boolean};
class TeamsRequestError extends Error{constructor(public status:number,message:string){super(message);}}
async function api<T>(path:string,body?:object):Promise<T>{
  const response=await fetch('/api/microsoft/'+path,{credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(55000),...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
  const data=await response.json().catch(()=>({}));
  if(!response.ok||!data.success)throw new TeamsRequestError(response.status,data.message||'Microsoft connection unavailable.');
  return data as T;
}
function date(value?:string,zone?:string){
  if(!value)return '';
  const normalized=zone==='UTC'&&!/[Zz]|[+-]\d\d:\d\d$/.test(value)?value+'Z':value;
  const d=new Date(normalized);
  return Number.isFinite(d.getTime())?d.toLocaleString('en-IN',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kolkata'}):'';
}
function Items({title,items,empty}:{title:string;items:Item[];empty:string}){
  return <section className="workspace-panel"><h2>{title}</h2>{!items.length?<p className="workspace-note">{empty}</p>:<div className="grid gap-3">{items.map(i=><article key={i.id} className="rounded-lg border border-[var(--border)] p-3">
    <strong className="break-words">{i.title}</strong>
    {i.author&&<p className="text-sm text-[var(--text-muted)]">Posted by {i.author}</p>}
    {i.createdAt&&<p className="text-xs text-[var(--text-muted)]">Created {date(i.createdAt)}</p>}
    {i.modifiedAt&&i.modifiedAt!==i.createdAt&&<p className="text-xs text-[var(--text-muted)]">Updated {date(i.modifiedAt)}{i.modifiedBy?' by '+i.modifiedBy:''}</p>}
    {i.date&&<p className="text-sm">{date(i.date,i.timezone)}</p>}
    {i.summary&&<p className="text-sm break-words">{i.summary}</p>}
    {i.url&&<a className="workspace-text-link" href={i.url} target="_blank" rel="noreferrer">Open in Microsoft</a>}
  </article>)}</div>}</section>;
}
export function TeamsScreen({refreshOnOpen=false}:{refreshOnOpen?:boolean}){
  const {navigateTo}=useApp();
  const [status,setStatus]=useState<Status|null>(null),[email,setEmail]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
  const [teams,setTeams]=useState<Option[]>([]),[channels,setChannels]=useState<Option[]>([]),[team,setTeam]=useState(''),[channel,setChannel]=useState('');
  const [activity,setActivity]=useState<Activity|null>(null),[schedule,setSchedule]=useState<Schedule|null>(null);
  const [listWarning,setListWarning]=useState('');const mounted=useRef(false);
  const run=async(fn:()=>Promise<void>)=>{setBusy(true);setMessage('');try{await fn();}catch(e){if(e instanceof TeamsRequestError&&e.status===401){setStatus(old=>old?{...old,connected:false}:old);setActivity(null);setSchedule(null);setTeams([]);setChannels([]);setTeam('');setChannel('');}setMessage(e instanceof Error?e.message:'Microsoft connection unavailable.');}finally{setBusy(false);}};
  const loadTeams=async()=>{const result=await api<{teams:Option[];partial:boolean}>('teams');setTeams(result.teams);if(team&&!result.teams.some(t=>t.id===team)){setTeam('');setChannel('');setChannels([]);setActivity(null);}setListWarning(result.partial?'Showing a limited list of teams.':'');};
  const discover=async()=>{const result=await api<{email?:string}>('discover',{});if(result.email)setEmail(old=>old||result.email||'');else setMessage('VTOP did not confirm a Microsoft email. Enter your university email manually.');};
  const loadStatus=()=>run(async()=>{
    const s=await api<Status>('status');setStatus(s);if(s.connected){setEmail(s.email||'');await loadTeams();if(refreshOnOpen)setSchedule(await api<Schedule>('schedule'));}else if(s.available)await discover();
  });
  useEffect(()=>{if(mounted.current)return;mounted.current=true;void loadStatus();},[]);
  const connect=async()=>run(async()=>{const result=await api<{url:string}>('start',{email:email.trim(),origin:location.origin});const u=new URL(result.url);if(u.origin!=='https://login.microsoftonline.com')throw new Error('Invalid Microsoft sign-in address.');location.assign(u.href);});
  const selectTeam=async(value:string)=>{setTeam(value);setChannel('');setChannels([]);setActivity(null);if(!value)return;await run(async()=>{const r=await api<{channels:Option[];partial:boolean}>('channels?team='+encodeURIComponent(value));setChannels(r.channels);setListWarning(r.partial?'Showing a limited list of channels.':'');});};
  const sync=async()=>run(async()=>{if(team&&channel)setActivity(await api<Activity>('activity?'+new URLSearchParams({team,channel})));});
  const loadSchedule=async()=>run(async()=>setSchedule(await api<Schedule>('schedule')));
  const disconnect=async()=>run(async()=>{await api('disconnect',{});setStatus(s=>s?{...s,connected:false,email:undefined}:s);setActivity(null);setSchedule(null);setTeams([]);setChannels([]);setTeam('');setChannel('');setMessage('Microsoft disconnected from this CATlas session.');});
  return <div className="grid gap-4">
    <header className="workspace-panel"><p className="workspace-kicker">Academic sources</p><h1>Microsoft Teams</h1><p className="workspace-note">Study materials, announcements and academic events in one place.</p></header>
    {message&&<p role="status" className="workspace-note">{message}</p>}
    {!status&&<section className="workspace-panel grid gap-3"><p role="status">{busy?'Checking availability…':'Could not check Teams availability.'}</p>{!busy&&<Button variant="outline" onClick={()=>void loadStatus()}>Try again</Button>}</section>}
    {status&&!status.available&&<section className="workspace-panel grid gap-3"><h2>Coming soon</h2><p className="workspace-note">Teams sync is not available yet. For now, continue using your Teams app for class materials and announcements.</p><Button variant="outline" onClick={()=>navigateTo('dashboard')}>Back to Home</Button></section>}
    {status?.available&&!status.connected&&<section className="workspace-panel grid gap-3">
      <h2>Connect your university account</h2>
      <form className="grid gap-3" onSubmit={e=>{e.preventDefault();void connect();}}>
        <label className="planner-field">University Microsoft email<input type="email" autoComplete="username" required value={email} onChange={e=>setEmail(e.target.value)} placeholder="Your VIT email"/></label>
        <p className="workspace-note">CATlas tries to identify your account from VTOP. You sign in and approve access on Microsoft's website. We never ask for your Microsoft password. Microsoft may request permission to read files you can access, basic calendar details and Teams membership; CATlas only reads channel files and the listed academic activity.</p>
        <Button type="button" variant="outline" disabled={busy} onClick={()=>void run(discover)}>Use VTOP email</Button>
        <Button type="submit" disabled={!email||busy} isLoading={busy}>Connect with Microsoft</Button>
      </form>
    </section>}
    {status?.connected&&<>
      <section className="workspace-panel grid gap-3"><h2>Connected account</h2><p>{status.email}</p><Button variant="outline" disabled={busy} onClick={()=>void disconnect()}>Disconnect Microsoft</Button>
        <p className="workspace-note">Disconnect removes tokens from CATlas. You can also revoke app consent in Microsoft My Apps.</p>
      </section>
      <section className="workspace-panel grid gap-3"><h2>Class activity</h2>
        <label className="planner-field">Team<select value={team} disabled={busy} onChange={e=>void selectTeam(e.target.value)}><option value="">Choose a team</option>{teams.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
        <label className="planner-field">Channel<select value={channel} disabled={busy||!team} onChange={e=>{setChannel(e.target.value);setActivity(null);}}><option value="">Choose a channel</option>{channels.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
        {listWarning&&<p className="workspace-note">{listWarning}</p>}
        <div className="flex flex-wrap gap-2"><Button variant="outline" disabled={busy} onClick={()=>void run(loadTeams)}>Refresh teams</Button><Button disabled={busy||!channel} onClick={()=>void sync()}>Fetch activity</Button></div>
        <p className="workspace-note">Only teams and channels available to your authorized account are requested. Files are listed from the channel's main folder.</p>
      </section>
      {activity&&<>{activity.warnings.map(w=><p key={w} role="status" className="workspace-note">{w}</p>)}{activity.partial&&<p className="workspace-note">Results are limited to recent pages and the main folder; more items may exist in Teams.</p>}
        <Items title="Study materials" items={activity.files} empty={activity.warnings.some(w=>w.startsWith('Files:'))?'File availability could not be confirmed.':'No files returned in this channel folder.'}/>
        <Items title="Channel posts" items={activity.posts} empty={activity.warnings.some(w=>w.startsWith('Posts:')||w.startsWith('Channel posts'))?'Channel posts are not confirmed.':'No posts returned.'}/></>}
      <section className="workspace-panel grid gap-3"><h2>Microsoft schedule</h2><p className="workspace-note">Upcoming 30-day calendar and education assignments, where authorized.</p><Button disabled={busy} onClick={()=>void loadSchedule()}>Fetch schedule</Button></section>
      {schedule&&<>{schedule.warnings.map(w=><p key={w} role="status" className="workspace-note">{w}</p>)}{schedule.partial&&<p className="workspace-note">Additional items may exist in Microsoft.</p>}
        <Items title="Calendar events" items={schedule.events} empty={schedule.warnings.some(w=>w.startsWith('Calendar:'))?'Calendar availability could not be confirmed.':'No events returned for the next 30 days.'}/>
        <Items title="Teams assignments" items={schedule.assignments} empty={schedule.warnings.some(w=>w.startsWith('Assignments:')||w.startsWith('Education assignments'))?'Assignment availability is not confirmed.':'No assignments returned.'}/></>}
    </>}
  </div>;
}
