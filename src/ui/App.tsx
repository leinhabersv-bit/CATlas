import React,{useCallback,useEffect,useRef,useState} from 'react';
import {Bell,BookOpen,Building2,CalendarDays,CircleHelp,ClipboardList,Download,GraduationCap,LayoutDashboard,LogOut,Moon,Settings,Sun,Users,WifiOff,X} from 'lucide-react';
import {useApp} from './context/AppContext.js';
import {LandingScreen} from './screens/LandingScreen.js';
import {DashboardScreen,ExamsScreen} from './screens/DashboardScreen.js';
import {PortalWork} from './screens/PortalWork.js';
import {CalendarScreen} from './screens/CalendarScreen.js';
import {ExamDetailScreen} from './screens/ExamDetailScreen.js';
import {UpdatesScreen} from './screens/UpdatesScreen.js';
import {SourcesScreen} from './screens/SourcesScreen.js';
import {RoomsScreen} from './screens/RoomsScreen.js';
import {RoomDetailScreen} from './screens/RoomDetailScreen.js';
import {NewDeadlineScreen} from './screens/NewDeadlineScreen.js';
import {InviteModal} from './screens/InviteModal.js';
import {SettingsScreen} from './screens/SettingsScreen.js';
import {HelpScreen} from './screens/HelpScreen.js';
import {AppTutorial,TUTORIAL_KEY,tutorialSteps} from './components/AppTutorial.js';
import {IntroOverlay,INTRO_SEEN_KEY,SESSION_INTRO_KEY} from './components/IntroOverlay.js';
import {VtopConnectModal} from './components/VtopConnectModal.js';
import {Button} from './components/Button.js';
import {InstallAppInstructions,useAppInstall} from './components/InstallApp.js';
import {SyncButton} from './components/SyncButton.js';
import {officialVtopUrl} from './vtop.js';
import type {ScreenId} from './types.js';

const academic=[
  {id:'dashboard',label:'Dashboard',icon:LayoutDashboard},
  {id:'exams',label:'Exams',icon:ClipboardList},
  {id:'calendar',label:'Calendar',icon:CalendarDays},
  {id:'assignments',label:'Assignments',icon:BookOpen},
  {id:'quizzes',label:'Quizzes',icon:GraduationCap},
] as const;
const tools=[
  {id:'updates',label:'Updates',icon:Bell},
  {id:'rooms',label:'Classrooms',icon:Users},
  {id:'sources',label:'Sources',icon:Building2},
  {id:'settings',label:'Settings',icon:Settings},
] as const;
const offlinePages: ScreenId[] = ['dashboard','exams','exam-detail','calendar','assignments','quizzes'];

class WorkspaceErrorBoundary extends React.Component<
  { resetKey: string; onReset: () => void; className: string; children: React.ReactNode },
  { hasError: boolean }
> {
  constructor(props: { resetKey: string; onReset: () => void; className: string; children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  componentDidUpdate(prevProps: { resetKey: string }) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false });
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <main className={this.props.className} id="main-content" tabIndex={-1}>
          <section className="workspace-panel space-y-3">
            <h1>Something went wrong</h1>
            <p className="workspace-note">This screen could not be displayed because of unexpected data.</p>
            <div className="flex flex-wrap gap-2">
              <Button
                className="justify-self-start"
                onClick={() => {
                  this.setState({ hasError: false });
                  this.props.onReset();
                }}
              >
                Return to dashboard
              </Button>
            </div>
          </section>
        </main>
      );
    }
    return this.props.children;
  }
}

