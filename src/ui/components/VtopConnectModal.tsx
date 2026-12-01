import React, { useState, useEffect, useRef } from 'react';
import { useApp } from '../context/AppContext.js';
import { Modal } from './Modal.js';
import { Button } from './Button.js';
import { PasswordInput } from './PasswordInput.js';
import { officialVtopUrl } from '../vtop.js';
import { 
  RotateCcw, 
  Lock, 
  Loader2 
} from 'lucide-react';

const loginVideos = [
  new URL('../assets/login-sync-1.mp4', import.meta.url).href,
  new URL('../assets/login-sync-2.mp4', import.meta.url).href,
  new URL('../assets/login-sync-3.mp4', import.meta.url).href,
  new URL('../assets/login-sync-4.mp4', import.meta.url).href,
];
const passwordAutofillKey = 'catalyst-vtop-autofill';

interface BrowserPasswordCredential extends Credential {
  readonly password: string;
}

function browserPasswordManager() {
  const PasswordCredential = (window as Window & {
    PasswordCredential?: new (data: {id: string; password: string}) => BrowserPasswordCredential;
  }).PasswordCredential;
  if (PasswordCredential && navigator.credentials) {
    return {PasswordCredential, credentials: navigator.credentials};
  }
}

function passwordAutofillEnabled() {
  try { return window.localStorage.getItem(passwordAutofillKey) === 'enabled'; }
  catch { return false; }
}

function chooseLoginVideo() {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined;
  return loginVideos[Math.floor(Math.random() * loginVideos.length)];
}

