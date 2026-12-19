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
import {SettingsScreen} from '../../src/ui/screens/SettingsScreen.js';
import {ExamTicketCard} from '../../src/ui/components/ExamTicketCard.js';
import {VtopConnectModal} from '../../src/ui/components/VtopConnectModal.js';
import {PasswordInput} from '../../src/ui/components/PasswordInput.js';
import {SyncButton} from '../../src/ui/components/SyncButton.js';
import {ExamDetailScreen} from '../../src/ui/screens/ExamDetailScreen.js';
import {AppProvider,useApp} from '../../src/ui/context/AppContext.js';
import {App} from '../../src/ui/App.js';
import {TUTORIAL_KEY} from '../../src/ui/components/AppTutorial.js';
import {DEFAULT_CALENDAR_GROUPS} from '../../src/ui/types.js';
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
    const get=vi.fn(async(options?:{mediation?:string})=>options?.mediation==='required'?saved:null);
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
      expect(get).toHaveBeenCalledExactlyOnceWith({password:true,mediation:'silent'});
      for (let attempt=1;attempt<=2;attempt++) {
        fireEvent.click(screen.getByRole('button',{name:'Use saved password'}));
        await screen.findByText('Saved sign-in filled. Complete the VTOP check to continue.');
        expect(get).toHaveBeenLastCalledWith({password:true,mediation:'required'});
        expect(login).toHaveBeenCalledTimes(attempt-1);
        fireEvent.change(screen.getByLabelText('CAPTCHA characters'),{target:{value:'SIM123'}});
        fireEvent.click(screen.getByRole('button',{name:'Verify CAPTCHA'}));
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
    const username=screen.getByLabelText<HTMLInputElement>('VTOP username');
    const password=screen.getByLabelText<HTMLInputElement>('Password');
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
    expect(screen.getByText(/We do this for your safety — just enter the CAPTCHA to refresh\./)).toBeDefined();
    fireEvent.click(screen.getByRole('button',{name:'Enter CAPTCHA'}));
    expect(reconnect).toHaveBeenCalledOnce();
    expect(state.mockApp.navigateTo).not.toHaveBeenCalled();
  });

  it('shows reassuring CAPTCHA copy on the calendar when lastErrorCode is AUTH_EXPIRED or SESSION_UNVERIFIED',()=>{
    state.mockApp.sourceReports.vtop = {status:'degraded',isConfigured:true,lastErrorCode:'SESSION_UNVERIFIED',lastErrorMessage:'Session unverified'};
    render(<CalendarScreen onReconnectVtop={vi.fn()}/>);
    expect(screen.getByText(/We do this for your safety — just enter the CAPTCHA to refresh\./)).toBeDefined();
    expect(screen.queryByText(/Latest sync failed\./)).toBeNull();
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

  it('requires an explicit semester when VTOP reports multiple options',()=>{
    state.mockApp.sourceReports.vtop={status:'degraded',semesters:[{id:'CH20262701',label:'Winter'},{id:'CH20262702',label:'Fall'}]};
    state.mockApp.syncSource=vi.fn();
    render(<SourcesScreen onOpenVtop={vi.fn()}/>);
    const select=screen.getByRole('combobox',{name:'Academic semester'}) as HTMLSelectElement;
    expect(select.value).toBe('');
    expect(select.selectedOptions[0]?.textContent).toBe('Choose a semester to sync');
    fireEvent.change(select,{target:{value:'CH20262701'}});
    expect(state.mockApp.syncSource).toHaveBeenCalledWith('vtop','CH20262701');
  });

  it('shows both portal sections and keeps a matched course visible even without assessments',()=>{
    state.mockApp.events=[];
    state.mockApp.sourceReports.vtop={semesterId:'CH20262701',semesters:[{id:'CH20262701',label:'Fall Semester 2026–27'}]};
    state.mockApp.sourceReports.lms={status:'live_synced',matchedCourses:[{courseCode:'TEST1001',courseTitle:'Synthetic Course',faculty:'Iris Example',classId:'CH0001',url:'https://lms.vit.ac.in/course/view.php?id=7'}]};
    state.mockApp.sourceReports.vitol={matchedCourses:[]};
    render(<DashboardScreen/>);
    const lms=screen.getByRole('region',{name:'LMS assignments'});
    const vitol=screen.getByRole('region',{name:'VITOL quizzes'});
    expect(lms.querySelector('a')?.href).toBe('https://lms.vit.ac.in/course/view.php?id=7');
    expect(lms.textContent).toContain('Iris Example');
    expect(lms.textContent).toContain('There are no assignments yet.');
    expect(vitol.textContent).toContain('Sync this source to check for assessments.');
  });

  it('shows clean empty-state copy when LMS and VITOL report empty course availability',()=>{
    state.mockApp.events=[];
    state.mockApp.sourceReports.lms={status:'live_synced',courseAvailability:'empty',matchedCourses:[]};
    state.mockApp.sourceReports.vitol={status:'live_synced',courseAvailability:'empty',matchedCourses:[]};
    render(<DashboardScreen/>);
    expect(screen.getByRole('region',{name:'LMS assignments'}).textContent).toContain('There are no assignments yet.');
    expect(screen.getByRole('region',{name:'VITOL quizzes'}).textContent).toContain('There are no quizzes yet.');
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

  it('keeps a quiz title and completion status separate from course mapping information',()=>{
    render(<ExamTicketCard density="dashboard" event={{...exam('quiz-layout'),origin:'vitol',kind:'quiz',title:'Engineering Mathematics Quiz 1',status:'completed',semesterVerification:'unverified',personalCalendarVerified:true,startsAt:'10:00',dueAt:'2026-12-12T06:00:00Z'}}/>);
    expect(screen.getByRole('heading',{name:'Engineering Mathematics Quiz 1'})).toBeDefined();
    expect(screen.getByText('Completed',{exact:true})).toBeDefined();
    expect(screen.getByText('From your portal · Course mapping pending')).toBeDefined();
    expect(screen.getByText('Opens',{exact:true})).toBeDefined();
    expect(screen.getByText('Closes',{exact:true})).toBeDefined();
    expect(screen.queryByText('Personal calendar · faculty/semester unverified')).toBeNull();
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
  it('opens in-app reconnection immediately when clicking Sync with an expired VTOP session',()=>{
    state.mockApp.sourceReports.vtop={status:'auth_required'};
    state.mockApp.syncSource=vi.fn();
    const reconnect=vi.fn();
    render(<SyncButton onReconnectVtop={reconnect}/>);
    fireEvent.click(screen.getByRole('button',{name:'Sync',exact:true}));
    expect(reconnect).toHaveBeenCalledExactlyOnceWith(true);
    expect(screen.queryByRole('dialog',{name:'What would you like to sync?'})).toBeNull();
    expect(state.mockApp.syncSource).not.toHaveBeenCalled();
  });
  it('uses source sync buttons after VTOP login without separate LMS or VITOL credential forms',()=>{
    state.mockApp.sourceReports.lms={status:'connected',isConfigured:true};state.mockApp.sourceReports.vitol={status:'connected',isConfigured:true};
    state.mockApp.syncSource=vi.fn();render(<SourcesScreen onOpenVtop={vi.fn()}/>);
    fireEvent.click(screen.getByRole('button',{name:'Sync LMS Deadlines'}));expect(state.mockApp.syncSource).toHaveBeenCalledWith('lms');
    fireEvent.click(screen.getByRole('button',{name:'Sync VITOL Quizzes'}));expect(state.mockApp.syncSource).toHaveBeenCalledWith('vitol');
    expect(screen.getAllByText('READY TO SYNC')).toHaveLength(2);expect(document.querySelector('input[type="password"]')).toBeNull();expect(screen.queryByText('Configure Moodle Token')).toBeNull();
  });
  it('allows retry with the stored VTOP session after an inconclusive check',()=>{
    state.mockApp.sourceReports.vtop={status:'degraded',isConfigured:true,lastErrorCode:'SESSION_UNVERIFIED'};
    state.mockApp.syncSource=vi.fn();
    const reconnect=vi.fn();
    render(<SourcesScreen onOpenVtop={reconnect}/>);
    fireEvent.click(screen.getByRole('button',{name:'Sync VTOP',exact:true}));
    expect(state.mockApp.syncSource).toHaveBeenCalledWith('vtop');
    expect(reconnect).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button',{name:'Enter CAPTCHA',exact:true}));
    expect(reconnect).toHaveBeenCalledOnce();
  });
  it('shows the current portal failure even when published credentials were verified earlier',()=>{
    state.mockApp.sourceReports.lms={status:'degraded',isConfigured:true,credentialsVerified:true,lastErrorCode:'ACCESS_DENIED'};
    render(<SourcesScreen onOpenVtop={vi.fn()}/>);
    expect(screen.getByText('Access denied')).toBeTruthy();
    expect(screen.queryByText('LMS connected.')).toBeNull();
  });
  it('uses one VTOP action in Sources, opening sign-in only when the session needs reconnecting',()=>{
    state.mockApp.sourceReports.vtop={status:'auth_required',semesters:[{id:'term',label:'Current term'}],semesterId:'term'};
    state.mockApp.syncSource=vi.fn();
    const openVtop=vi.fn();
    const view=render(<SourcesScreen onOpenVtop={openVtop}/>);
    expect(screen.getByText('SAFETY CHECK')).toBeDefined();
    expect(screen.getByText('Safety check')).toBeDefined();
    expect(screen.getByText('We do this for your safety — just enter the CAPTCHA to update your exams. Your saved exams are still available.')).toBeDefined();
    expect(screen.getAllByRole('button',{name:'Enter CAPTCHA via VTOP',exact:true})).toHaveLength(2);
    fireEvent.click(screen.getByRole('button',{name:'Enter CAPTCHA',exact:true}));
    expect(openVtop).toHaveBeenCalledOnce();
    expect(state.mockApp.syncSource).not.toHaveBeenCalled();
    expect(screen.queryByRole('button',{name:'Sync VTOP',exact:true})).toBeNull();
    expect((screen.getByRole('combobox',{name:'Academic semester'}) as HTMLSelectElement).disabled).toBe(true);
    state.mockApp.sourceReports.vtop={status:'connected',isConfigured:true};
    view.rerender(<SourcesScreen onOpenVtop={openVtop}/>);
    expect(screen.queryByRole('button',{name:/^(Enter CAPTCHA|(Re)?connect VTOP)$/i})).toBeNull();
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
  it('agenda includes upcoming and past exams',()=>{
    state.mockApp.events=[exam('one','2026-09-01'),exam('two','2026-10-25'),exam('three','2026-12-12')];
    render(<CalendarScreen onReconnectVtop={vi.fn()}/>);fireEvent.click(screen.getByRole('button',{name:'Agenda',exact:true}));
    expect(document.querySelectorAll('[data-event-id]').length).toBe(3);
    expect(screen.getByText('1 September 2026')).toBeDefined();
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
  it('hides exams older than 1 calendar month by default and reveals all past exams with category filters on toggle',()=>{
    state.mockApp.events=[
      exam('recent-boundary','2026-10-21'),
      {...exam('stale-past','2026-10-20'),kind:'fat',title:'Synthetic FAT'},
      exam('future','2026-11-25'),
    ];
    render(<DashboardScreen/>);
    const pastSection=screen.getByRole('region',{name:'Recent past exams'});
    expect(within(pastSection).getByText('Exams from the past month are shown.')).toBeDefined();
    expect(pastSection.querySelector('[data-event-id="recent-boundary"]')).not.toBeNull();
    expect(pastSection.querySelector('[data-event-id="stale-past"]')).toBeNull();

    fireEvent.click(within(pastSection).getByRole('button',{name:'View all past exams by category (2)'}));
    expect(pastSection.querySelector('[data-event-id="recent-boundary"]')).not.toBeNull();
    expect(pastSection.querySelector('[data-event-id="stale-past"]')).not.toBeNull();
    const filterGroup=within(pastSection).getByRole('group',{name:'Filter past exams by category'});
    const fatBtn=within(filterGroup).getByRole('button',{name:'FAT (1)'});
    const cat1Btn=within(filterGroup).getByRole('button',{name:'CAT I (1)'});
    expect(within(filterGroup).getByRole('button',{name:'All (2)'})).toBeDefined();

    fireEvent.click(fatBtn);
    expect(pastSection.querySelector('[data-event-id="stale-past"]')).not.toBeNull();
    expect(pastSection.querySelector('[data-event-id="recent-boundary"]')).toBeNull();

    fireEvent.click(cat1Btn);
    expect(pastSection.querySelector('[data-event-id="recent-boundary"]')).not.toBeNull();
    expect(pastSection.querySelector('[data-event-id="stale-past"]')).toBeNull();

    fireEvent.click(within(pastSection).getByRole('button',{name:'Show past month only'}));
    expect(within(pastSection).getByText('Exams from the past month are shown.')).toBeDefined();
    expect(pastSection.querySelector('[data-event-id="recent-boundary"]')).not.toBeNull();
    expect(pastSection.querySelector('[data-event-id="stale-past"]')).toBeNull();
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
      let loginBody: { syncAll?: boolean } | undefined;
      vi.stubGlobal('fetch',vi.fn(async(path:string, options?:RequestInit)=>{
        if (path==='/api/v1/login/challenge') return fetchCaptcha();
        if (path==='/api/v1/login') {
          loginBody = JSON.parse(String(options?.body ?? '{}'));
          return Response.json({success:true,user:emptyWorkspace.user});
        }
        return Response.json({error:'AUTH_REQUIRED'},{status:401});
      }));
      render(<AppProvider><App/></AppProvider>);
      fireEvent.click(await screen.findByRole('button',{name:'Sign in with VTOP'}));
      const official=await screen.findByRole('link',{name:'Open official VTOP',exact:true});
      expect(official.getAttribute('href')).toBe('https://vtopcc.vit.ac.in/vtop/open/page');
      expect(screen.getByText('For your safety, VTOP requested a quick CAPTCHA check — just enter the CAPTCHA to continue.')).toBeDefined();
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(screen.queryByLabelText('Password')).toBeNull();
      expect(fetchCaptcha).toHaveBeenCalledTimes(1);
      fireEvent.click(screen.getByRole('button',{name:'Enter CAPTCHA'}));
      await screen.findByRole('img',{name:'VTOP CAPTCHA'});
      expect(screen.getByRole('dialog',{name:'Sign in to CATlas'})).toBeDefined();
      expect(screen.queryByText(/VTOP requested a quick CAPTCHA check/)).toBeNull();
      fireEvent.change(screen.getByLabelText('VTOP username'),{target:{value:'SYNTHETIC'}});
      fireEvent.change(screen.getByLabelText('Password'),{target:{value:'fictional-password'}});
      fireEvent.change(screen.getByLabelText('CAPTCHA characters'),{target:{value:'FIXTURE'}});
      fireEvent.click(screen.getByRole('button',{name:'Sign in'}));
      await waitFor(()=>expect(loginBody?.syncAll).toBe(true));
    } finally {
      window.history.replaceState(null,'','/');
    }
  });
  it('shows a single sign-in progress state and preserves fields while refreshing CAPTCHA on failure',async()=>{
    let rejectLogin!: (result:{success:false;message:string}) => void;
    const login=vi.fn(()=>new Promise<{success:false;message:string}>(resolve=>{rejectLogin=resolve;}));
    state.mockApp.loginVtop=login;
    state.mockApp.fetchVtopCaptcha=vi.fn().mockResolvedValue({success:true,sessionId:'synthetic-attempt',captchaImage:'data:image/png;base64,c3ludGhldGlj'});
    render(<VtopConnectModal isOpen onChallenge={vi.fn()} onClose={vi.fn()}/>);
    await screen.findByRole('img',{name:'VTOP CAPTCHA'});
    expect(document.querySelector('video')).toBeNull();
    fireEvent.change(screen.getByLabelText('VTOP username'),{target:{value:'SYNTHETIC'}});
    fireEvent.change(screen.getByLabelText('Password'),{target:{value:' exact synthetic password '}});
    fireEvent.change(screen.getByLabelText('CAPTCHA characters'),{target:{value:'MANUAL'}});
    const form=(screen.getByLabelText('Password') as HTMLInputElement).form!;
    act(()=>{
      fireEvent.submit(form);
      fireEvent.submit(form);
    });
    expect(screen.getByText('Signing in to VTOP…')).toBeDefined();
    expect((screen.getByRole('button',{name:'Close dialog'}) as HTMLButtonElement).disabled).toBe(true);
    expect(login).toHaveBeenCalledOnce();
    expect(login).toHaveBeenCalledWith(expect.objectContaining({password:' exact synthetic password '}));
    rejectLogin({success:false,message:'Synthetic rejected credentials'});
    expect(await screen.findByText('Synthetic rejected credentials')).toBeDefined();
    await screen.findByRole('img',{name:'VTOP CAPTCHA'});
    expect((screen.getByLabelText('Password') as HTMLInputElement).value).toBe(' exact synthetic password ');
  });
});

function StateProbe() {
  const app=useApp();
  return <><span data-testid="events">{app.events.length}</span><span data-testid="auth">{String(app.isAuthenticated)}</span>
    <span data-testid="captcha-prompt-count">{app.captchaPromptCount}</span>
    <span role="status" data-feedback-type={app.feedbackMessage?.type}>{app.feedbackMessage?.text}</span>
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
      if (path==='/api/v1/sync') return Response.json({success:false,message:'VTOP is unavailable.'},{status:502});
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
      const destinations = ['/dashboard','/exams','/calendar','/rooms','/assignments','/quizzes','/updates','/sources','/settings'];
      expect(mobile.getAllByRole('link').map(link=>link.getAttribute('href'))).toEqual(destinations.slice(0,4));
      fireEvent.click(mobile.getByRole('button',{name:'More'}));
      expect(mobile.getAllByRole('link').map(link=>link.getAttribute('href')).sort()).toEqual([...destinations].sort());
      expect(desktop.getAllByRole('link').map(link=>link.getAttribute('href'))).toEqual(destinations);
      fireEvent.click(mobile.getByRole('link',{name:'Sources'}));
      expect(window.location.pathname).toBe('/sources');
      expect(desktop.getByRole('link',{name:'Sources'}).getAttribute('aria-current')).toBe('page');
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

  it.each([['/calendar',true],['/calendar',false],['/',false]] as const)('keeps Calendar deep links and opens overview from home after sign-in %s, sync success %s', async(startPage,syncSuccess)=>{
    state.mockApp=null;
    window.history.replaceState(null,'',startPage+'?skipIntro=true');
    let signedIn = false;
    try {
      vi.stubGlobal('fetch',vi.fn(async(path:string)=>{
        if (path==='/api/v1/login/challenge') {
          return Response.json({success:true,sessionId:'calendar-fixture',captchaImage:'data:image/png;base64,c3ludGhldGlj'});
        }
        if (path==='/api/v1/login') {
          signedIn = true;
          return Response.json({success:true,user:emptyWorkspace.user,syncSuccess});
        }
        return signedIn ? Response.json(emptyWorkspace) : Response.json({error:'AUTH_REQUIRED'},{status:401});
      }));
      render(<AppProvider><App/></AppProvider>);
      fireEvent.click(await screen.findByRole('button',{name:'Sign in with VTOP'}));
      await screen.findByRole('img',{name:'VTOP CAPTCHA'});
      fireEvent.change(screen.getByLabelText('VTOP username'),{target:{value:'SYNTHETIC'}});
      fireEvent.change(screen.getByLabelText('Password'),{target:{value:'fictional-password'}});
      fireEvent.change(screen.getByLabelText('CAPTCHA characters'),{target:{value:'FIXTURE'}});
      fireEvent.click(screen.getByRole('button',{name:'Sign in'}));
      await screen.findByRole('heading',{name:startPage==='/'?'Your academic dashboard':'November 2026',level:1});
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(window.location.pathname).toBe(startPage==='/'?'/dashboard':'/calendar');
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
        if (path==='/api/v1/login/challenge') {
          return Response.json({success:true,sessionId:'fixture',captchaImage:'data:image/png;base64,c3ludGhldGlj'});
        }
        if (path==='/api/v1/login') {
          expect(JSON.parse(String(options?.body)).syncAll).toBe(queued?true:undefined);
          signedIn=true;
          return Response.json({success:true,user:emptyWorkspace.user,syncJob:queued?job:undefined});
        }
        if (path==='/api/v1/sync/vtop-fixture') return Response.json({job});
        return signedIn ? delayedRefresh : Response.json(expiredWorkspace);
      }));
      render(<AppProvider><App/></AppProvider>);
      if (queued) {
        fireEvent.click(await screen.findByRole('button',{name:'Sync',exact:true}));
        await screen.findByRole('dialog',{name:'Sign in to CATlas'});
      } else {
        const vtopSection = await screen.findByRole('region',{name:'VTOP source'});
        fireEvent.click(within(vtopSection).getByRole('button',{name:'Enter CAPTCHA',exact:true}));
      }
      await screen.findByRole('img',{name:'VTOP CAPTCHA'});
      fireEvent.change(screen.getByLabelText('VTOP username'),{target:{value:'SYNTHETIC'}});
      fireEvent.change(screen.getByLabelText('Password'),{target:{value:'fictional-password'}});
      fireEvent.change(screen.getByLabelText('CAPTCHA characters'),{target:{value:'FIXTURE'}});
      fireEvent.click(screen.getByRole('button',{name:'Sign in'}));
      const action=await screen.findByRole('button',{name:queued?'VTOP sync queued':'Sync VTOP',exact:true});
      expect((action as HTMLButtonElement).disabled).toBe(queued);
      expect(screen.queryByRole('button',{name:/^(Enter CAPTCHA|(Re)?connect VTOP)$/i})).toBeNull();
      expect(screen.queryByRole('dialog',{name:'Connect Official VTOP Portal'})).toBeNull();
      await act(async()=>finishRefresh(Response.json({...emptyWorkspace,syncJob:queued?job:undefined})));
    } finally {
      window.history.replaceState(null,'','/');
      localStorage.removeItem(offlineScheduleKey);
    }
  });

  it('keeps the signed-in dashboard available when VTOP expires',async()=>{
    state.mockApp=null;
    window.history.replaceState(null,'','/dashboard?skipIntro=true');
    try {
      vi.stubGlobal('fetch',vi.fn(async()=>Response.json({
        ...emptyWorkspace,user:{...emptyWorkspace.user,vtopConnected:false},
        statusReports:{vtop:{status:'auth_required',isConfigured:false}},
      })));
      render(<AppProvider><App/></AppProvider>);
      await screen.findByRole('heading',{name:'Your academic dashboard',exact:true});
      expect(screen.getByText('Quick safety check')).toBeDefined();
      expect(screen.getByText('We do this for your safety — just enter the CAPTCHA to continue. Your saved exams and coursework are still available.')).toBeDefined();
      expect(screen.getAllByRole('button',{name:'Enter CAPTCHA',exact:true})).toHaveLength(2);
      expect(screen.getByRole('button',{name:'Sync',exact:true})).toBeDefined();
      expect(screen.queryByRole('button',{name:'Sign in with VTOP'})).toBeNull();
      expect(window.location.pathname).toBe('/dashboard');
    } finally {window.history.replaceState(null,'','/');}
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
      await screen.findByRole('heading',{name:'Your academic dashboard'});
      expect(screen.queryByRole('heading',{name:'Sync your university data'})).toBeNull();
      fireEvent.click(screen.getByRole('button',{name:'Help',exact:true}));
      fireEvent.click(screen.getByRole('button',{name:'Start tutorial'}));
      await screen.findByRole('heading',{name:'Sync your university data'});
      for (const title of ['Plan your week','Share class reminders','Find help any time']) {
        fireEvent.click(screen.getByRole('button',{name:'Next',exact:true}));
        expect(screen.getByRole('heading',{name:title})).toBeDefined();
      }
      fireEvent.click(screen.getByRole('button',{name:'Open Help'}));
      expect(screen.getByRole('heading',{name:'Help',exact:true})).toBeDefined();
      expect(screen.getByRole('heading',{name:'Class groups and reminders'})).toBeDefined();
      expect(localStorage.getItem(TUTORIAL_KEY)).toBe('1');
      fireEvent.click(screen.getByRole('button',{name:'CATlas',exact:true}));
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
    await waitFor(() => expect(fetchApi.mock.calls.filter(([url]) => url === '/api/v1/workspace')).toHaveLength(3));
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
      if (url==='/api/v1/sync') return respond({job},202);
      if (url==='/api/v1/sync/synthetic-job') {
        await statusGate;
        complete=true;
        return respond({job:{...job,status:'succeeded'}});
      }
      if (url==='/api/v1/workspace' && complete) return respond({...emptyWorkspace,statusReports:{lms:{lastSuccessfulSyncAt:completedAt}}});
      return respond(emptyWorkspace);
    });
    vi.stubGlobal('fetch',fetchApi);
    render(<AppProvider><StateProbe/><SyncButton onReconnectVtop={vi.fn()}/></AppProvider>);
    await waitFor(()=>expect(screen.getByTestId('auth').textContent).toBe('true'));
    fireEvent.click(screen.getByRole('button',{name:'Sync',exact:true}));
    fireEvent.click(screen.getByRole('button',{name:'LMS',exact:true}));
    await screen.findByRole('button',{name:'Waiting to sync'});
    await waitFor(()=>expect(fetchApi.mock.calls.some(([path])=>path==='/api/v1/sync/synthetic-job')).toBe(true));
    expect(screen.queryByText('Synced.')).toBeNull();
    releaseStatus();
    await screen.findByText('Synced.');
    fireEvent.click(screen.getByRole('button',{name:'Sync',exact:true}));
    await waitFor(()=>expect(document.querySelector('time')?.getAttribute('datetime')).toBe(completedAt));
  });

  it.each([
    {
      name: 'synchronous verified_empty response',
      payload: {
        success: true,
        partial: false,
        results: { vtop: { state: 'verified_empty' }, lms: { state: 'synchronized' } },
        message: 'VTOP verified an empty schedule. LMS updated.',
      },
      status: 200,
      expectedToast: 'Synced.',
    },
    {
      name: 'partial synchronous sync response',
      payload: {
        success: false,
        partial: true,
        outcomes: { vtop: { added: 0, updated: 0 } },
        results: { vtop: { state: 'verified_empty' }, lms: { state: 'upstream_unavailable' } },
        message: 'VTOP verified an empty schedule. LMS temporarily unavailable.',
      },
      status: 200,
      expectedToast: 'Synced.',
    },
    {
      name: 'auth_required synchronous sync response',
      payload: {
        success: false,
        partial: false,
        outcomes: {},
        failures: { vtop: 'AUTH_EXPIRED' },
        statusReports: { vtop: { status: 'auth_required' } },
        results: { vtop: { state: 'sign_in_required', code: 'AUTH_EXPIRED' } },
        message: 'VTOP requires sign-in.',
      },
      status: 502,
      expectedToast: 'We do this for your safety — just enter the CAPTCHA to sync.',
      expectedTone: 'info',
      expectedCaptchaPrompts: 1,
    },
    {
      name: 'all-failed synchronous sync response',
      payload: {
        success: false,
        partial: false,
        outcomes: {},
        results: {
          vtop: { state: 'upstream_unavailable' },
          lms: { state: 'upstream_unavailable', dependency: 'vtop' },
        },
        message: 'VTOP temporarily unavailable. LMS temporarily unavailable (requires access to VTOP).',
      },
      status: 502,
      expectedToast: 'Sync finished — open Sync to check details.',
      expectedTone: 'warning',
    },
  ])('shows concise sync toast for $name without dumping verbose empty-schedule text', async ({ payload, status, expectedToast, expectedTone, expectedCaptchaPrompts = 0 }) => {
    state.mockApp = null;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url === '/api/v1/sync') return Response.json(payload, { status });
      return Response.json(emptyWorkspace);
    }));
    render(<AppProvider><StateProbe/><SyncButton onReconnectVtop={vi.fn()}/></AppProvider>);
    await waitFor(() => expect(screen.getByTestId('auth').textContent).toBe('true'));
    fireEvent.click(screen.getByRole('button', { name: 'Sync', exact: true }));
    fireEvent.click(screen.getByRole('button', { name: 'All', exact: true }));
    const toast = await screen.findByText(expectedToast);
    if (expectedTone) expect(toast.getAttribute('data-feedback-type')).toBe(expectedTone);
    expect(screen.getByTestId('captcha-prompt-count').textContent).toBe(String(expectedCaptchaPrompts));
    expect(screen.queryByText(/verified an empty schedule/i)).toBeNull();
  });

  it('shows reassuring CAPTCHA message in PortalWork when VTOP requires auth', () => {
    state.mockApp.sourceReports = { vtop: { status: 'auth_required' }, lms: { isConfigured: false } };
    render(<PortalWork source="lms" />);
    expect(screen.getByText('We do this for your safety — just enter the CAPTCHA to refresh.')).toBeDefined();
  });

  it('hides diagnostic lastErrorMessage strings in PortalWork and distinguishes incomplete syncs', () => {
    state.mockApp.events = [];
    state.mockApp.sourceReports = {
      vtop: { status: 'live_synced' },
      lms: { status: 'degraded', isConfigured: true, lastErrorMessage: 'Some course or calendar details could not be verified.' },
      vitol: { status: 'degraded', isConfigured: true, lastErrorMessage: 'VTOP account discovery is required. Source not connected' },
    };
    const view = render(<PortalWork source="lms" />);
    expect(screen.queryByText(/Some course or calendar details/)).toBeNull();
    expect(screen.getByText(/Some course details are pending verification/)).toBeDefined();
    view.rerender(<PortalWork source="vitol" />);
    expect(screen.queryByText(/VTOP account discovery is required/)).toBeNull();
    expect(screen.getByText(/Some course details are pending verification/)).toBeDefined();
  });

  it('shows concise sync toast on async syncJob completion with verified_empty and partial results', async () => {
    state.mockApp = null;
    const job = { id: 'empty-job', source: 'all', status: 'queued' };
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url === '/api/v1/sync') return Response.json({ job }, { status: 202 });
      if (url === '/api/v1/sync/empty-job') {
        return Response.json({
          job: {
            ...job,
            status: 'succeeded',
            message: 'VTOP verified an empty schedule. LMS temporarily unavailable.',
            results: { vtop: { state: 'verified_empty' }, lms: { state: 'upstream_unavailable' } },
          },
        });
      }
      return Response.json(emptyWorkspace);
    }));
    render(<AppProvider><StateProbe/><SyncButton onReconnectVtop={vi.fn()}/></AppProvider>);
    await waitFor(() => expect(screen.getByTestId('auth').textContent).toBe('true'));
    fireEvent.click(screen.getByRole('button', { name: 'Sync', exact: true }));
    fireEvent.click(screen.getByRole('button', { name: 'All', exact: true }));
    await screen.findByText('Synced.');
    expect(screen.queryByText(/verified an empty schedule/i)).toBeNull();
  });

  it('displays What’s synced breakdown with per-source counts, calendar days, and status pills in SyncButton', () => {
    state.mockApp.events = [
      exam('e1', '2026-12-10'),
      exam('e2', '2026-12-12'),
      { ...exam('a1', '2026-12-14'), origin: 'lms', kind: 'da' },
    ];
    state.mockApp.academicCalendar = [
      { date: '2026-12-01', label: 'Instructional day', dayType: 'instructional' },
      { date: '2026-12-02', label: 'Instructional day', dayType: 'instructional' },
      { date: '2026-12-03', label: 'Holiday', dayType: 'holiday' },
    ];
    state.mockApp.sourceReports = {
      vtop: { status: 'live_synced', lastSuccessfulSyncAt: '2026-11-21T04:00:00Z' },
      lms: { status: 'degraded', lastErrorMessage: 'LMS timed out.', lastSuccessfulSyncAt: '2026-11-21T03:00:00Z' },
      vitol: { status: 'auth_required' },
    };

    render(<SyncButton onReconnectVtop={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Sync', exact: true }));

    const dialog = screen.getByRole('dialog', { name: 'What would you like to sync?' });
    expect(within(dialog).getByText("What's synced")).toBeDefined();

    const vtopRow = dialog.querySelector('.sync-status-row[data-source="vtop"]') as HTMLElement;
    expect(within(vtopRow).getByText('2 exams · 3 calendar days')).toBeDefined();
    expect(within(vtopRow).getByText('Synced')).toBeDefined();

    const lmsRow = dialog.querySelector('.sync-status-row[data-source="lms"]') as HTMLElement;
    expect(within(lmsRow).getByText('1 assignment')).toBeDefined();
    expect(within(lmsRow).getByText('Note')).toBeDefined();
    expect(within(lmsRow).getByText('LMS timed out.')).toBeDefined();

    const vitolRow = dialog.querySelector('.sync-status-row[data-source="vitol"]') as HTMLElement;
    expect(within(vitolRow).getByText('No quizzes')).toBeDefined();
    expect(within(vitolRow).getByText('Safety check')).toBeDefined();
  });

  it.each([
    {status:200, challenge:false, attempts:2},
    {status:403, challenge:true, attempts:1},
  ])('handles an HTML CAPTCHA response with status $status', async ({status, challenge, attempts}) => {
    state.mockApp = null;
    let calls = 0;
    vi.stubGlobal('fetch',vi.fn(async (path:string)=>{
      if (path !== '/api/v1/login/challenge') return Response.json({error:'AUTH_REQUIRED'},{status:401});
      calls++;
      if (calls === 1) return new Response('<!DOCTYPE html><title>Unexpected page</title>',{
        status, headers:challenge ? {'cf-mitigated':'challenge'} : {},
      });
      return Response.json({success:true,sessionId:'fixture',captchaImage:'data:image/png;base64,c3ludGhldGlj'});
    }));
    const onChallenge=vi.fn();
    render(<AppProvider><VtopConnectModal isOpen onChallenge={onChallenge} onClose={()=>{}}/></AppProvider>);
    if (challenge) {await screen.findByText('CATlas could not reach the sign-in service. Try again later.');expect(onChallenge).not.toHaveBeenCalled();}
    else await screen.findByRole('img',{name:'VTOP CAPTCHA'});
    expect(calls).toBe(attempts);
    expect(screen.queryByText(/Unexpected token|DOCTYPE/)).toBeNull();
  });

  it('never repopulates private events from a stale response after logout',async()=>{
    state.mockApp=null;
    let release:(value:any)=>void=()=>{};let delayed=false;
    vi.stubGlobal('fetch',vi.fn(async(url:string)=>{
      if(url==='/api/v1/logout')return {ok:true,status:200,json:async()=>({success:true})};
      if(url==='/api/v1/workspace' && delayed)return {ok:true,status:200,json:()=>new Promise(resolve=>{release=resolve;})};
      return {ok:true,status:200,json:async()=>emptyWorkspace};
    }));
    render(<AppProvider><StateProbe/></AppProvider>);
    await waitFor(()=>expect(screen.getByTestId('auth').textContent).toBe('true'));
    delayed=true;fireEvent.click(screen.getByRole('button',{name:'Refresh test'}));
    await waitFor(()=>expect(vi.mocked(fetch).mock.calls.filter(c=>c[0]==='/api/v1/workspace').length).toBeGreaterThan(1));
    fireEvent.click(screen.getByRole('button',{name:'Logout test'}));
    await waitFor(()=>expect(screen.getByTestId('auth').textContent).toBe('false'));
    release({...emptyWorkspace,events:[exam('stale','2026-12-12')]});
    await new Promise(resolve=>setTimeout(resolve,0));
    expect(screen.getByTestId('events').textContent).toBe('0');
  });

  it('defaults to General Semester, lists only General-category tracks, and switches to General Flexible', async () => {
    state.mockApp = null;
    window.history.replaceState(null, '', '/calendar?skipIntro=true');
    try {
      const entryA = {
        id: 'acal-1',
        date: '2026-12-10',
        title: 'First Instructional Day',
        type: 'instructional',
        category: 'General',
        semesterId: 'CH20262705',
        classGroupId: 'ALL',
      };
      const entryB = {
        id: 'acal-2',
        date: '2026-12-15',
        title: 'Flexible Track Workshop',
        type: 'other',
        category: 'General',
        semesterId: 'CH20262705',
        classGroupId: 'ALL02',
      };
      vi.stubGlobal('fetch', vi.fn(async (path: string) => {
        if (path === '/api/classrooms') return Response.json({ rooms: [], personalEvents: [] });
        return Response.json({
          ...emptyWorkspace,
          academicCalendar: [entryA],
          academicCalendarGroups: DEFAULT_CALENDAR_GROUPS,
          academicCalendarByGroup: {
            ALL: [entryA],
            ALL02: [entryB],
          },
        });
      }));
      render(<AppProvider><App /></AppProvider>);
      await screen.findByText('Academic calendar synced · 1 entries');

      const select = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Select academic calendar group' });
      expect(select.value).toBe('ALL');
      const optionLabels = [...select.options].map(option => option.textContent);
      expect(optionLabels).toEqual(['General Semester', 'General Flexible', 'General Freshers', 'General LAW']);
      expect(optionLabels).not.toContain('Flexible Freshers');
      expect(optionLabels).not.toContain('Cohort LAW');
      expect(optionLabels).not.toContain('Flexible Research');
      expect(optionLabels).not.toContain('Weekend Intra Semester');

      fireEvent.click(screen.getByRole('button', { name: 'Agenda', exact: true }));
      expect(screen.getByText('First Instructional Day')).toBeDefined();
      expect(screen.queryByText('Flexible Track Workshop')).toBeNull();

      fireEvent.change(select, { target: { value: 'ALL02' } });
      await screen.findByText('Flexible Track Workshop');
      expect(screen.queryByText('First Instructional Day')).toBeNull();
    } finally {
      window.history.replaceState(null, '', '/');
    }
  });

  it('shows an actionable partial sync diagnosis rather than implying a disconnected portal', () => {
    state.mockApp.sourceReports.lms = {status:'degraded',isConfigured:true,itemsDetected:0,lastErrorMessage:'Connected; partial sync: the enrolled course list could not be verified. Previously verified records are retained.'};
    render(<SourcesScreen onOpenVtop={vi.fn()} />);
    expect(screen.getByText('PARTIAL SYNC')).toBeDefined();
    expect(screen.getByText('Connected · partial sync')).toBeDefined();
    expect(screen.getByText(/the enrolled course list could not be verified/)).toBeDefined();
    cleanup();
    state.mockApp.sourceReports.lms = {status:'degraded',isConfigured:true,itemsDetected:0,calendarVerifiedAt:'2026-12-19T12:30:00.000Z',calendarAssessmentCount:0,courseMapping:[{title:'Synthetic Course',instructors:['Iris Example'],candidateCodes:['TEST1001'],state:'instructor_mismatch_or_ambiguous'}]};
    render(<SourcesScreen onOpenVtop={vi.fn()} />);
    expect(screen.getByText(/no assessment records returned/)).toBeDefined();
    expect(screen.getByText('Course verification · 0/1 current subjects matched · 1 enrolled')).toBeDefined();
    expect(screen.getByText('Synthetic Course')).toBeDefined();

  });

  it('connects LMS directly via modal and shows tracked item counts on degraded LMS/VITOL cards', async () => {
    state.mockApp.sourceReports.lms = { status: 'degraded', isConfigured: true, itemsDetected: 3, lastErrorMessage: 'Partial match.' };
    state.mockApp.sourceReports.vitol = { status: 'degraded', isConfigured: true, itemsDetected: 0 };
    state.mockApp.events = [{ ...exam('q1'), origin: 'vitol', kind: 'quiz' }];
    state.mockApp.refreshData = vi.fn().mockResolvedValue(undefined);
    const fetchMock = vi.fn(async (path: string, options?: RequestInit) => {
      if (path === '/api/sources/lms/connect') {
        expect(options?.method).toBe('POST');
        expect(JSON.parse(String(options?.body))).toEqual({ password: 'custom-lms-password' });
        return Response.json({ success: true, statusReports: {}, health: {}, events: [] });
      }
      return Response.json({});
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<SourcesScreen onOpenVtop={vi.fn()} />);
    expect(screen.getByText('3 Tracked')).toBeDefined();
    expect(screen.getByText('1 In calendar')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Connect LMS directly' }));
    const dialog = screen.getByRole('dialog', { name: 'Connect LMS' });
    fireEvent.change(within(dialog).getByLabelText('LMS password'), { target: { value: 'custom-lms-password' } });
    fireEvent.submit(dialog.querySelector('form')!);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/sources/lms/connect', expect.objectContaining({ method: 'POST' })));
    await waitFor(() => expect(state.mockApp.refreshData).toHaveBeenCalled());
  });

  it('opens CAPTCHA modal automatically after sync expires and syncs all sources once verified', async () => {
    state.mockApp = null;
    window.history.replaceState(null, '', '/dashboard?skipIntro=true');
    let reauthenticated = false;
    const syncBodies: Array<{ source?: string }> = [];
    try {
      vi.stubGlobal('fetch', vi.fn(async (path: string, options?: RequestInit) => {
        if (path === '/api/v1/sync') {
          const body = JSON.parse(String(options?.body ?? '{}')) as { source?: string };
          syncBodies.push(body);
          if (!reauthenticated) {
            return Response.json({
              success: false,
              partial: false,
              outcomes: {},
              failures: { vtop: 'AUTH_EXPIRED' },
              statusReports: { vtop: { status: 'auth_required', isConfigured: false } },
              results: { vtop: { state: 'sign_in_required', code: 'AUTH_EXPIRED' } },
            }, { status: 502 });
          }
          return Response.json({
            success: true,
            partial: false,
            results: { vtop: { state: 'verified_empty' }, lms: { state: 'synchronized' } },
          });
        }
        if (path === '/api/v1/login/challenge') {
          return Response.json({ success: true, sessionId: 'reauth-session', captchaImage: 'data:image/png;base64,c3ludGhldGlj' });
        }
        if (path === '/api/v1/login') {
          const body = JSON.parse(String(options?.body ?? '{}')) as { syncAll?: boolean };
          expect(body.syncAll).toBe(true);
          reauthenticated = true;
          return Response.json({ success: true, user: emptyWorkspace.user, syncDeferred: true });
        }
        return Response.json(emptyWorkspace);
      }));
      render(<AppProvider><App /></AppProvider>);
      fireEvent.click(await screen.findByRole('button', { name: 'Sync', exact: true }));
      fireEvent.click(screen.getByRole('button', { name: 'All', exact: true }));
      await screen.findByRole('dialog', { name: 'Safety check — Enter CAPTCHA' });
      await screen.findByRole('img', { name: 'VTOP CAPTCHA' });
      fireEvent.change(screen.getByLabelText('VTOP username'), { target: { value: 'SYNTHETIC' } });
      fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'fictional-password' } });
      fireEvent.change(screen.getByLabelText('CAPTCHA characters'), { target: { value: 'FIXTURE' } });
      fireEvent.click(screen.getByRole('button', { name: 'Verify CAPTCHA' }));
      await screen.findByText('Synced.');
      expect(syncBodies).toEqual([{ source: 'all' }, { source: 'all' }]);
    } finally {
      window.history.replaceState(null, '', '/');
    }
  });

  it('gates calendar day types and holidays by the active source filter', () => {
    state.mockApp.events = [exam('e1', '2026-11-18')];
    state.mockApp.academicCalendar = [
      { id: 'hol-1', date: '2026-11-15', title: 'Diwali Holiday', type: 'holiday', category: 'General' },
    ];
    render(<CalendarScreen onReconnectVtop={vi.fn()} />);

    expect(screen.getByRole('button', { name: /Inspect 2026-11-15/ }).getAttribute('data-holiday')).toBe('true');
    expect(screen.getByRole('button', { name: /Inspect 2026-11-18/ }).getAttribute('data-day-type')).toBe('exam');

    fireEvent.click(screen.getByRole('button', { name: 'LMS' }));
    expect(screen.getByRole('button', { name: /Inspect 2026-11-15/ }).getAttribute('data-holiday')).toBeNull();
    expect(screen.getByRole('button', { name: /Inspect 2026-11-15/ }).getAttribute('data-day-type')).toBeNull();
    expect(screen.getByRole('button', { name: /Inspect 2026-11-18/ }).getAttribute('data-day-type')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'VTOP' }));
    expect(screen.getByRole('button', { name: /Inspect 2026-11-15/ }).getAttribute('data-holiday')).toBeNull();
    expect(screen.getByRole('button', { name: /Inspect 2026-11-18/ }).getAttribute('data-day-type')).toBe('exam');

    fireEvent.click(screen.getByRole('button', { name: 'Academic calendar' }));
    expect(screen.getByRole('button', { name: /Inspect 2026-11-15/ }).getAttribute('data-holiday')).toBe('true');
    expect(screen.getByRole('button', { name: /Inspect 2026-11-18/ }).getAttribute('data-day-type')).toBeNull();
  });

  it('filters SyncButton vtopCount to visible official exams and dedupes academic calendar days across groups', () => {
    state.mockApp.events = [exam('dated', '2026-12-10'), exam('undated')];
    const sharedEntry = { id: 'acal-1', date: '2026-12-01', title: 'Instructional Day', type: 'instructional' };
    state.mockApp.academicCalendar = [sharedEntry];
    state.mockApp.academicCalendarByGroup = {
      ALL: [sharedEntry],
      ALL02: [{ id: 'acal-2', date: '2026-12-02', title: 'Holiday', type: 'holiday' }],
    };
    render(<SyncButton onReconnectVtop={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Sync', exact: true }));
    const dialog = screen.getByRole('dialog', { name: 'What would you like to sync?' });
    const vtopRow = dialog.querySelector('.sync-status-row[data-source="vtop"]') as HTMLElement;
    expect(within(vtopRow).getByText('1 exam · 2 calendar days')).toBeDefined();
  });

  it('handles non-JSON 502 HTML responses in SourcesScreen without leaking SyntaxError', async () => {
    state.mockApp.sourceReports.vtop = { status: 'connected', isConfigured: true };
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html><body>502 Bad Gateway</body></html>', { status: 502 })));
    render(<SourcesScreen onOpenVtop={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Choose VTOP-published account' }));
    await screen.findByText('Could not read VTOP accounts.');
    expect(screen.queryByText(/Unexpected token|JSON/i)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Close dialog' }));
    expect(screen.queryByText('Could not read VTOP accounts.')).toBeNull();
  });

  it('filters system alerts in UpdatesScreen with System pill', () => {
    state.mockApp.notifications = [
      { id: 'n1', notificationType: 'source_health_alert', isRead: false, createdAt: '2026-11-21T05:00:00Z', title: 'VTOP session degraded', body: 'Check Sources' },
      { id: 'n2', notificationType: 'schedule_changed', isRead: false, createdAt: '2026-11-21T05:00:00Z', title: 'Exam moved', body: 'New date' },
    ];
    render(<UpdatesScreen />);
    fireEvent.click(screen.getByRole('button', { name: 'System' }));
    expect(screen.getByText('VTOP session degraded')).toBeDefined();
    expect(screen.queryByText('Exam moved')).toBeNull();
  });

  it('preserves confirmed empty schedule and deadlines copy on DashboardScreen when lastSuccessfulSyncAt exists despite auth_required', () => {
    const lastSuccessfulSyncAt = '2026-11-21T04:00:00Z';
    state.mockApp.events = [];
    state.mockApp.sourceReports = {
      vtop: { status: 'auth_required', lastSuccessfulSyncAt },
      lms: { status: 'auth_required', lastSuccessfulSyncAt },
      vitol: { status: 'auth_required', lastSuccessfulSyncAt },
    };
    render(<DashboardScreen onOpenVtop={vi.fn()} />);
    expect(screen.getByText('There are no exams, Yay!')).toBeDefined();
    expect(screen.getByText('No upcoming exams in your saved schedule.')).toBeDefined();
    expect(screen.getByRole('button', { name: 'Enter CAPTCHA' })).toBeDefined();
    expect(screen.getByText('No upcoming deadlines in your synced data.')).toBeDefined();
  });

  it('auto-loads ALL when empty and switches between General-category tracks via dropdown', async () => {
    const selectAcademicCalendarGroup = vi.fn().mockResolvedValue(undefined);
    const entryGeneral = {
      id: 'acal-all-1',
      date: '2026-11-24',
      title: 'Regular Classes Begin',
      type: 'instructional',
      category: 'General',
      semesterId: 'CH20262705',
      classGroupId: 'ALL',
    };
    const entryFlexible = {
      id: 'acal-all02-1',
      date: '2026-11-24',
      title: 'Flexible Course Review',
      type: 'other',
      category: 'General',
      semesterId: 'CH20262705',
      classGroupId: 'ALL02',
    };
    state.mockApp.academicCalendar = [];
    state.mockApp.academicCalendarGroups = DEFAULT_CALENDAR_GROUPS;
    state.mockApp.academicCalendarGroupId = 'ALL';
    state.mockApp.academicCalendarByGroup = {};
    state.mockApp.selectAcademicCalendarGroup = selectAcademicCalendarGroup;
    state.mockApp.loadingAcademicGroup = null;

    const view = render(<CalendarScreen onReconnectVtop={vi.fn()} />);
    await waitFor(() => expect(selectAcademicCalendarGroup).toHaveBeenCalledWith('ALL'));
    expect(selectAcademicCalendarGroup).not.toHaveBeenCalledWith('__ALL_GROUPS__');

    const select = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Select academic calendar group' });
    expect(select.value).toBe('ALL');
    expect([...select.options].map(option => option.textContent)).toEqual([
      'General Semester',
      'General Flexible',
      'General Freshers',
      'General LAW',
    ]);

    state.mockApp.loadingAcademicGroup = 'ALL';
    view.rerender(<CalendarScreen onReconnectVtop={vi.fn()} />);
    expect(screen.getByText('Loading General Semester…')).toBeDefined();

    state.mockApp.loadingAcademicGroup = null;
    state.mockApp.academicCalendar = [entryGeneral];
    state.mockApp.academicCalendarByGroup = {
      ALL: [entryGeneral],
      ALL02: [entryFlexible],
    };
    view.rerender(<CalendarScreen onReconnectVtop={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: /Inspect 2026-11-24/ }));
    const details = screen.getByRole('region', { name: 'Selected date' });
    expect(within(details).getByText('Regular Classes Begin')).toBeDefined();
    expect(within(details).queryByText('Flexible Course Review')).toBeNull();
    expect(within(details).getByText(/General Semester/)).toBeDefined();

    fireEvent.change(select, { target: { value: 'ALL02' } });
    expect(selectAcademicCalendarGroup).toHaveBeenCalledWith('ALL02');

    state.mockApp.academicCalendarGroupId = 'ALL02';
    view.rerender(<CalendarScreen onReconnectVtop={vi.fn()} />);
    expect(within(details).getByText('Flexible Course Review')).toBeDefined();
    expect(within(details).queryByText('Regular Classes Begin')).toBeNull();
    expect(within(details).getByText(/General Flexible/)).toBeDefined();
  });

  it('orders Agenda upcoming dates before Earlier past dates and avoids academic detail/category duplication', () => {
    state.mockApp.events = [
      exam('past-old', '2026-08-11'),
      exam('past-recent', '2026-10-15'),
      exam('future-one', '2026-12-18'),
    ];
    state.mockApp.academicCalendar = [
      {
        id: 'acal-pongal',
        date: '2026-12-19',
        title: 'Pongal (Holiday)',
        detail: '(Holiday)',
        type: 'holiday',
        category: 'Holiday',
      },
      {
        id: 'acal-order',
        date: '2026-12-20',
        title: 'Instructional Day',
        detail: '(Mon Day Order)',
        type: 'instructional',
        category: 'General',
      },
    ];
    render(<CalendarScreen onReconnectVtop={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Agenda', exact: true }));

    const agenda = document.querySelector('.calendar-agenda') as HTMLElement;
    const allDates = [...agenda.querySelectorAll('time[datetime]')].map(el => el.getAttribute('datetime'));
    expect(allDates).toEqual(['2026-12-18', '2026-12-19', '2026-12-20', '2026-10-15', '2026-08-11']);

    const earlier = within(agenda).getByRole('region', { name: 'Earlier' });
    expect(within(earlier).getByText('15 October 2026')).toBeDefined();
    expect(within(earlier).getByText('11 August 2026')).toBeDefined();

    const pongalRow = agenda.querySelector('[data-event-id="acal-pongal"]') as HTMLElement;
    expect(pongalRow.querySelector('.catlas-acal-event-detail')).toBeNull();
    expect(pongalRow.querySelector('.catlas-event-title-row')?.textContent).toBe('Pongal (Holiday) Holiday');
    expect(pongalRow.querySelector('.calendar-event-meta')?.textContent).toBe('VTOP Academic Calendar · Holiday');

    const orderRow = agenda.querySelector('[data-event-id="acal-order"]') as HTMLElement;
    expect(orderRow.querySelector('.catlas-event-title-row')?.textContent).toBe('Instructional Day (Mon Day Order) Instructional Day');
  });

  it('renders uppercase exam kind pills, nowrap class IDs, sans-serif Updates filters, and accessible checkbox/select controls', () => {
    state.mockApp.notifications = [];
    state.mockApp.changes = [];
    state.mockApp.dailySync = { available: true, enabled: false };
    state.mockApp.sourceReports.vtop = {
      status: 'connected',
      isConfigured: true,
      semesters: [{ id: 'CH20262701', label: 'Fall Semester 2026-27' }],
      semesterId: 'CH20262701',
    };
    render(
      <>
        <ExamTicketCard event={{ ...exam('fat-1', '2026-12-12'), kind: 'fat', classId: 'CH2026270103038' }} />
        <UpdatesScreen />
        <SourcesScreen onOpenVtop={vi.fn()} />
        <SettingsScreen />
      </>
    );
    expect(screen.getByText('FAT')).toBeDefined();
    expect(document.querySelector('.catlas-class-id')?.textContent).toBe('CH2026270103038');
    const subtitle = screen.getByText('Academic changes and calendar alerts');
    expect(subtitle.classList.contains('font-mono')).toBe(false);
    expect(screen.getByRole('button', { name: 'All types' }).classList.contains('font-mono')).toBe(false);
    expect(screen.getByRole('button', { name: 'All types' }).classList.contains('catlas-filter-pill')).toBe(true);
    expect(screen.getByLabelText('Sync automatically').closest('label')?.classList.contains('catlas-checkbox-label')).toBe(true);
    expect(screen.getByLabelText('Calendar alerts in Updates').closest('label')?.classList.contains('catlas-checkbox-label')).toBe(true);
    expect(screen.getByRole('combobox', { name: 'Academic semester' }).classList.contains('workspace-semester-select')).toBe(true);
  });
});