export function App() {
  const [showIntro,setShowIntro]=useState(()=>{
    const query=new URLSearchParams(window.location.search);
    if (['true','1'].includes(query.get('intro') || '')) return true;
    if (query.get('skipIntro')==='true') return false;
    try {return localStorage.getItem(INTRO_SEEN_KEY)!=='1' && sessionStorage.getItem(SESSION_INTRO_KEY)!=='1';}
    catch {return false;}
  });
  const [loginTarget,setLoginTarget]=useState<'vtop'|'all'|null>(null);
  const [blockedLoginTarget,setBlockedLoginTarget]=useState<'vtop'|'all'|null>(null);
  const showLogin=loginTarget!==null;
  const openSyncLogin=(syncAll=false)=>{
    setBlockedLoginTarget(null);
    setLoginTarget(syncAll?'all':'vtop');
  };
  const openLogin=()=>openSyncLogin();
  const connectAccount=()=>openSyncLogin(true);
  const closeIntro=useCallback(()=>setShowIntro(false),[]);
  const [tutorialStep,setTutorialStep]=useState<number|null>(null);
  const checkedTutorial=useRef(false);
  const toast=useRef<HTMLDivElement>(null);
  const {activeScreen,navigateTo,selectedEventId,selectedRoomId,isAuthenticated,isOffline,isLoading,currentUser,sourceReports,logout,theme,toggleTheme,notifications,feedbackMessage,clearFeedback,refreshData}=useApp();
  useEffect(()=>{
    if (feedbackMessage?.type !== 'success') return;
    let timer: number | undefined;
    const schedule=()=>{
      window.clearTimeout(timer);
      timer=window.setTimeout(()=>{
        if (!toast.current?.matches(':focus-within, :hover')) clearFeedback();
      },6500);
    };
    const pause=()=>window.clearTimeout(timer);
    const resume=(event:Event)=>{
      const el=toast.current;
      if (!el) return;
      if (event instanceof FocusEvent && event.relatedTarget instanceof Node && el.contains(event.relatedTarget)) return;
      if (!el.matches(':hover') && !(event.type==='mouseleave' && el.matches(':focus-within'))) {
        schedule();
      }
    };
    schedule();
    const el=toast.current;
    el?.addEventListener('mouseenter',pause);
    el?.addEventListener('focusin',pause);
    el?.addEventListener('mouseleave',resume);
    el?.addEventListener('focusout',resume);
    return ()=>{
      window.clearTimeout(timer);
      el?.removeEventListener('mouseenter',pause);
      el?.removeEventListener('focusin',pause);
      el?.removeEventListener('mouseleave',resume);
      el?.removeEventListener('focusout',resume);
    };
  },[feedbackMessage,clearFeedback]);
  const appInstall=useAppInstall();
  const installButton=appInstall.installed ? null : (
    <Button type="button" variant="outline" onClick={() => void appInstall.install()} leftIcon={<Download size={16} aria-hidden="true"/>}>
      Install app
    </Button>
  );
  const page=activeScreen==='landing'?'dashboard':activeScreen;
  const isHelp=page==='help' || page==='onboarding';
  const vtop=sourceReports.vtop;
  const vtopNeedsSignIn=vtop?.status==='auth_required' || vtop?.status==='unconfigured' ||
    (vtop?.isConfigured ?? currentUser?.vtopConnected)===false;
  const isLanding=!isHelp && page!=='not-found' && page!=='calendar' && !isAuthenticated;
  const showWorkspace=isAuthenticated && !isLanding;
  const active:ScreenId=page==='exam-detail'?'exams':
    page==='room-detail' || page==='new-deadline' || page==='invite'?'rooms':page;
  const unread=notifications.filter(item=>!item.isRead).length;
  const closeTutorial=useCallback(()=>{
    try { localStorage.setItem(TUTORIAL_KEY,'1'); } catch {}
    setTutorialStep(null);
  },[]);
  const openHelp=()=>{
    if(tutorialStep!==null) closeTutorial();
    navigateTo('help');
  };
  const startTutorial=()=>{
    checkedTutorial.current=true;
    navigateTo('dashboard');
    setTutorialStep(0);
  };

  useEffect(()=>{
    if (checkedTutorial.current || !showWorkspace || isOffline || showIntro || showLogin || page !== 'dashboard') return;
    checkedTutorial.current=true;
    try { if (localStorage.getItem(TUTORIAL_KEY) === '1') return; } catch {}
    setTutorialStep(0);
  },[showWorkspace,isOffline,page,showIntro,showLogin]);

  const activeTutorial=showWorkspace && tutorialStep!==null ? tutorialSteps[tutorialStep] : undefined;

  const renderScreen=()=>{
    if (page==='not-found') return <section className="workspace-panel">
      <h1>Page not found</h1>
      <a className="workspace-text-link justify-self-start" href="/">Go to home</a>
    </section>;
    if (isHelp) return <HelpScreen onStartTutorial={isAuthenticated && !vtopNeedsSignIn ? startTutorial : undefined}/>;
    if (isOffline && (!isAuthenticated || !offlinePages.includes(page))) return <section className="workspace-panel">
      <h1>{isAuthenticated ? 'This page needs a connection' : 'No saved schedule on this device'}</h1>
      <p className="workspace-note">{isAuthenticated
        ? 'Your saved schedule is still available in Calendar.'
        : 'Connect to the internet, sign in, and sync to view your schedule offline.'}</p>
      <Button className="justify-self-start" onClick={()=>isAuthenticated ? navigateTo('calendar') : void refreshData()}>
        {isAuthenticated ? 'Open saved calendar' : 'Check connection'}
      </Button>
    </section>;
    if (page==='calendar' && !isAuthenticated) return <section className="workspace-panel">
      {isLoading && !showLogin ? <p role="status">Checking your sign-in…</p> : <>
        <h1>Sign in to view your calendar</h1>
        <Button className="justify-self-start" onClick={connectAccount}>Connect Student Account</Button>
      </>}
    </section>;
    if (isLanding) return <LandingScreen onOpenLogin={connectAccount} installButton={installButton}
      onOpenSavedCalendar={isAuthenticated ? ()=>navigateTo('calendar') : undefined}/>;
    switch (page) {
      case 'exams': return <ExamsScreen onOpenVtop={openLogin}/>;
      case 'calendar': return <CalendarScreen onReconnectVtop={openLogin}/>;
      case 'exam-detail': return <ExamDetailScreen/>;
      case 'assignments': return <PortalWork source="lms"/>;
      case 'quizzes': return <PortalWork source="vitol"/>;
      case 'updates': return <UpdatesScreen/>;
      case 'sources': return <SourcesScreen onOpenVtop={openSyncLogin}/>;
      case 'rooms': return <RoomsScreen/>;
      case 'room-detail': return <RoomDetailScreen/>;
      case 'new-deadline': return <NewDeadlineScreen/>;
      case 'invite': return <InviteModal/>;
      case 'settings': return <SettingsScreen/>;
      default: return <DashboardScreen onOpenVtop={openLogin}/>;
    }
  };

  const navLink=({id,label,icon:Icon}:(typeof academic | typeof tools)[number])=><a
    href={'/'+id} key={id} className="workspace-nav-item" aria-current={active===id?'page':undefined}
    data-tour-target={id} onClick={event=>{
      if (event.button!==0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      if (page!==id || window.location.hash) navigateTo(id);
    }}>
    <Icon size={18} aria-hidden="true"/><span>{label}</span>
    {id==='updates' && unread>0 && <span className="workspace-unread" aria-label={`${unread} unread`}>{unread}</span>}
  </a>;

  const isAlertToast=feedbackMessage?.type==='error' || feedbackMessage?.type==='warning';
  const errorResetKey=`${page}:${selectedEventId ?? ''}:${selectedRoomId ?? ''}`;

  return <div className="workspace" data-tutorial={activeTutorial?.id}>
    <a href="#main-content" className="workspace-skip-link">Skip to content</a>
    {showIntro && page!=='not-found' && <IntroOverlay onComplete={closeIntro}/>}
    <InstallAppInstructions open={appInstall.showInstructions} onClose={appInstall.closeInstructions}/>
    <VtopConnectModal isOpen={showLogin} syncAll={loginTarget==='all'} onClose={()=>setLoginTarget(null)}
      onChallenge={()=>{
        setBlockedLoginTarget(loginTarget);
        setLoginTarget(null);
      }}/>
    <div ref={toast} className={feedbackMessage ? 'workspace-toast' : 'sr-only'} data-tone={feedbackMessage?.type}>
      <span role="status" aria-live="polite" aria-atomic="true">
        {feedbackMessage && !isAlertToast ? feedbackMessage.text : ''}
      </span>
      <span role="alert" aria-live="assertive" aria-atomic="true">
        {feedbackMessage && isAlertToast ? feedbackMessage.text : ''}
      </span>
      {feedbackMessage && (
        <button type="button" className="workspace-icon-button" onClick={clearFeedback} aria-label="Dismiss feedback">
          <X size={17} aria-hidden="true"/>
        </button>
      )}
    </div>
    <header className="workspace-header">
      <div className="workspace-header-inner">
        <button type="button" onClick={()=>navigateTo(isAuthenticated?'dashboard':'landing')} className="workspace-brand" aria-label="CATalystCC">
          <img src="/icons/catalystcc-192.png" width="36" height="36" alt=""/>
          <span>CATalyst<span className="workspace-brand-campus">CC</span></span>
        </button>
        <div className="workspace-header-actions">
          {showWorkspace && <SyncButton onReconnectVtop={openSyncLogin}/>}
          <button type="button" className="workspace-help-button" aria-label="Help" aria-current={page==='help' || page==='onboarding'?'page':undefined}
            onClick={openHelp}>
            <CircleHelp size={18} aria-hidden="true"/><span>Help</span>
          </button>
          <button type="button" className="workspace-icon-button" onClick={toggleTheme} aria-label="Toggle application theme">
            {theme==='dark'?<Sun size={18} aria-hidden="true"/>:<Moon size={18} aria-hidden="true"/>}
          </button>
          {isAuthenticated && !isOffline && <button type="button" className="workspace-icon-button" onClick={()=>{
            if (activeTutorial) closeTutorial();
            setBlockedLoginTarget(null);
            void logout();
          }} aria-label="Log out of application"><LogOut size={18} aria-hidden="true"/></button>}
        </div>
      </div>
    </header>
    <div className={showWorkspace?'workspace-layout':'workspace-guest'}>
      {showWorkspace && <aside className="workspace-sidebar">
        <nav aria-label="Main navigation">
          <p className="workspace-kicker">Academics</p>
          {academic.map(navLink)}
          <p className="workspace-kicker">Workspace</p>
          {tools.map(navLink)}
        </nav>
      </aside>}
      <WorkspaceErrorBoundary
        resetKey={errorResetKey}
        className={showWorkspace?'workspace-content':'workspace-landing'}
        onReset={()=>navigateTo(isAuthenticated?'dashboard':'landing')}
      >
        <main className={showWorkspace?'workspace-content':'workspace-landing'} id="main-content" tabIndex={-1}>
          {blockedLoginTarget && !isOffline && <aside className="workspace-note mb-4" aria-label="VTOP sign-in">
            <p role="status">VTOP asked for an extra security check. Your sign-in and sync are paused.</p>
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
              <Button type="button" size="sm" variant="outline" onClick={()=>openSyncLogin(blockedLoginTarget==='all')}>Try again</Button>
              <a className="workspace-text-link" href={officialVtopUrl} target="_blank" rel="noopener noreferrer">Open official VTOP</a>
            </div>
          </aside>}
          {isAuthenticated && isOffline && <div className="workspace-offline">
            <WifiOff size={20} aria-hidden="true"/>
            <p role="status"><strong>Viewing saved data</strong><span>Connect to the internet, then use Sync to get the latest from VIT.</span></p>
            <button type="button" className="workspace-text-link" onClick={()=>void refreshData()}>Check connection</button>
          </div>}
          {renderScreen()}
          <footer className="workspace-footer">
            <span>Created by <strong>RITHIK SV</strong></span>
            {!isLanding && installButton}
          </footer>
        </main>
      </WorkspaceErrorBoundary>
    </div>
    {activeTutorial && tutorialStep!==null &&
      <AppTutorial step={tutorialStep} onStep={setTutorialStep} onClose={closeTutorial} onHelp={openHelp}/>}
    {showWorkspace && <nav className="workspace-mobile workspace-mobile-bar" aria-label="Mobile navigation">
      <div className="workspace-mobile-academic" role="group" aria-label="Academics">{academic.map(navLink)}</div>
      <div className="workspace-mobile-tools" role="group" aria-label="Workspace">{tools.map(navLink)}</div>
    </nav>}
  </div>;
}