interface VtopConnectModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const VtopConnectModal: React.FC<VtopConnectModalProps> = ({
  isOpen,
  onClose,
}) => {
  const { activeScreen, currentUser, fetchVtopCaptcha, loginVtop } = useApp();

  const captchaRequest = useRef(0);
  const [username, setUsername] = useState(currentUser?.studentId || '');
  const [passwordAutofill, setPasswordAutofill] = useState(passwordAutofillEnabled);
  const [isChoosingPassword, setIsChoosingPassword] = useState(false);
  const [passwordManagerMessage, setPasswordManagerMessage] = useState('');
  const signInForm = useRef<HTMLFormElement>(null);
  const [captchaStr, setCaptchaStr] = useState('');
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [captchaImage, setCaptchaImage] = useState<string | null>(null);
  const [isLoadingCaptcha, setIsLoadingCaptcha] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [interactiveChallenge, setInteractiveChallenge] = useState(false);
  const challengeNotice = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (isOpen && interactiveChallenge) challengeNotice.current?.focus();
  }, [isOpen, interactiveChallenge]);

  const [isSyncing, setIsSyncing] = useState(false);
  const [syncVideo, setSyncVideo] = useState<string>();
  const [videoPlaying, setVideoPlaying] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const video = videoRef.current;
    if (!isOpen || !video) return;
    if (isSyncing) {
      void video.play().catch(() => {}); // The sign-in state remains visible if playback is blocked.
    } else {
      video.pause();
      video.currentTime = 0;
    }
  }, [isOpen, isSyncing, syncVideo]);

  // Load CAPTCHA automatically when modal opens
  const loadCaptcha = async (clearError = true) => {
    const requestId = ++captchaRequest.current;
    setSessionId(null); setCaptchaImage(null);
    setIsLoadingCaptcha(true);
    if (clearError) setErrorMessage(null);
    setCaptchaStr('');

    const res = await fetchVtopCaptcha();
    if (requestId !== captchaRequest.current) return;
    setIsLoadingCaptcha(false);
    setInteractiveChallenge(!!res.interactiveChallenge);

    if (res.success && res.sessionId && res.captchaImage) {
      setSessionId(res.sessionId);
      setCaptchaImage(res.captchaImage);
    } else {
      if (res.interactiveChallenge) {
        setIsChoosingPassword(false);
        setPasswordManagerMessage('');
      }
      setErrorMessage(res.error || 'Failed to connect to VTOP upstream. Please check your network or try again.');
    }
  };

  useEffect(() => {
    if (isOpen) {
      setIsSyncing(false);
      setSyncVideo(chooseLoginVideo());
      setVideoPlaying(false);
      setInteractiveChallenge(false);
      setPasswordAutofill(passwordAutofillEnabled());
      setIsChoosingPassword(false);
      setPasswordManagerMessage('');
      setCaptchaStr('');
      setErrorMessage(null);
      setUsername(currentUser?.studentId || '');
      void loadCaptcha();
    } else {
      captchaRequest.current++;
      setUsername(''); setCaptchaStr(''); setSessionId(null); setCaptchaImage(null);
    }
    return () => { captchaRequest.current++; };
  }, [isOpen]);

  const useSavedPassword = async () => {
    const manager = browserPasswordManager();
    const form = signInForm.current;
    if (!manager || !form || !passwordAutofill || isChoosingPassword) return;
    setIsChoosingPassword(true);
    setPasswordManagerMessage('');
    try {
      const options: CredentialRequestOptions & {password: boolean} = {password:true, mediation:'required'};
      const saved = await manager.credentials.get(options) as BrowserPasswordCredential | null;
      if (signInForm.current !== form || form.autocomplete !== 'on') return;
      const usernameInput = form.elements.namedItem('username');
      const passwordInput = form.elements.namedItem('password');
      if (saved?.type === 'password' && usernameInput instanceof HTMLInputElement && passwordInput instanceof HTMLInputElement) {
        usernameInput.value = saved.id;
        passwordInput.value = saved.password;
        setPasswordManagerMessage('Saved sign-in filled. Complete the VTOP check to continue.');
      } else {
        setPasswordManagerMessage('Enter your VTOP sign-in details or choose a saved password.');
      }
    } catch {
      if (signInForm.current === form) setPasswordManagerMessage('You can still enter your VTOP sign-in details.');
    } finally {
      if (signInForm.current === form) setIsChoosingPassword(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isChoosingPassword) return;
    const fields = new FormData(e.currentTarget);
    const submittedUsername = String(fields.get('username') ?? '').trim();
    const submittedPassword = String(fields.get('password') ?? '');
    if (!sessionId) {
      setErrorMessage('No active VTOP session. Please click Refresh CAPTCHA.');
      return;
    }
    if (!submittedUsername) {
      setErrorMessage('Please enter your VTOP Registration Number.');
      return;
    }
    if (!submittedPassword) {
      setErrorMessage('Please enter your VTOP Password.');
      return;
    }
    if (!captchaStr.trim()) {
      setErrorMessage('Please enter the characters shown in the CAPTCHA image.');
      return;
    }

    setIsSyncing(true);
    const requestId = captchaRequest.current;
    setErrorMessage(null);
    setVideoPlaying(false);

    // The UI remains on the real authentication step until the server responds.
    setUsername(submittedUsername);
    const res = await loginVtop({
      sessionId,
      username: submittedUsername,
      password: submittedPassword,
      captchaStr: captchaStr.trim(),
    });


    if (requestId !== captchaRequest.current) return;
    setCaptchaStr('');
    setIsSyncing(false);
    if (res.success && passwordAutofill) {
      const manager = browserPasswordManager();
      if (manager) {
        try {
          const credential = new manager.PasswordCredential({id:submittedUsername, password:submittedPassword});
          void manager.credentials.store(credential).catch(() => {});
        } catch { /* Saving is optional and browser-controlled. */ }
      }
    }
    if (res.success && (res.syncSuccess !== false || activeScreen === 'calendar')) {
      onClose();
      return;
    }

    setSyncVideo(chooseLoginVideo());
    if (res.success) {
      setErrorMessage(res.message || 'VTOP signed you in. Open Sources to retry the exam sync.');
    } else {
      setErrorMessage(res.message || 'VTOP authentication failed.');
      await loadCaptcha(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Connect Official VTOP Portal"
      maxWidth="md"
      className="workspace-sign-in"
      backdrop={syncVideo ? (
        <div className="login-sync-backdrop" data-playing={isSyncing && videoPlaying} aria-hidden="true">
          <video ref={videoRef} src={syncVideo} preload="auto" muted loop playsInline onPlaying={() => setVideoPlaying(true)}/>
        </div>
      ) : undefined}
    >
      <div className="space-y-4 text-[var(--text)]">
        {isSyncing ? (
          <div className="text-center py-8 space-y-4" role="status">
            <div className="w-16 h-16 rounded-full bg-[var(--brand-soft)] border border-[var(--line)] flex items-center justify-center text-[var(--brand)] mx-auto">
              <Loader2 className="w-8 h-8 motion-safe:animate-spin" aria-hidden="true"/>
            </div>
            <p className="text-base sm:text-lg font-bold">Signing in to VTOP…</p>
          </div>
        ) : interactiveChallenge ? (
          <div className="space-y-4">
            <p ref={challengeNotice} tabIndex={-1} role="alert" className="text-sm text-[var(--text)]">
              This CATalystCC sign-in attempt ended because VTOP requires a security check on its official site.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <a className="workspace-text-link" href={officialVtopUrl} target="_blank" rel="noopener noreferrer">
                Open official VTOP
              </a>
              <Button type="button" variant="outline" size="sm" isLoading={isLoadingCaptcha}
                onClick={()=>void loadCaptcha()}>Try again</Button>
            </div>
          </div>
        ) : (
          <>
            <form ref={signInForm} autoComplete={passwordAutofill ? 'on' : 'off'} onSubmit={handleSubmit} className="space-y-3.5">
              <div>
                <label htmlFor="vtop-username" className="block text-xs font-bold uppercase tracking-wider text-[var(--text-muted)] mb-1">
                  VTOP Registration Number / Username
                </label>
                <input
                  id="vtop-username" name="username" autoComplete={passwordAutofill ? 'username' : 'off'} autoCapitalize="characters" autoCorrect="off" spellCheck={false}
                  type="text"
                  defaultValue={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="e.g. 21BCE1000"
                  className="min-h-11 w-full px-3.5 py-2.5 rounded-lg bg-[var(--card-overlay)] border border-[var(--border)] text-[var(--text)] font-mono text-sm"
                  required
                />
              </div>

              <div>
                <label htmlFor="vtop-password" className="block text-xs font-bold uppercase tracking-wider text-[var(--text-muted)] mb-1">
                  VTOP Password
                </label>
                <PasswordInput
                  id="vtop-password" name="password" autoComplete={passwordAutofill ? 'current-password' : 'off'}
                  placeholder="Enter your official VTOP password"
                  className="min-h-11 w-full px-3.5 py-2.5 rounded-lg bg-[var(--card-overlay)] border border-[var(--border)] text-[var(--text)] text-sm"
                  required
                />
              </div>

              <label className="flex min-h-11 items-start gap-2.5 py-2 text-sm">
                <input type="checkbox" className="mt-1 shrink-0" checked={passwordAutofill} onChange={event=>{
                  const enabled = event.target.checked;
                  setPasswordAutofill(enabled);
                  setPasswordManagerMessage('');
                  try {
                    if (enabled) window.localStorage.setItem(passwordAutofillKey, 'enabled');
                    else window.localStorage.removeItem(passwordAutofillKey);
                  } catch { /* The setting still applies to this form. */ }
                }}/>
                <span>
                  Allow password-manager autofill
                  <span className="block text-xs text-[var(--text-muted)]">Let your browser offer to save and fill your VTOP sign-in. Manage saved passwords in your browser settings.</span>
                </span>
              </label>
              {passwordAutofill && browserPasswordManager() && (
                <Button type="button" size="sm" variant="outline" isLoading={isChoosingPassword} onClick={()=>void useSavedPassword()}>
                  Use saved password
                </Button>
              )}
              {passwordManagerMessage && <p role="status" className="text-xs text-[var(--text-muted)]">{passwordManagerMessage}</p>}

              {/* Live Upstream CAPTCHA Box */}
              <div className="p-3.5 rounded-lg bg-[var(--card-overlay)] border border-[var(--border)] space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-[var(--text-muted)] flex items-center gap-1.5">
                    <Lock size={15} className="text-[var(--brand)]" aria-hidden="true"/>
                    VTOP CAPTCHA
                  </span>
                  <button
                    type="button"
                    onClick={() => void loadCaptcha()}
                    disabled={isLoadingCaptcha}
                    className="workspace-text-link vtop-captcha-refresh disabled:opacity-50"
                  >
                    <RotateCcw size={15} className={isLoadingCaptcha ? 'motion-safe:animate-spin' : undefined} aria-hidden="true"/>
                    Refresh CAPTCHA
                  </button>
                </div>

                <div className="flex flex-col sm:flex-row items-center gap-3">
                  <div className="w-full sm:w-48 h-12 rounded bg-white/95 flex items-center justify-center border border-zinc-700 overflow-hidden relative shadow-inner">
                    {isLoadingCaptcha ? (
                      <div className="flex items-center gap-2 text-xs font-mono text-zinc-700">
                        <Loader2 className="w-4 h-4 animate-spin text-sky-600" />
                        <span>Loading...</span>
                      </div>
                    ) : captchaImage ? (
                      <img
                        src={captchaImage}
                        alt="VTOP CAPTCHA"
                        className="h-full w-auto object-contain select-none"
                      />
                    ) : (
                      <span className="text-xs font-mono text-zinc-500">No Captcha Loaded</span>
                    )}
                  </div>

                  <div className="w-full flex-1">
                    <input
                      type="text"
                      value={captchaStr}
                      onChange={(e) => setCaptchaStr(e.target.value.trim())}
                      aria-label="CAPTCHA characters" autoComplete="off" autoCorrect="off" spellCheck={false}
                      placeholder="Enter characters from image"
                      maxLength={8}
                      className="min-h-11 w-full px-3.5 py-2.5 rounded-lg bg-[var(--card-bg)] border border-[var(--border)] text-[var(--text)] font-mono text-sm tracking-wider uppercase"
                      required
                    />
                  </div>
                </div>
                <p className="text-xs text-[var(--text-muted)]">
                  Can’t use the CAPTCHA image? <a className="workspace-text-link" href={officialVtopUrl} target="_blank" rel="noopener noreferrer">Open official VTOP</a>.
                </p>
              </div>

              {errorMessage && <p role="alert" className="text-sm text-[var(--text)]">{errorMessage}</p>}

              {/* Action Buttons */}
              <div className="vtop-form-actions pt-2 flex flex-wrap items-center gap-2 border-t border-[var(--border)]">
                <Button type="button" variant="outline" onClick={onClose}>
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  isLoading={isSyncing}
                  disabled={isLoadingCaptcha || !captchaImage || captchaStr.length < 3 || isSyncing || isChoosingPassword}
                >
                  Authenticate & Connect VTOP
                </Button>
              </div>
            </form>

          </>
        )}
      </div>
    </Modal>
  );
};
