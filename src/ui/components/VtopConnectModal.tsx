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

function chooseLoginVideo() {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined;
  return loginVideos[Math.floor(Math.random() * loginVideos.length)];
}

interface VtopConnectModalProps {
  isOpen: boolean;
  syncAll?: boolean;
  onClose: () => void;
  onChallenge: () => void;
}

export const VtopConnectModal: React.FC<VtopConnectModalProps> = ({
  isOpen,
  syncAll = false,
  onClose,
  onChallenge,
}) => {
  const { currentUser, fetchVtopCaptcha, loginVtop } = useApp();

  const captchaRequest = useRef(0);
  const loginInProgress = useRef(false);
  const [username, setUsername] = useState(currentUser?.studentId || '');
  const [isChoosingPassword, setIsChoosingPassword] = useState(false);
  const [passwordManagerMessage, setPasswordManagerMessage] = useState('');
  const signInForm = useRef<HTMLFormElement>(null);
  const [captchaStr, setCaptchaStr] = useState('');
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [captchaImage, setCaptchaImage] = useState<string | null>(null);
  const [isLoadingCaptcha, setIsLoadingCaptcha] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [isSyncing, setIsSyncing] = useState(false);
  const [syncVideo, setSyncVideo] = useState<string>();
  const [videoPlaying, setVideoPlaying] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const syncStatusRef = useRef<HTMLDivElement>(null);
  const captchaInputRef = useRef<HTMLInputElement>(null);
  const wasSyncing = useRef(false);

  useEffect(() => {
    if (!isOpen) {
      wasSyncing.current = false;
      return;
    }
    if (isSyncing && !wasSyncing.current) {
      syncStatusRef.current?.focus({ preventScroll: true });
    } else if (!isSyncing && wasSyncing.current) {
      captchaInputRef.current?.focus({ preventScroll: true });
    }
    wasSyncing.current = isSyncing;
  }, [isOpen, isSyncing]);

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
    if (res.interactiveChallenge) {
      onChallenge();
      return;
    }

    if (res.success && res.sessionId && res.captchaImage) {
      setSessionId(res.sessionId);
      setCaptchaImage(res.captchaImage);
    } else {
      setErrorMessage(res.error || 'Failed to connect to VTOP upstream. Please check your network or try again.');
    }
  };

  useEffect(() => {
    if (isOpen) {
      setIsSyncing(false);
      setSyncVideo(chooseLoginVideo());
      setVideoPlaying(false);
      setIsChoosingPassword(false);
      setPasswordManagerMessage('');
      setCaptchaStr('');
      setErrorMessage(null);
      setUsername(currentUser?.studentId || '');
      void loadCaptcha();
    } else {
      captchaRequest.current++;
      loginInProgress.current = false;
      setIsSyncing(false);
      setUsername(''); setCaptchaStr(''); setSessionId(null); setCaptchaImage(null);
    }
    return () => {
      captchaRequest.current++;
      loginInProgress.current = false;
    };
  }, [isOpen]);

  const useSavedPassword = async () => {
    const manager = browserPasswordManager();
    const form = signInForm.current;
    if (!manager || !form || isChoosingPassword) return;
    setIsChoosingPassword(true);
    setPasswordManagerMessage('');
    try {
      const options: CredentialRequestOptions & {password: boolean} = {password:true, mediation:'required'};
      const saved = await manager.credentials.get(options) as BrowserPasswordCredential | null;
      if (signInForm.current !== form) return;
      const usernameInput = form.elements.namedItem('username');
      const passwordInput = form.elements.namedItem('password');
      if (saved?.type === 'password' && usernameInput instanceof HTMLInputElement && passwordInput instanceof HTMLInputElement) {
        usernameInput.value = saved.id;
        passwordInput.value = saved.password;
        setUsername(saved.id);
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
    if (isChoosingPassword || loginInProgress.current) return;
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

    loginInProgress.current = true;
    setIsSyncing(true);
    const requestId = captchaRequest.current;
    setErrorMessage(null);
    setVideoPlaying(false);

    // The UI remains on the real authentication step until the server responds.
    setUsername(submittedUsername);
    let timeoutId: number | undefined;
    let timedOut = false;
    const res = await Promise.race([
      loginVtop({
        sessionId,
        username: submittedUsername,
        password: submittedPassword,
        captchaStr: captchaStr.trim(),
        ...(syncAll ? {syncAll:true} : {}),
      }),
      new Promise<{ success: false; message: string; error?: string }>((resolve) => {
        timeoutId = window.setTimeout(() => {
          timedOut = true;
          resolve({ success: false, message: 'VTOP sign-in timed out. Please check your connection and try again.' });
        }, 30_000);
      }),
    ]).finally(() => {
      window.clearTimeout(timeoutId);
      loginInProgress.current = false;
    });

    if (requestId !== captchaRequest.current) return;
    const passwordInput = signInForm.current?.elements.namedItem('password');
    if (passwordInput instanceof HTMLInputElement) passwordInput.value = '';
    setCaptchaStr('');
    setIsSyncing(false);
    if (timedOut) {
      setSyncVideo(chooseLoginVideo());
      setErrorMessage(res.message ?? 'VTOP sign-in timed out. Please check your connection and try again.');
      return;
    }
    if (res.error === 'VTOP_INTERACTIVE_CHALLENGE') {
      onChallenge();
      return;
    }
    if (res.success) {
      const manager = browserPasswordManager();
      if (manager) {
        try {
          const credential = new manager.PasswordCredential({id:submittedUsername, password:submittedPassword});
          void manager.credentials.store(credential).catch(() => {});
        } catch { /* Saving is optional and browser-controlled. */ }
      }
      onClose();
      return;
    }

    setSyncVideo(chooseLoginVideo());
    setErrorMessage(res.message || 'VTOP authentication failed.');
    await loadCaptcha(false);
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      closeDisabled={isSyncing}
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
        {isSyncing && (
          <div ref={syncStatusRef} tabIndex={-1} className="text-center py-8 space-y-4 outline-none" role="status">
            <div className="w-16 h-16 rounded-full bg-[var(--brand-soft)] border border-[var(--line)] flex items-center justify-center text-[var(--brand)] mx-auto">
              <Loader2 className="w-8 h-8 motion-safe:animate-spin" aria-hidden="true"/>
            </div>
            <p className="text-base sm:text-lg font-bold">Signing in to VTOP…</p>
          </div>
        )}
        <form
          ref={signInForm}
          autoComplete="on"
          onSubmit={handleSubmit}
          hidden={isSyncing}
          inert={isSyncing}
          aria-hidden={isSyncing}
          className="space-y-3.5"
        >
          <fieldset disabled={isSyncing} className="space-y-3.5 min-w-0">
              {syncAll && <p className="workspace-note">Sign in to sync VTOP, LMS and VITOL.</p>}
              <div>
                <label htmlFor="vtop-username" className="block text-xs font-bold uppercase tracking-wider text-[var(--text-muted)] mb-1">
                  VTOP Registration Number / Username
                </label>
                <input
                  id="vtop-username" name="username" autoComplete="username" autoCapitalize="characters" autoCorrect="off" spellCheck={false}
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
                  id="vtop-password" name="password" autoComplete="current-password"
                  placeholder="Enter your official VTOP password"
                  className="min-h-11 w-full px-3.5 py-2.5 rounded-lg bg-[var(--card-overlay)] border border-[var(--border)] text-[var(--text)] text-sm"
                  required
                />
              </div>

              {browserPasswordManager() && (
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
                        <Loader2 className="w-4 h-4 motion-safe:animate-spin text-sky-600" aria-hidden="true" />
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
                      ref={captchaInputRef}
                      type="text"
                      value={captchaStr}
                      onChange={(e) => setCaptchaStr(e.target.value.trim())}
                      aria-label="CAPTCHA characters" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false}
                      placeholder="Enter characters from image"
                      maxLength={8}
                      className="min-h-11 w-full px-3.5 py-2.5 rounded-lg bg-[var(--card-bg)] border border-[var(--border)] text-[var(--text)] font-mono text-sm tracking-wider"
                      required
                    />
                  </div>
                </div>
                <p className="text-xs text-[var(--text-muted)]">
                  Can’t use the CAPTCHA image? <a className="workspace-text-link" href={officialVtopUrl} target="_blank" rel="noopener noreferrer">Open official VTOP</a>.
                </p>
              </div>

              {errorMessage && (
                <p role="alert" className="text-sm font-medium text-[var(--bad)] bg-[var(--bad-soft)] border border-[var(--bad)]/40 rounded-lg px-3 py-2">
                  {errorMessage}
                </p>
              )}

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
          </fieldset>
        </form>
      </div>
    </Modal>
  );
};
