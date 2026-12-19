import React, { useState, useEffect, useRef } from 'react';
import { useApp } from '../context/AppContext.js';
import { Modal } from './Modal.js';
import { Button } from './Button.js';
import { PasswordInput } from './PasswordInput.js';
import { officialVtopUrl } from '../vtop.js';
import { Loader2, ShieldCheck } from 'lucide-react';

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
  const isReconnect = Boolean(currentUser?.vtopConnected);

  const captchaRequest = useRef(0);
  const loginInProgress = useRef(false);
  const studentIdRef = useRef(currentUser?.studentId);
  studentIdRef.current = currentUser?.studentId;
  const [username, setUsername] = useState(currentUser?.studentId || '');
  const [isChoosingPassword, setIsChoosingPassword] = useState(false);
  const [passwordManagerMessage, setPasswordManagerMessage] = useState('');
  const signInForm = useRef<HTMLFormElement>(null);
  const captchaInputRef = useRef<HTMLInputElement>(null);
  const [captchaStr, setCaptchaStr] = useState('');
  const [autoCaptchaRetry, setAutoCaptchaRetry] = useState(false);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [isPreparingSignIn, setIsPreparingSignIn] = useState(false);
  const [captchaImage, setCaptchaImage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);

  const prepareSignIn = async (clearError = true) => {
    if (loginInProgress.current) return;
    const requestId = ++captchaRequest.current;
    setSessionId(null);
    setCaptchaStr('');
    setCaptchaImage(null);
    setIsPreparingSignIn(true);
    if (clearError) setErrorMessage(null);
    const res = await fetchVtopCaptcha();
    if (requestId !== captchaRequest.current) return;
    setIsPreparingSignIn(false);
    if (res.interactiveChallenge) {
      onChallenge();
      return;
    }
    if (res.success && res.sessionId && res.captchaImage) {
      setSessionId(res.sessionId);
      setCaptchaImage(res.captchaImage);
    } else {
      setErrorMessage(res.error || 'VTOP could not load a sign-in challenge. Try again.');
    }
  };

  const fillSavedCredential = (form: HTMLFormElement, saved: BrowserPasswordCredential | null) => {
    const usernameInput = form.elements.namedItem('username');
    const passwordInput = form.elements.namedItem('password');
    if (saved?.type === 'password' && usernameInput instanceof HTMLInputElement && passwordInput instanceof HTMLInputElement) {
      usernameInput.value = saved.id;
      passwordInput.value = saved.password;
      setUsername(saved.id);
      setPasswordManagerMessage('Saved sign-in filled. Complete the VTOP check to continue.');
      captchaInputRef.current?.focus();
      return true;
    }
    return false;
  };

  useEffect(() => {
    let cancelled = false;
    if (isOpen) {
      const initialUsername = studentIdRef.current || '';
      setIsSyncing(false);
      setAutoCaptchaRetry(false);
      setIsChoosingPassword(false);
      setPasswordManagerMessage('');
      setErrorMessage(null);
      const form = signInForm.current;
      const usernameInput = form?.elements.namedItem('username');
      if (usernameInput instanceof HTMLInputElement && !usernameInput.value) {
        usernameInput.value = initialUsername;
      }
      setUsername(usernameInput instanceof HTMLInputElement && usernameInput.value ? usernameInput.value : initialUsername);
      void prepareSignIn();

      const manager = browserPasswordManager();
      if (manager && form) {
        void (async () => {
          try {
            const options: CredentialRequestOptions & { password: boolean } = { password: true, mediation: 'silent' };
            const saved = await manager.credentials.get(options) as BrowserPasswordCredential | null;
            if (cancelled || signInForm.current !== form) return;
            fillSavedCredential(form, saved);
          } catch {
            // Ignore silently when mediation:'silent' is unsupported or no credential is stored.
          }
        })();
      }
    } else {
      captchaRequest.current++;
      setUsername('');
      setSessionId(null);
      setCaptchaStr('');
      setCaptchaImage(null);
    }
    return () => {
      cancelled = true;
      captchaRequest.current++;
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !captchaImage || !signInForm.current) return;
    const usernameInput = signInForm.current.elements.namedItem('username');
    const passwordInput = signInForm.current.elements.namedItem('password');
    if (
      usernameInput instanceof HTMLInputElement &&
      passwordInput instanceof HTMLInputElement &&
      usernameInput.value.trim() &&
      passwordInput.value
    ) {
      captchaInputRef.current?.focus();
    }
  }, [isOpen, captchaImage]);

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
      if (!fillSavedCredential(form, saved)) {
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
    if (!submittedUsername) {
      setErrorMessage('Please enter your VTOP username.');
      return;
    }
    if (!submittedPassword) {
      setErrorMessage('Please enter your Password.');
      return;
    }
    if (!sessionId || !captchaStr.trim()) {
      setErrorMessage('Enter the characters shown in the VTOP CAPTCHA.');
      return;
    }

    loginInProgress.current = true;
    setIsSyncing(true);
    const requestId = captchaRequest.current;
    setErrorMessage(null);
    setUsername(submittedUsername);
    const res = await loginVtop({
      sessionId,
      username: submittedUsername,
      password: submittedPassword,
      captchaStr: captchaStr.trim(),
      ...(autoCaptchaRetry ? {autoCaptchaRetry:true} : {}),
      ...(syncAll ? {syncAll:true} : {}),
    }).finally(() => { loginInProgress.current = false; });

    if (requestId !== captchaRequest.current) return;
    setIsSyncing(false);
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
        } catch {}
      }
      onClose();
      return;
    }

    setErrorMessage(res.message || 'VTOP authentication failed.');
    if (res.error === 'VTOP_RATE_LIMITED') { setSessionId(null); setCaptchaImage(null); setCaptchaStr(''); return; }
    await prepareSignIn(false);
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      closeDisabled={isSyncing}
      title={isReconnect ? 'Safety check — Enter CAPTCHA' : 'Sign in to CATlas'}
      maxWidth="md"
      className="workspace-sign-in"
    >
      <div className="space-y-3 text-[var(--text)]">
        {isSyncing ? (
          <div className="text-center py-8 space-y-4" role="status">
            <div className="w-16 h-16 rounded-full bg-[var(--brand-soft)] border border-[var(--line)] flex items-center justify-center text-[var(--brand)] mx-auto">
              <Loader2 className="w-8 h-8 motion-safe:animate-spin" aria-hidden="true"/>
            </div>
            <p className="text-base sm:text-lg font-bold">Signing in to VTOP…</p>
          </div>
        ) : null}
        <div hidden={isSyncing}>
          <form ref={signInForm} autoComplete="on" onSubmit={handleSubmit} className="space-y-3">
            <div>
              <label htmlFor="vtop-username" className="block text-xs font-bold uppercase tracking-wider text-[var(--text-muted)] mb-1">
                VTOP username
              </label>
              <input
                id="vtop-username" name="username" autoComplete="username" autoCapitalize="characters" autoCorrect="off" spellCheck={false}
                type="text"
                defaultValue={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="e.g. 21BCE1000"
                className="min-h-11 w-full px-3.5 py-2 rounded-lg bg-[var(--card-overlay)] border border-[var(--border)] text-[var(--text)] font-mono text-sm"
                required
              />
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label htmlFor="vtop-password" className="block text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">
                  Password
                </label>
                {browserPasswordManager() && (
                  <button
                    type="button"
                    disabled={isChoosingPassword}
                    onClick={()=>void useSavedPassword()}
                    className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold border border-[var(--border)] bg-[var(--card-overlay)] text-[var(--brand)] hover:bg-[var(--brand-soft)] transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {isChoosingPassword && <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true"/>}
                    <span>Use saved password</span>
                  </button>
                )}
              </div>
              <PasswordInput
                id="vtop-password" name="password" autoComplete="current-password"
                placeholder="Enter your official VTOP password"
                className="min-h-11 w-full px-3.5 py-2 rounded-lg bg-[var(--card-overlay)] border border-[var(--border)] text-[var(--text)] text-sm"
                required
              />
              {passwordManagerMessage && <p role="status" className="mt-1.5 text-xs text-[var(--text-muted)]">{passwordManagerMessage}</p>}
            </div>

            <div className="p-3.5 rounded-lg bg-[var(--card-overlay)] border border-[var(--border)] space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2.5 min-w-0">
                  <span className="workspace-icon is-vtop"><ShieldCheck size={18} aria-hidden="true"/></span>
                  <div className="min-w-0">
                    <p className="font-semibold text-sm">{isReconnect ? 'Quick safety check' : 'VTOP sign-in'}</p>
                    <p className="text-xs sm:text-sm text-[var(--text-muted)] leading-snug">{isReconnect
                      ? 'We do this for your safety — just enter the CAPTCHA to continue.'
                      : 'Sign in with your VTOP username and password. CATlas connects your published LMS and VITOL accounts when available.'}</p>
                  </div>
                </div>
                <a className="workspace-text-link text-xs shrink-0" href={officialVtopUrl} target="_blank" rel="noopener noreferrer">Open official VTOP</a>
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                {isPreparingSignIn && !captchaImage && (
                  <>
                    <span className="sr-only" role="status">Loading CAPTCHA…</span>
                    <div className="h-14 w-48 rounded-lg catlas-skeleton" aria-hidden="true" />
                  </>
                )}
                {captchaImage && <img src={captchaImage} alt="VTOP CAPTCHA" className="max-w-full rounded border border-[var(--border)] bg-white" />}
                <Button type="button" size="sm" variant="outline" className="shrink-0" isLoading={isPreparingSignIn} disabled={isPreparingSignIn || isSyncing} onClick={()=>void prepareSignIn()}>
                  Refresh CAPTCHA
                </Button>
              </div>
              {captchaImage && (
                <label className="planner-field">
                  CAPTCHA characters
                  <input ref={captchaInputRef} value={captchaStr} onChange={event => setCaptchaStr(event.target.value)}
                    autoComplete="off" autoCapitalize="characters" spellCheck={false} disabled={isSyncing} required />
                </label>
              )}
            </div>

            <label className="flex items-start gap-2 text-xs text-[var(--text-muted)]">
              <input type="checkbox" checked={autoCaptchaRetry} onChange={event=>setAutoCaptchaRetry(event.target.checked)} disabled={isSyncing} />
              Automatically retry once if VTOP rejects the CAPTCHA (optional).
            </label>
            {errorMessage && <p role="alert" className="text-sm text-[var(--bad)]">{errorMessage}</p>}

            <div className="vtop-form-actions pt-2 flex flex-wrap items-center gap-2 border-t border-[var(--border)]">
              <Button type="button" variant="outline" disabled={isSyncing} onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" isLoading={isSyncing} disabled={!sessionId || isPreparingSignIn || isSyncing || isChoosingPassword}>
                {isReconnect ? 'Verify CAPTCHA' : 'Sign in'}
              </Button>
            </div>
          </form>
        </div>
      </div>
    </Modal>
  );
};
