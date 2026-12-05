// @vitest-environment happy-dom
import React from 'react';
import {afterEach,beforeEach,describe,it,expect,vi} from 'vitest';
import {act,render,screen,fireEvent,cleanup,waitFor,within} from '@testing-library/react';
import {CalendarScreen} from '../../src/ui/screens/CalendarScreen.js';
import {DashboardScreen} from '../../src/ui/screens/DashboardScreen.js';
import {UpdatesScreen} from '../../src/ui/screens/UpdatesScreen.js';
import {PortalWork} from '../../src/ui/screens/PortalWork.js';
import {RoomsScreen} from '../../src/ui/screens/RoomsScreen.js';
import {SourcesScreen} from '../../src/ui/screens/SourcesScreen.js';
import {ExamTicketCard} from '../../src/ui/components/ExamTicketCard.js';
import {PlannerEventForm} from '../../src/ui/components/PlannerEventForm.js';
import {VtopConnectModal} from '../../src/ui/components/VtopConnectModal.js';
import {PasswordInput} from '../../src/ui/components/PasswordInput.js';
import {SyncButton} from '../../src/ui/components/SyncButton.js';
import {ExamDetailScreen} from '../../src/ui/screens/ExamDetailScreen.js';
import {AppProvider,useApp} from '../../src/ui/context/AppContext.js';
import {App} from '../../src/ui/App.js';
import {TUTORIAL_KEY} from '../../src/ui/components/AppTutorial.js';
import {offlineScheduleKey} from '../../src/ui/offlineSchedule.js';

const state=vi.hoisted(()=>({mockApp:null as any}));
vi.mock('../../src/ui/context/AppContext.js',async(importOriginal)=>{
  const actual=await importOriginal<typeof import('../../src/ui/context/AppContext.js')>();
  return {...actual,useApp:()=>state.mockApp || actual.useApp()};
});
const exam=(id:string,date?:string)=>({id,origin:'vtop',sourceEventId:id,ownerUserId:'SYNTHETIC',kind:'cat',title:'Synthetic CAT1',courseCode:'TEST1001',classId:'CH0001',startsOn:date,startsAt:date?'14:00':undefined,status:'scheduled',provenance:'official',currentVersion:1,materialHash:'synthetic',timezone:'Asia/Kolkata',lastVerifiedAt:'2026-11-21T00:00:00Z',createdAt:'2026-11-21T00:00:00Z'});
beforeEach(()=>{
  vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2026-11-21T05:00:00Z'));
  state.mockApp={events:[exam('dated','2026-12-12'),exam('undated')],rooms:[],changes:[],health:{},navigateTo:vi.fn(),currentUser:{vtopConnected:true},sourceReports:{vtop:{status:'live_synced',itemsDetected:2}}};
  window.scrollTo=vi.fn();
});
afterEach(()=>{cleanup();vi.useRealTimers();vi.restoreAllMocks();vi.unstubAllGlobals();state.mockApp=null;});

describe('Live-data UI regressions (fictional academic records only)',()=>{
  it('asks the browser for a saved password on demand and offers to save it only after successful sign-in',async()=>{
    class FakePasswordCredential {
      readonly type='password';
      readonly id:string;
      readonly password:string;
      constructor(data:{id:string;password:string}) { this.id=data.id; this.password=data.password; }
    }
    const saved=new FakePasswordCredential({id:'SYNTHETIC',password:'synthetic password'});
    const get=vi.fn().mockResolvedValue(saved);
    const store=vi.fn().mockResolvedValue(undefined);
    const prior=Object.getOwnPropertyDescriptor(navigator,'credentials');
    vi.stubGlobal('PasswordCredential',FakePasswordCredential);
    Object.defineProperty(navigator,'credentials',{configurable:true,value:{get,store}});
    const login=vi.fn().mockResolvedValueOnce({success:false,message:'Sign-in failed'}).mockResolvedValueOnce({success:true});
    state.mockApp.loginVtop=login;
    state.mockApp.fetchVtopCaptcha=vi.fn().mockResolvedValue({success:true,sessionId:'synthetic-attempt',captchaImage:'data:image/png;base64,c3ludGhldGlj'});
    try {
      render(<VtopConnectModal isOpen onChallenge={vi.fn()} onClose={vi.fn()}/>);
      await screen.findByRole('img',{name:'VTOP CAPTCHA'});
      expect(get).not.toHaveBeenCalled();
      for (let attempt=1;attempt<=2;attempt++) {
        fireEvent.click(screen.getByRole('button',{name:'Use saved password'}));
        await screen.findByText('Saved sign-in filled. Complete the VTOP check to continue.');
        expect(get).toHaveBeenLastCalledWith({password:true,mediation:'required'});
        expect(login).toHaveBeenCalledTimes(attempt-1);
        fireEvent.change(screen.getByLabelText('CAPTCHA characters'),{target:{value:'SIM123'}});
        fireEvent.click(screen.getByRole('button',{name:'Authenticate & Connect VTOP'}));
        await waitFor(()=>expect(login).toHaveBeenCalledTimes(attempt));
        if (attempt===1) {
          await screen.findByText('Sign-in failed');
          await screen.findByRole('img',{name:'VTOP CAPTCHA'});
          expect(store).not.toHaveBeenCalled();
        }
      }
      expect(login).toHaveBeenLastCalledWith({sessionId:'synthetic-attempt',username:saved.id,password:saved.password,captchaStr:'SIM123'});
      await waitFor(()=>expect(store).toHaveBeenCalledExactlyOnceWith(saved));
    } finally {
      if (prior) Object.defineProperty(navigator,'credentials',prior);
      else Reflect.deleteProperty(navigator,'credentials');
    }
  });
  it('enables password-manager autofill immediately and submits values filled by the browser',async()=>{
    const login=vi.fn().mockResolvedValue({success:true});
    state.mockApp.loginVtop=login;
    state.mockApp.fetchVtopCaptcha=vi.fn().mockResolvedValue({success:true,sessionId:'synthetic-attempt',captchaImage:'data:image/png;base64,c3ludGhldGlj'});
    const onClose=vi.fn();
    render(<VtopConnectModal isOpen onChallenge={vi.fn()} onClose={onClose}/>);
    await screen.findByRole('img',{name:'VTOP CAPTCHA'});
    const username=screen.getByLabelText<HTMLInputElement>('VTOP Registration Number / Username');
    const password=screen.getByLabelText<HTMLInputElement>('VTOP Password');
    expect(screen.queryByRole('checkbox',{name:/password-manager autofill/})).toBeNull();
    expect(password.form?.getAttribute('autocomplete')).toBe('on');
    expect(username.getAttribute('autocomplete')).toBe('username');
    expect(password.getAttribute('autocomplete')).toBe('current-password');
    username.value='SYNTHETIC';
    password.value='synthetic password';
    fireEvent.change(screen.getByLabelText('CAPTCHA characters'),{target:{value:'SIM123'}});
    fireEvent.submit(password.form!);
    expect(login).toHaveBeenCalledWith({sessionId:'synthetic-attempt',username:'SYNTHETIC',password:'synthetic password',captchaStr:'SIM123'});
    await waitFor(()=>expect(onClose).toHaveBeenCalledOnce());
  });
  it('shows verified exam sync time on the calendar and offers reconnection if VTOP expires',()=>{
    const lastSuccessfulSyncAt = '2026-11-21T04:00:00Z';
    state.mockApp.sourceReports.vtop = {status:'auth_required',lastSuccessfulSyncAt};
    const reconnect=vi.fn();
    render(<CalendarScreen onReconnectVtop={reconnect}/>);
    const status = screen.getByText('VTOP exams').closest('[role=status]');
    expect(status?.querySelector('time')?.getAttribute('datetime')).toBe(lastSuccessfulSyncAt);
    fireEvent.click(screen.getByRole('button',{name:'Reconnect VTOP'}));
    expect(reconnect).toHaveBeenCalledOnce();
    expect(state.mockApp.navigateTo).not.toHaveBeenCalled();
  });

  it('keeps exam details factual when a revision only adds seating',()=>{
    state.mockApp.selectedEventId='dated';
    state.mockApp.events=[{...exam('dated','2026-12-12'),currentVersion:2,startsAt:undefined,seatNo:'B12'}];
    state.mockApp.changes=[{eventId:'dated',fieldName:'seatNo',oldValue:'',newValue:'B12'}];
    render(<ExamDetailScreen/>);
    expect(screen.getByRole('heading',{name:'Synthetic CAT1'})).toBeDefined();
    expect(screen.getByText('Scheduled',{exact:true})).toBeDefined();
    expect(screen.getByRole('region',{name:'Schedule changes'}).textContent).toContain('B12');
    expect(screen.queryByText('Rescheduled',{exact:true})).toBeNull();
    expect(screen.queryByText(/Desk seat updated|24-Hour Prior Alert/)).toBeNull();
  });

  it('shows both portal sections and keeps a matched course visible even without assessments',()=>{
    state.mockApp.events=[];
    state.mockApp.sourceReports.vtop={semesterId:'CH20262701',semesters:[{id:'CH20262701',label:'Fall Semester 2026–27'}]};
    state.mockApp.sourceReports.lms={matchedCourses:[{courseCode:'TEST1001',courseTitle:'Synthetic Course',faculty:'Iris Example',classId:'CH0001',url:'https://lms.vit.ac.in/course/view.php?id=7'}]};
    state.mockApp.sourceReports.vitol={matchedCourses:[]};
    render(<DashboardScreen/>);
    const lms=screen.getByRole('region',{name:'LMS assignments'});
    const vitol=screen.getByRole('region',{name:'VITOL quizzes'});
    expect(screen.getByText('Fall Semester 2026–27')).toBeDefined();
    expect(lms.querySelector('a')?.href).toBe('https://lms.vit.ac.in/course/view.php?id=7');
    expect(lms.textContent).toContain('Iris Example');
    expect(lms.textContent).toContain('No upcoming assignments');
    expect(vitol.textContent).toContain('No enrolled courses could be matched');
  });
  it('opens one class group form at a time and submits its input', async () => {
    const classroomAction = vi.fn().mockResolvedValue({roomId:'fake-room'});
    state.mockApp.classroomAction = classroomAction;
    render(<RoomsScreen/>);

    expect(screen.queryByLabelText('Invite link or code')).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:'Create group'}));
    const create = screen.getByRole('dialog',{name:'Create a class group'});
    expect(screen.getByLabelText('Class group name')).toBeDefined();
    fireEvent.click(screen.getByRole('button',{name:'Close dialog'}));
    expect(create.isConnected).toBe(false);

    fireEvent.click(screen.getByRole('button',{name:'Join group'}));
    const join = screen.getByRole('dialog',{name:'Join a class group'});
    expect(screen.queryByLabelText('Class group name')).toBeNull();
    fireEvent.change(screen.getByLabelText('Invite link or code'),{target:{value:'https://example.test/?join=fixture-invite'}});
    fireEvent.submit(join.querySelector('form')!);
    await waitFor(()=>expect(classroomAction).toHaveBeenCalledWith({type:'join',token:'fixture-invite'}));
    await waitFor(()=>expect(state.mockApp.navigateTo).toHaveBeenCalledWith('room-detail',{roomId:'fake-room'}));
  });

  it('shows the assignment deadline and course without exam seating fields', () => {
    render(<ExamTicketCard event={{...exam('da'), origin:'lms', kind:'da', venue:'Sample venue', seatNo:'B12',
      startsAt:undefined, dueAt:'2026-12-12T20:00:00Z', title:'Sample assignment'}}/>);
    expect(screen.getByText('Due',{exact:true})).toBeDefined();
    expect(screen.getByText('TEST1001',{exact:true})).toBeDefined();
    expect(screen.queryByText('Venue',{exact:true})).toBeNull();
    expect(screen.queryByText('Seat',{exact:true})).toBeNull();
  });

  it('asks which portal to sync on the home page and sends the selected choice',async()=>{
    state.mockApp.syncSource=vi.fn().mockResolvedValue(undefined);render(<SyncButton onReconnectVtop={vi.fn()}/>);
    for(const [label,source] of [['VTOP','vtop'],['VITOL','vitol'],['LMS','lms'],['All','all']]){
      fireEvent.click(screen.getByRole('button',{name:'Sync',exact:true}));expect(screen.getByText('What would you like to sync?')).toBeDefined();
      fireEvent.click(screen.getByRole('button',{name:label,exact:true}));await waitFor(()=>expect(screen.queryByText('What would you like to sync?')).toBeNull());
      expect(state.mockApp.syncSource).toHaveBeenLastCalledWith(source);
    }
  });
  it('opens in-app reconnection from the sync picker without starting a VTOP sync with an expired session',()=>{
    state.mockApp.sourceReports.vtop={status:'auth_required'};
    state.mockApp.syncSource=vi.fn();
    const reconnect=vi.fn();
    render(<SyncButton onReconnectVtop={reconnect}/>);
    fireEvent.click(screen.getByRole('button',{name:'Sync',exact:true}));
    fireEvent.click(screen.getByRole('button',{name:'Reconnect VTOP'}));
    expect(reconnect).toHaveBeenCalledOnce();
    expect(state.mockApp.syncSource).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog',{name:'What would you like to sync?'})).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:'Sync',exact:true}));
    fireEvent.click(screen.getByRole('button',{name:'All',exact:true}));
    expect(reconnect).toHaveBeenLastCalledWith(true);
    expect(state.mockApp.syncSource).not.toHaveBeenCalled();
  });
  it('uses source sync buttons after VTOP login without separate LMS or VITOL credential forms',()=>{
    state.mockApp.sourceReports.lms={status:'connected',isConfigured:true};state.mockApp.sourceReports.vitol={status:'connected',isConfigured:true};
    state.mockApp.syncSource=vi.fn();render(<SourcesScreen onOpenVtop={vi.fn()}/>);
    fireEvent.click(screen.getByRole('button',{name:'Sync LMS Deadlines'}));expect(state.mockApp.syncSource).toHaveBeenCalledWith('lms');
    fireEvent.click(screen.getByRole('button',{name:'Sync VITOL Quizzes'}));expect(state.mockApp.syncSource).toHaveBeenCalledWith('vitol');
    expect(screen.getAllByText('READY TO SYNC')).toHaveLength(2);expect(document.querySelector('input[type="password"]')).toBeNull();expect(screen.queryByText('Configure Moodle Token')).toBeNull();
  });
  it('uses one VTOP action in Sources, opening sign-in only when the session needs reconnecting',()=>{
    state.mockApp.sourceReports.vtop={status:'auth_required',semesters:[{id:'term',label:'Current term'}],semesterId:'term'};
    state.mockApp.syncSource=vi.fn();
    const openVtop=vi.fn();
    const view=render(<SourcesScreen onOpenVtop={openVtop}/>);
    fireEvent.click(screen.getByRole('button',{name:'Reconnect VTOP',exact:true}));
    expect(openVtop).toHaveBeenCalledOnce();
    expect(state.mockApp.syncSource).not.toHaveBeenCalled();
    expect(screen.queryByRole('button',{name:'Sync VTOP',exact:true})).toBeNull();
    expect((screen.getByRole('combobox',{name:'Academic semester'}) as HTMLSelectElement).disabled).toBe(true);
    state.mockApp.sourceReports.vtop={status:'connected',isConfigured:true};
    view.rerender(<SourcesScreen onOpenVtop={openVtop}/>);
    expect(screen.queryByRole('button',{name:/^(Re)?connect VTOP$/i})).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:'Sync VTOP',exact:true}));
    expect(state.mockApp.syncSource).toHaveBeenCalledExactlyOnceWith('vtop');
    expect(openVtop).toHaveBeenCalledOnce();
  });
  it('toggles password visibility with an accessible eye button without submitting',()=>{
    const submit=vi.fn();render(<form onSubmit={submit}><PasswordInput aria-label="Synthetic password" value="synthetic" onChange={()=>{}}/></form>);
    expect(screen.getByLabelText('Synthetic password').getAttribute('type')).toBe('password');
    fireEvent.click(screen.getByRole('button',{name:'Show password'}));expect(screen.getByLabelText('Synthetic password').getAttribute('type')).toBe('text');
    fireEvent.click(screen.getByRole('button',{name:'Hide password'}));expect(screen.getByLabelText('Synthetic password').getAttribute('type')).toBe('password');expect(submit).not.toHaveBeenCalled();
  });
  it('renders personal LMS deadlines on their India date with the published clock time',()=>{
    const submissionUrl='https://lms.vit.ac.in/mod/assign/view.php?id=50&action=editsubmission';
    state.mockApp.events=[{...exam('lms'),origin:'lms',kind:'da',title:'Fictional DA',dueAt:'2026-12-12T20:00:00Z',submissionUrl}];
    render(<CalendarScreen onReconnectVtop={vi.fn()}/>);fireEvent.click(screen.getByRole('button',{name:'Agenda',exact:true}));
    expect(screen.getByText('13 December 2026')).toBeDefined();expect(screen.getByText('Fictional DA')).toBeDefined();
    expect(screen.getByRole('link',{name:'Fictional DA'}).getAttribute('href')).toBe(submissionUrl);
    expect(screen.getByText(/01:30/)).toBeDefined();expect(screen.queryByText('Time not published')).toBeNull();
  });
  it('renders VITOL records in the dashboard without inventing an opening time',()=>{
    state.mockApp.events=[{...exam('quiz'),origin:'vitol',kind:'quiz',title:'Fictional quiz closes',dueAt:'2026-12-12T10:00:00Z'}];
    render(<DashboardScreen/>);expect(screen.getByRole('region',{name:'VITOL quizzes'}).querySelectorAll('[data-event-id]').length).toBe(1);
    expect(screen.getByRole('region',{name:'VITOL quizzes'}).textContent).toContain('Fictional quiz closes');
  });
  it('opens the exact VITOL quiz from Quizzes, Calendar, and Updates', () => {
    const url = 'https://vitolcc1.vit.ac.in/mod/quiz/view.php?id=31';
    state.mockApp.events = [{...exam('quiz'), origin: 'vitol', kind: 'quiz',
      title: 'Fictional quiz', dueAt: '2026-12-12T10:00:00Z', submissionUrl: url}];
    state.mockApp.notifications = [{id: 'notice', eventId: 'quiz', notificationType: 'new_event',
      isRead: true, createdAt: '2026-11-21T05:00:00Z', title: 'New quiz'}];
    const page = render(<PortalWork source="vitol"/>);
    expect(screen.getByRole('link', {name: 'Fictional quiz'}).getAttribute('href')).toBe(url);
    page.rerender(<CalendarScreen onReconnectVtop={vi.fn()}/>);
    fireEvent.click(screen.getByRole('button', {name: 'Agenda', exact: true}));
    expect(screen.getByRole('link', {name: 'Fictional quiz'}).getAttribute('href')).toBe(url);
    page.rerender(<UpdatesScreen/>);
    fireEvent.click(screen.getByRole('button', {name: 'History'}));
    expect(screen.getByRole('link', {name: 'Open quiz'}).getAttribute('href')).toBe(url);
  });
  it('renders actual upcoming dates and hides undated placeholders',()=>{
    render(<CalendarScreen onReconnectVtop={vi.fn()}/>);fireEvent.click(screen.getByRole('button',{name:'Agenda',exact:true}));
    expect(screen.getByText('12 December 2026')).toBeDefined();
    expect(document.querySelectorAll('[data-event-id]').length).toBe(1);
    expect(document.querySelector('[data-event-id="undated"]')).toBeNull();
  });
  it('agenda includes upcoming and recent dates but hides older exams',()=>{
    state.mockApp.events=[exam('one','2026-09-01'),exam('two','2026-10-25'),exam('three','2026-12-12')];
    render(<CalendarScreen onReconnectVtop={vi.fn()}/>);fireEvent.click(screen.getByRole('button',{name:'Agenda',exact:true}));
    expect(document.querySelectorAll('[data-event-id]').length).toBe(2);
    expect(screen.queryByText('1 September 2026')).toBeNull();
  });
  it('month navigation changes the displayed month',()=>{
    render(<CalendarScreen onReconnectVtop={vi.fn()}/>);fireEvent.click(screen.getByRole('button',{name:'Next month'}));
    expect(screen.getByRole('heading',{name:'December 2026'})).toBeDefined();
    fireEvent.click(screen.getByRole('button',{name:'Previous month'}));
    expect(screen.getByRole('heading',{name:'November 2026'})).toBeDefined();
  });
  it('keeps calendar exam rows actionable without tickets and moves by a week',()=>{
    render(<CalendarScreen onReconnectVtop={vi.fn()}/>);
    fireEvent.click(screen.getByRole('button',{name:'Next month'}));
    fireEvent.click(screen.getByRole('button',{name:'Inspect 2026-12-12, 1 event'}));
    const row = document.querySelector('[data-event-id="dated"]');
    expect(row?.tagName).toBe('LI');
    expect(row?.hasAttribute('data-density')).toBe(false);
    fireEvent.click(screen.getByRole('button',{name:'Details & seating'}));
    expect(state.mockApp.navigateTo).toHaveBeenCalledWith('exam-detail',{eventId:'dated'});
    fireEvent.click(screen.getByRole('button',{name:'Week',exact:true}));
    fireEvent.click(screen.getByRole('button',{name:'Next week'}));
    expect(screen.getByRole('button',{name:'Inspect 2026-12-19'}).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('heading',{name:'December 2026'})).toBeDefined();
  });
  it('does not label a failed sync as an unpublished timetable',()=>{
    state.mockApp.events=[];state.mockApp.sourceReports.vtop.status='degraded';
    state.mockApp.syncSource=vi.fn();
    const reconnect=vi.fn();
    render(<CalendarScreen onReconnectVtop={reconnect}/>);
    expect(screen.getByText('No verified exam schedule yet.')).toBeDefined();
    expect(screen.queryByText(/VTOP verified: no examinations published/)).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:'Retry VTOP sync'}));
    expect(state.mockApp.syncSource).toHaveBeenCalledExactlyOnceWith('vtop');
    expect(reconnect).not.toHaveBeenCalled();
  });
  it('marks past exam cards grey while leaving upcoming cards unchanged',()=>{
    render(<><ExamTicketCard event={exam('past','2026-11-20')}/><ExamTicketCard event={exam('future','2026-12-12')}/></>);
    expect(screen.getByText('Past exam')).toBeDefined();
    expect(document.querySelector('[data-event-id="past"]')?.classList.contains('is-past')).toBe(true);
    expect(document.querySelector('[data-event-id="future"]')?.classList.contains('is-past')).toBe(false);
  });
  it('puts finished exams in a separate past section rather than the upcoming list',()=>{
    state.mockApp.events=[exam('past','2026-11-20'),exam('future','2026-11-25')];
    render(<DashboardScreen/>);
    const pastSection=screen.getByRole('region',{name:'Recent past exams'});
    expect(pastSection.querySelector('[data-event-id="past"]')).not.toBeNull();
    expect(pastSection.querySelector('[data-event-id="future"]')).toBeNull();
    expect(screen.getByRole('heading',{name:'Upcoming exams',exact:true})).toBeDefined();
  });
  it('displays forenoon from the published session instead of a hardcoded afternoon value',()=>{
    render(<ExamTicketCard event={{...exam('fn','2026-12-12'),startsAt:'09:30',endsAt:'12:30',examSession:'FN'}}/>);
    expect(screen.getByText('Forenoon (FN)')).toBeDefined();
    expect(screen.queryByText('Afternoon (AN)')).toBeNull();
  });
  it('shows the VTOP challenge inline, closes the dialog, and preserves Sync All on retry',async()=>{
    state.mockApp=null;
    window.history.replaceState(null,'','/?skipIntro=true');
    try {
      const fetchCaptcha=vi.fn()
        .mockResolvedValueOnce(Response.json({success:false,error:'VTOP_INTERACTIVE_CHALLENGE'},{status:502}))
        .mockResolvedValueOnce(Response.json({success:true,sessionId:'synthetic',captchaImage:'data:image/png;base64,c3ludGhldGlj'}));
      vi.stubGlobal('fetch',vi.fn(async(path:string)=>path==='/api/sources/vtop/captcha'
        ? fetchCaptcha() : Response.json({error:'AUTH_REQUIRED'},{status:401})));
      render(<AppProvider><App/></AppProvider>);
      fireEvent.click(await screen.findByRole('button',{name:'Connect Student Account'}));
      const official=await screen.findByRole('link',{name:'Open official VTOP',exact:true});
      expect(official.getAttribute('href')).toBe('https://vtopcc.vit.ac.in/vtop/open/page');
      expect(screen.getByText('VTOP asked for an extra security check. Your sign-in and sync are paused.')).toBeDefined();
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(screen.queryByLabelText('VTOP Password')).toBeNull();
      expect(fetchCaptcha).toHaveBeenCalledTimes(1);
      fireEvent.click(screen.getByRole('button',{name:'Try again'}));
      await screen.findByRole('img',{name:'VTOP CAPTCHA'});
      expect(screen.getByText('Sign in to sync VTOP, LMS and VITOL.')).toBeDefined();
      expect(screen.queryByText(/VTOP asked for an extra security check/)).toBeNull();
    } finally {
      window.history.replaceState(null,'','/');
    }
  });
  it('plays the existing connection animation for one sign-in request and gets a new CAPTCHA on failure',async()=>{
    let rejectLogin!: (result:{success:false;message:string}) => void;
    const login=vi.fn(()=>new Promise<{success:false;message:string}>(resolve=>{rejectLogin=resolve;}));
    vi.spyOn(window,'matchMedia').mockReturnValue({matches:false} as MediaQueryList);
    vi.spyOn(Math,'random').mockReturnValue(.62);
    const play = vi.spyOn(HTMLVideoElement.prototype,'play').mockResolvedValue();
    state.mockApp.loginVtop=login;
    state.mockApp.fetchVtopCaptcha=vi.fn().mockResolvedValue({success:true,sessionId:'synthetic-attempt',captchaImage:'data:image/png;base64,c3ludGhldGlj'});
    render(<VtopConnectModal isOpen onChallenge={vi.fn()} onClose={vi.fn()}/>);
    await screen.findByRole('img',{name:'VTOP CAPTCHA'});
    const video = document.querySelector('video')!;
    expect(video.getAttribute('preload')).toBe('auto');
    expect(video.getAttribute('src')).toContain('login-sync-3.mp4');
    expect(video.parentElement?.dataset.playing).toBe('false');
    expect(play).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('VTOP Registration Number / Username'),{target:{value:'SYNTHETIC'}});
    fireEvent.change(screen.getByLabelText('VTOP Password'),{target:{value:' exact synthetic password '}});
    fireEvent.change(screen.getByLabelText('CAPTCHA characters'),{target:{value:'MANUAL'}});
    const form=(screen.getByLabelText('VTOP Password') as HTMLInputElement).form!;
    act(()=>{
      fireEvent.submit(form);
      fireEvent.submit(form);
    });
    expect(screen.getByText('Signing in to VTOP…')).toBeDefined();
    expect((screen.getByRole('button',{name:'Close dialog'}) as HTMLButtonElement).disabled).toBe(true);
    expect(login).toHaveBeenCalledOnce();
    expect(login).toHaveBeenCalledWith(expect.objectContaining({password:' exact synthetic password '}));
    expect(document.querySelector('video')).toBe(video);
    expect(play).toHaveBeenCalledOnce();
    fireEvent.playing(video);
    expect(video.parentElement?.dataset.playing).toBe('true');
    rejectLogin({success:false,message:'Synthetic rejected credentials'});
    expect(await screen.findByText('Synthetic rejected credentials')).toBeDefined();
    await screen.findByRole('img',{name:'VTOP CAPTCHA'});
    expect((screen.getByLabelText('VTOP Password') as HTMLInputElement).value).toBe('');
    expect(video.parentElement?.dataset.playing).toBe('false');
  });
});

function StateProbe() {
  const app=useApp();
  return <><span data-testid="events">{app.events.length}</span><span data-testid="auth">{String(app.isAuthenticated)}</span>
    <span role="status">{app.feedbackMessage?.text}</span>
    <button onClick={()=>void app.refreshData()}>Refresh test</button><button onClick={()=>void app.logout()}>Logout test</button></>;
}
const emptyWorkspace = {
  user:{id:'synthetic',studentId:'SYNTHETIC',name:'Synthetic',vtopConnected:true},
  events:[],changes:[],notifications:[],health:{},statusReports:{},
  dailySync:{available:true,enabled:false},
};
describe('React authentication state',()=>{
  it('clears a saved schedule when its session expires while the app is open offline',async()=>{
    state.mockApp=null;
    window.history.replaceState(null,'','/calendar?skipIntro=true');
    vi.spyOn(navigator,'onLine','get').mockReturnValue(false);
    const expiresAt = Date.now()+30000;
    localStorage.setItem(offlineScheduleKey,JSON.stringify({...emptyWorkspace,expiresAt}));
    try {
      render(<AppProvider><App/></AppProvider>);
      await screen.findByText('Viewing saved data');
      vi.setSystemTime(expiresAt+1);
      fireEvent.focus(window);
      await screen.findByRole('heading',{name:'No saved schedule on this device'});
      expect(localStorage.getItem(offlineScheduleKey)).toBeNull();
    } finally {
      localStorage.removeItem(offlineScheduleKey);
      window.history.replaceState(null,'','/');
    }
  });

  it('reopens the last saved schedule offline and removes it when the live session has expired',async()=>{
    state.mockApp=null;
    window.history.replaceState(null,'','/calendar?skipIntro=true');
    const online = vi.spyOn(navigator,'onLine','get').mockReturnValue(true);
    let authenticated = true;
    const fixture = {...emptyWorkspace,events:[exam('saved-exam','2026-11-21')],expiresAt:Date.now()+3600000};
    const api = vi.fn(async(path:string) => {
      if (path==='/api/classrooms') return Response.json({rooms:[],personalEvents:[]});
      if (path==='/api/sources/sync') return Response.json({success:false,message:'VTOP is unavailable.'},{status:502});
      return authenticated ? Response.json(fixture) : Response.json({error:'AUTH_REQUIRED'},{status:401});
    });
    vi.stubGlobal('fetch',api);
    try {
      const first = render(<AppProvider><App/></AppProvider>);
      await within(await screen.findByRole('region',{name:'Selected date'})).findByText('Synthetic CAT1');
      fireEvent.click(screen.getByRole('button',{name:'Sync',exact:true}));
      fireEvent.click(within(screen.getByRole('dialog',{name:'What would you like to sync?'})).getByRole('button',{name:'VTOP',exact:true}));
      await screen.findByText('VTOP is unavailable.');
      expect(JSON.parse(localStorage.getItem(offlineScheduleKey)!).events).toHaveLength(1);
      first.unmount();

      online.mockReturnValue(false);
      api.mockClear();
      render(<AppProvider><App/></AppProvider>);
      await screen.findByText('Viewing saved data');
      expect(within(screen.getByRole('region',{name:'Selected date'})).getByText('Synthetic CAT1')).toBeDefined();
      expect((screen.getByRole('button',{name:'Offline',exact:true}) as HTMLButtonElement).disabled).toBe(true);
      expect((screen.getByRole('button',{name:'Add event',exact:true}) as HTMLButtonElement).disabled).toBe(true);
      expect(api).not.toHaveBeenCalled();

      online.mockReturnValue(true);
      authenticated = false;
      window.dispatchEvent(new Event('online'));
      await screen.findByRole('heading',{name:'Sign in to view your calendar'});
      expect(localStorage.getItem(offlineScheduleKey)).toBeNull();
      expect(screen.queryByText('Synthetic CAT1')).toBeNull();
    } finally {
      localStorage.removeItem(offlineScheduleKey);
      window.history.replaceState(null,'','/');
    }
  });

  it('makes the same destinations directly available in mobile and laptop navigation',async()=>{
    state.mockApp=null;
    window.history.replaceState(null,'','/settings?skipIntro=true');
    try {
      vi.stubGlobal('fetch',vi.fn(async()=>Response.json(emptyWorkspace)));
      render(<AppProvider><App/></AppProvider>);
      const desktop = within(await screen.findByRole('navigation',{name:'Main navigation'}));
      const mobile = within(screen.getByRole('navigation',{name:'Mobile navigation'}));
      const destinations = ['/dashboard','/exams','/calendar','/assignments','/quizzes','/updates','/rooms','/sources','/settings'];
      expect(mobile.getAllByRole('link').map(link=>link.getAttribute('href'))).toEqual(destinations);
      expect(desktop.getAllByRole('link').map(link=>link.getAttribute('href'))).toEqual(destinations);
      fireEvent.click(mobile.getByRole('link',{name:'Sources'}));
      expect(window.location.pathname).toBe('/sources');
      expect(mobile.getByRole('link',{name:'Sources'}).getAttribute('aria-current')).toBe('page');
    } finally {
      window.history.replaceState(null,'','/');
    }
  });

  it('gives an unknown URL a home link and Help a working VTOP destination', async()=>{
    state.mockApp=null;
    window.history.replaceState(null,'','/calendar/missing');
    try {
      vi.stubGlobal('fetch',vi.fn(async()=>Response.json({error:'AUTH_REQUIRED'},{status:401})));
      render(<AppProvider><App/></AppProvider>);
      expect(screen.getByRole('heading',{name:'Page not found'})).toBeDefined();
      expect(screen.getByRole('link',{name:'Go to home'}).getAttribute('href')).toBe('/');
      fireEvent.click(screen.getByRole('button',{name:'Help',exact:true}));
      fireEvent.click(screen.getByText('What if the CAPTCHA won’t load?'));
      expect(screen.getByRole('link',{name:'open official VTOP'}).getAttribute('href')).toBe('https://vtopcc.vit.ac.in/vtop/open/page');
    } finally {
      window.history.replaceState(null,'','/');
    }
  });

  it.each([['/calendar',true],['/calendar',false],['/',false]] as const)('opens Calendar from %s after sign-in with sync success %s', async(startPage,syncSuccess)=>{
    state.mockApp=null;
    window.history.replaceState(null,'',startPage+'?skipIntro=true');
    let signedIn = false;
    try {
      vi.stubGlobal('fetch',vi.fn(async(path:string)=>{
        if (path==='/api/sources/vtop/captcha') {
          return Response.json({success:true,sessionId:'calendar-fixture',captchaImage:'data:image/png;base64,c3ludGhldGlj'});
        }
        if (path==='/api/sources/vtop/login') {
          signedIn = true;
          return Response.json({success:true,user:emptyWorkspace.user,syncSuccess});
        }
        return signedIn ? Response.json(emptyWorkspace) : Response.json({error:'AUTH_REQUIRED'},{status:401});
      }));
      render(<AppProvider><App/></AppProvider>);
      fireEvent.click(await screen.findByRole('button',{name:'Connect Student Account'}));
      await screen.findByRole('img',{name:'VTOP CAPTCHA'});
      fireEvent.change(screen.getByLabelText('VTOP Registration Number / Username'),{target:{value:'SYNTHETIC'}});
      fireEvent.change(screen.getByLabelText('VTOP Password'),{target:{value:'fictional-password'}});
      fireEvent.change(screen.getByLabelText('CAPTCHA characters'),{target:{value:'FIXTURE'}});
      fireEvent.click(screen.getByRole('button',{name:'Authenticate & Connect VTOP'}));
      await screen.findByRole('heading',{name:'November 2026',level:1});
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(window.location.pathname).toBe('/calendar');
    } finally {
      window.history.replaceState(null,'','/');
    }
  });

  it.each([true,false])('clears the stale reconnect prompt immediately after verified login with a queued job %s',async(queued)=>{
    state.mockApp=null;
    window.history.replaceState(null,'','/sources?skipIntro=true');
    localStorage.removeItem(offlineScheduleKey);
    const expiredWorkspace={
      ...emptyWorkspace,
      expiresAt:Date.now()+300000,
      user:{...emptyWorkspace.user,vtopConnected:false},
      statusReports:{vtop:{status:'auth_required',isConfigured:false}},
    };
    const job={id:'vtop-fixture',source:queued?'all':'vtop',status:'queued'};
    let signedIn=false;
    let finishRefresh!:(response:Response)=>void;
    const delayedRefresh=new Promise<Response>(resolve=>{finishRefresh=resolve;});
    try {
      vi.stubGlobal('fetch',vi.fn(async(path:string,options?:RequestInit)=>{
        if (path==='/api/sources/vtop/captcha') {
          return Response.json({success:true,sessionId:'fixture',captchaImage:'data:image/png;base64,c3ludGhldGlj'});
        }
        if (path==='/api/sources/vtop/login') {
          expect(JSON.parse(String(options?.body)).syncAll).toBe(queued?true:undefined);
          signedIn=true;
          return Response.json({success:true,user:emptyWorkspace.user,syncJob:queued?job:undefined});
        }
        if (path==='/api/sources/sync/vtop-fixture') return Response.json({job});
        return signedIn ? delayedRefresh : Response.json(expiredWorkspace);
      }));
      render(<AppProvider><App/></AppProvider>);
      if (queued) {
        fireEvent.click(await screen.findByRole('button',{name:'Sync',exact:true}));
        fireEvent.click(screen.getByRole('button',{name:'All',exact:true}));
        expect(screen.getByText('Sign in to sync VTOP, LMS and VITOL.')).toBeDefined();
      } else {
        fireEvent.click(await screen.findByRole('button',{name:'Reconnect VTOP',exact:true}));
      }
      await screen.findByRole('img',{name:'VTOP CAPTCHA'});
      fireEvent.change(screen.getByLabelText('VTOP Registration Number / Username'),{target:{value:'SYNTHETIC'}});
      fireEvent.change(screen.getByLabelText('VTOP Password'),{target:{value:'fictional-password'}});
      fireEvent.change(screen.getByLabelText('CAPTCHA characters'),{target:{value:'FIXTURE'}});
      fireEvent.click(screen.getByRole('button',{name:'Authenticate & Connect VTOP'}));
      const action=await screen.findByRole('button',{name:queued?'VTOP sync queued':'Sync VTOP',exact:true});
      expect((action as HTMLButtonElement).disabled).toBe(queued);
      expect(screen.queryByRole('button',{name:/^(Re)?connect VTOP$/i})).toBeNull();
      expect(screen.queryByRole('dialog',{name:'Connect Official VTOP Portal'})).toBeNull();
      await act(async()=>finishRefresh(Response.json({...emptyWorkspace,syncJob:queued?job:undefined})));
    } finally {
      window.history.replaceState(null,'','/');
      localStorage.removeItem(offlineScheduleKey);
    }
  });

  it('keeps dashboard and navigation accessible to a returning user whose VTOP session expired',async()=>{
    state.mockApp=null;
    window.history.replaceState(null,'','/dashboard?skipIntro=true');
    try {
      vi.stubGlobal('fetch',vi.fn(async()=>Response.json({
        ...emptyWorkspace,user:{...emptyWorkspace.user,vtopConnected:false},
        statusReports:{vtop:{status:'auth_required',isConfigured:false}},
      })));
      render(<AppProvider><App/></AppProvider>);
      expect(await screen.findByRole('heading',{name:'Dashboard',exact:true})).toBeDefined();
      expect(screen.getByRole('navigation',{name:'Main navigation'})).toBeDefined();
      expect(screen.getByRole('button',{name:'Reconnect VTOP',exact:true})).toBeDefined();
      fireEvent.click(screen.getByRole('button',{name:'Open calendar'}));
      expect(await screen.findByRole('heading',{name:'November 2026',level:1})).toBeDefined();
      expect(screen.getByRole('button',{name:'Reconnect VTOP',exact:true})).toBeDefined();
    } finally {
      window.history.replaceState(null,'','/');
    }
  });

  it('walks through the workspace, opens Help, and lets the user restart the tour',async()=>{
    state.mockApp=null;
    window.history.replaceState(null,'','/dashboard?skipIntro=true');
    localStorage.removeItem(TUTORIAL_KEY);
    try {
      vi.stubGlobal('fetch',vi.fn(async()=>({
        ok:true,status:200,json:async()=>emptyWorkspace,
      })));
      render(<AppProvider><App/></AppProvider>);
      await screen.findByRole('heading',{name:'Sync your university data'});
      expect(vi.mocked(fetch).mock.calls.map(([path])=>path)).toEqual(['/api/workspace']);
      for (const title of ['Plan your week','Share class reminders','Find help any time']) {
        fireEvent.click(screen.getByRole('button',{name:'Next',exact:true}));
        expect(screen.getByRole('heading',{name:title})).toBeDefined();
      }
      fireEvent.click(screen.getByRole('button',{name:'Open Help'}));
      expect(screen.getByRole('heading',{name:'Help',exact:true})).toBeDefined();
      expect(screen.getByRole('heading',{name:'Class groups and reminders'})).toBeDefined();
      expect(localStorage.getItem(TUTORIAL_KEY)).toBe('1');
      fireEvent.click(screen.getByRole('button',{name:'CATalystCC',exact:true}));
      expect(screen.queryByRole('heading',{name:'Sync your university data'})).toBeNull();
      fireEvent.click(screen.getByRole('button',{name:'Help',exact:true}));
      fireEvent.click(screen.getByRole('button',{name:'Start tutorial'}));
      expect(screen.getByRole('heading',{name:'Sync your university data'})).toBeDefined();
    } finally {
      localStorage.removeItem(TUTORIAL_KEY);
      window.history.replaceState(null,'','/');
    }
  });

  it('clears read items from the inbox, keeps history, and preserves read status after refresh', async () => {
    state.mockApp = null;
    let notifications = ['First update', 'Second update', 'Already read'].map((title, index) => ({
      id: String(index), title, notificationType: 'new_event', isRead: index === 2,
      createdAt: '2026-11-21T05:00:00Z',
    }));
    const fetchApi = vi.fn(async (url: string) => {
      const reply = (data: object) => ({ok: true, status: 200, json: async () => data});
      if (url === '/api/notifications/0/read') {
        notifications = notifications.map(item => item.id === '0' ? {...item, isRead: true} : item);
        return reply({success: true});
      }
      if (url === '/api/notifications/read-all') {
        const ids = notifications.filter(item => !item.isRead).map(item => item.id);
        notifications = notifications.map(item => ({...item, isRead: true}));
        return reply({success: true, ids});
      }
      return reply({...emptyWorkspace, notifications, changes: [{
        eventId: 'exam', fieldName: 'startsAt', oldValue: '10:00', newValue: '11:00',
        detectedAt: '2026-11-21T06:00:00Z',
      }]});
    });
    vi.stubGlobal('fetch', fetchApi);
    render(<AppProvider><UpdatesScreen/><StateProbe/></AppProvider>);
    await screen.findByText('First update');
    expect(screen.queryByText('Already read')).toBeNull();
    expect(screen.queryByRole('heading', {name: 'Schedule changes'})).toBeNull();

    fireEvent.click(screen.getAllByRole('button', {name: 'Mark read', exact: true})[0]!);
    expect(screen.queryByText('First update')).toBeNull();
    expect(screen.getByText('Second update')).toBeDefined();

    fireEvent.click(screen.getByRole('button', {name: 'Mark All Read'}));
    await screen.findByText('You’re all caught up');
    fireEvent.click(screen.getByRole('button', {name: 'Refresh test'}));
    await waitFor(() => expect(fetchApi.mock.calls.filter(([url]) => url === '/api/workspace')).toHaveLength(3));
    expect(screen.queryByText('Second update')).toBeNull();

    fireEvent.click(screen.getByRole('button', {name: 'History'}));
    expect(screen.getByRole('heading', {name: 'Schedule changes'})).toBeDefined();
    for (const title of ['First update', 'Second update', 'Already read']) {
      expect(screen.getByText(title)).toBeDefined();
    }
    expect(screen.queryByRole('button', {name: 'Mark read', exact: true})).toBeNull();
  });

  it('checks a new sync immediately and shows verified completion and its time', async()=>{
    state.mockApp=null;
    const completedAt = '2026-11-21T14:00:00Z';
    const job = {id:'synthetic-job',source:'lms',status:'queued'};
    let complete = false;
    let releaseStatus!: () => void;
    const statusGate = new Promise<void>(resolve => { releaseStatus = resolve; });
    const fetchApi = vi.fn(async (url:string) => {
      const respond = (body:object, status=200) => ({ok:true,status,json:async()=>body});
      if (url==='/api/sources/sync') return respond({job},202);
      if (url==='/api/sources/sync/synthetic-job') {
        await statusGate;
        complete=true;
        return respond({job:{...job,status:'succeeded'}});
      }
      if (url==='/api/workspace' && complete) return respond({...emptyWorkspace,statusReports:{lms:{lastSuccessfulSyncAt:completedAt}}});
      return respond(emptyWorkspace);
    });
    vi.stubGlobal('fetch',fetchApi);
    render(<AppProvider><StateProbe/><SyncButton onReconnectVtop={vi.fn()}/></AppProvider>);
    await waitFor(()=>expect(screen.getByTestId('auth').textContent).toBe('true'));
    fireEvent.click(screen.getByRole('button',{name:'Sync',exact:true}));
    fireEvent.click(screen.getByRole('button',{name:'LMS',exact:true}));
    await screen.findByRole('button',{name:'Waiting to sync'});
    await waitFor(()=>expect(fetchApi.mock.calls.some(([path])=>path==='/api/sources/sync/synthetic-job')).toBe(true));
    expect(screen.queryByText('LMS synced.')).toBeNull();
    releaseStatus();
    await screen.findByText('LMS synced.');
    fireEvent.click(screen.getByRole('button',{name:'Sync',exact:true}));
    await waitFor(()=>expect(document.querySelector('time')?.getAttribute('datetime')).toBe(completedAt));
  });

  it.each([
    {status:200, challenge:false, attempts:2},
    {status:403, challenge:true, attempts:1},
  ])('handles an HTML CAPTCHA response with status $status', async ({status, challenge, attempts}) => {
    state.mockApp = null;
    let calls = 0;
    vi.stubGlobal('fetch',vi.fn(async (path:string)=>{
      if (path !== '/api/sources/vtop/captcha') return Response.json({error:'AUTH_REQUIRED'},{status:401});
      calls++;
      if (calls === 1) return new Response('<!DOCTYPE html><title>Unexpected page</title>',{
        status, headers:challenge ? {'cf-mitigated':'challenge'} : {},
      });
      return Response.json({success:true,sessionId:'fixture',captchaImage:'data:image/png;base64,c3ludGhldGlj'});
    }));
    render(<AppProvider><VtopConnectModal isOpen onChallenge={vi.fn()} onClose={()=>{}}/></AppProvider>);
    if (challenge) await screen.findByText(/Could not load the VTOP CAPTCHA/);
    else await screen.findByRole('img',{name:'VTOP CAPTCHA'});
    expect(calls).toBe(attempts);
    expect(screen.queryByText(/Unexpected token|DOCTYPE/)).toBeNull();
  });

  it('never repopulates private events from a stale response after logout',async()=>{
    state.mockApp=null;
    let release:(value:any)=>void=()=>{};let delayed=false;
    vi.stubGlobal('fetch',vi.fn(async(url:string)=>{
      if(url==='/api/sources/vtop/logout')return {ok:true,status:200,json:async()=>({success:true})};
      if(url==='/api/workspace' && delayed)return {ok:true,status:200,json:()=>new Promise(resolve=>{release=resolve;})};
      return {ok:true,status:200,json:async()=>emptyWorkspace};
    }));
    render(<AppProvider><StateProbe/></AppProvider>);
    await waitFor(()=>expect(screen.getByTestId('auth').textContent).toBe('true'));
    delayed=true;fireEvent.click(screen.getByRole('button',{name:'Refresh test'}));
    await waitFor(()=>expect(vi.mocked(fetch).mock.calls.filter(c=>c[0]==='/api/workspace').length).toBeGreaterThan(1));
    fireEvent.click(screen.getByRole('button',{name:'Logout test'}));
    await waitFor(()=>expect(screen.getByTestId('auth').textContent).toBe('false'));
    release({...emptyWorkspace,events:[exam('stale','2026-12-12')]});
    await new Promise(resolve=>setTimeout(resolve,0));
    expect(screen.getByTestId('events').textContent).toBe('0');
  });

  it('does not switch to offline mode on HTTP 502 workspace errors and forgets workspace on offline without saved data',async()=>{
    state.mockApp=null;
    const online=vi.spyOn(navigator,'onLine','get').mockReturnValue(true);
    let failServer=false;
    vi.stubGlobal('fetch',vi.fn(async(url:string)=>{
      if (url==='/api/workspace' && failServer) return new Response('Bad Gateway',{status:502});
      return Response.json({...emptyWorkspace,events:[exam('e1','2026-12-12')]});
    }));
    render(<AppProvider><App/></AppProvider>);
    await waitFor(()=>expect(screen.getByRole('button',{name:'Sync',exact:true})).toBeDefined());

    failServer=true;
    window.dispatchEvent(new Event('online'));
    await screen.findByText(/server is temporarily unavailable/i);
    expect(screen.queryByText('Viewing saved data')).toBeNull();

    online.mockReturnValue(false);
    localStorage.removeItem(offlineScheduleKey);
    window.dispatchEvent(new Event('offline'));
    await screen.findByRole('heading',{name:'No saved schedule on this device'});
  });

  it('clears local workspace on logout even when the server returns HTTP 500',async()=>{
    state.mockApp=null;
    vi.stubGlobal('fetch',vi.fn(async(url:string)=>{
      if (url==='/api/sources/vtop/logout') return new Response('Server Error',{status:500});
      return Response.json({...emptyWorkspace,events:[exam('e1','2026-12-12')]});
    }));
    render(<AppProvider><StateProbe/></AppProvider>);
    await waitFor(()=>expect(screen.getByTestId('auth').textContent).toBe('true'));
    fireEvent.click(screen.getByRole('button',{name:'Logout test'}));
    await waitFor(()=>expect(screen.getByTestId('auth').textContent).toBe('false'));
    expect(screen.getByTestId('events').textContent).toBe('0');
  });

  it('sorts undated PortalWork items after dated items and supports Cancelled/System/quiz_published filters in UpdatesScreen',()=>{
    state.mockApp.events=[
      {...exam('undated-da'),origin:'lms',kind:'da',title:'Undated DA',startsOn:undefined,startsAt:undefined},
      {...exam('dated-da'),origin:'lms',kind:'da',title:'Dated DA',startsOn:undefined,startsAt:undefined,dueAt:'2026-12-10T10:00:00Z'},
    ];
    const view=render(<PortalWork source="lms"/>);
    const cards=[...document.querySelectorAll('[data-event-id]')].map(el=>el.getAttribute('data-event-id'));
    expect(cards).toEqual(['dated-da','undated-da']);

    state.mockApp.notifications=[
      {id:'n-cancel',notificationType:'event_cancelled',isRead:false,createdAt:'2026-11-21T05:00:00Z',title:'Exam Cancelled Notice',body:'Cancelled'},
      {id:'n-sys',notificationType:'source_health_alert',isRead:false,createdAt:'2026-11-21T05:00:00Z',title:'Source Health Notice',body:'Degraded'},
      {id:'n-quiz',notificationType:'quiz_published',isRead:false,createdAt:'2026-11-21T05:00:00Z',title:'Quiz Published Notice',body:'New quiz'},
    ];
    view.rerender(<UpdatesScreen/>);
    const cancelledBtn=screen.getByRole('button',{name:'Cancelled'});
    fireEvent.click(cancelledBtn);
    expect(cancelledBtn.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('Exam Cancelled Notice')).toBeDefined();
    expect(screen.queryByText('Source Health Notice')).toBeNull();

    fireEvent.click(screen.getByRole('button',{name:'System'}));
    expect(screen.getByText('Source Health Notice')).toBeDefined();
    expect(screen.queryByText('Exam Cancelled Notice')).toBeNull();

    fireEvent.click(screen.getByRole('button',{name:'Deadlines & Room'}));
    expect(screen.getByText('Quiz Published Notice')).toBeDefined();
  });

  it('ignores a slow VTOP login response if logout runs before it completes', async () => {
    state.mockApp = null;
    let resolveLogin!: (value: Response) => void;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url === '/api/sources/vtop/captcha') {
        return Response.json({ success: true, sessionId: 'slow-login', captchaImage: 'data:image/png;base64,c3ludGhldGlj' });
      }
      if (url === '/api/sources/vtop/login') {
        return new Promise<Response>((resolve) => { resolveLogin = resolve; });
      }
      if (url === '/api/sources/vtop/logout') {
        return Response.json({ success: true });
      }
      return Response.json({ error: 'AUTH_REQUIRED' }, { status: 401 });
    }));
    render(<AppProvider><StateProbe /><VtopConnectModal isOpen onChallenge={vi.fn()} onClose={vi.fn()} /></AppProvider>);
    await screen.findByRole('img', { name: 'VTOP CAPTCHA' });
    fireEvent.change(screen.getByLabelText('VTOP Registration Number / Username'), { target: { value: 'SYNTHETIC' } });
    fireEvent.change(screen.getByLabelText('VTOP Password'), { target: { value: 'fictional-password' } });
    fireEvent.change(screen.getByLabelText('CAPTCHA characters'), { target: { value: 'FIXTURE' } });
    fireEvent.click(screen.getByRole('button', { name: 'Authenticate & Connect VTOP' }));
    await waitFor(() => expect(typeof resolveLogin).toBe('function'));
    fireEvent.click(screen.getByRole('button', { name: 'Logout test' }));
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([u]) => u === '/api/sources/vtop/logout')).toBe(true));
    resolveLogin(Response.json({ success: true, user: emptyWorkspace.user, events: [exam('late', '2026-12-12')] }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.getByTestId('auth').textContent).toBe('false');
    expect(screen.getByTestId('events').textContent).toBe('0');
  });

  it('uses h2 headings without skipping levels in SourcesScreen and UpdatesScreen and includes time in changeListFormat', () => {
    const sourcesView = render(<SourcesScreen onOpenVtop={vi.fn()} />);
    expect(sourcesView.container.querySelector('h1')?.textContent).toBe('Sources');
    expect(sourcesView.container.querySelectorAll('h2').length).toBe(3);
    expect(sourcesView.container.querySelectorAll('h3').length).toBe(0);

    state.mockApp.notifications = [];
    state.mockApp.changes = [{
      id: 'c1', eventId: 'dated', versionId: '2', fieldName: 'startsAt',
      oldValue: '10:00', newValue: '11:00', detectedAt: '2026-11-21T18:30:00Z',
    }];
    sourcesView.rerender(<UpdatesScreen />);
    expect(sourcesView.container.querySelector('h1')?.textContent).toBe('Updates');
    expect(sourcesView.container.querySelector('h2')?.textContent).toBe('You’re all caught up');
    expect(sourcesView.container.querySelectorAll('h3').length).toBe(0);

    fireEvent.click(screen.getByRole('button', { name: 'History' }));
    const changeTime = sourcesView.container.querySelector('ol.changes time');
    expect(changeTime?.textContent).toMatch(/00:00\s+IST$/);
  });

  it('PlannerEventForm rejects http:// links with https:// message and accepts https:// links', async () => {
    const classroomAction = vi.fn().mockResolvedValue({ roomId: undefined });
    state.mockApp.classroomAction = classroomAction;
    render(<PlannerEventForm date="2026-12-12" />);
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Test Deadline' } });
    fireEvent.change(screen.getByLabelText('Link (optional)'), { target: { value: 'http://example.com/submit' } });
    const form = screen.getByRole('button', { name: 'Save to calendar' }).closest('form')!;
    fireEvent.submit(form);
    expect(screen.getByRole('alert').textContent).toBe('Link must start with https://');
    expect(classroomAction).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Link (optional)'), { target: { value: 'https://example.com/submit' } });
    fireEvent.submit(form);
    await waitFor(() => expect(classroomAction).toHaveBeenCalledWith(expect.objectContaining({
      type: 'personal-add',
      event: expect.objectContaining({ submissionLink: 'https://example.com/submit' }),
    })));
  });
});
