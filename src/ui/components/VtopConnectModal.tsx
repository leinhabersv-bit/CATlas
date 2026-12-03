import React, { useState, useEffect, useRef } from 'react';
import { useApp } from '../context/AppContext.js';
import { Modal } from './Modal.js';
import { Button } from './Button.js';
import { PasswordInput } from './PasswordInput.js';
import { officialVtopUrl } from '../vtop.js';
import { Loader2, ShieldCheck, Sparkles } from 'lucide-react';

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

  const captchaRequest = useRef(0);
  const loginInProgress = useRef(false);
  const [username, setUsername] = useState(currentUser?.studentId || '');
  const [isChoosingPassword, setIsChoosingPassword] = useState(false);
  const [passwordManagerMessage, setPasswordManagerMessage] = useState('');
  const signInForm = useRef<HTMLFormElement>(null);
  const [captchaStr, setCaptchaStr] = useState('');
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [isPreparingSignIn, setIsPreparingSignIn] = useState(false);
  const [automationReady, setAutomationReady] = useState(false);
  const [automationMessage, setAutomationMessage] = useState('Preparing secure sign-in…');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);

  const prepareAutomatedSignIn = async (clearError = true) => {
    if (loginInProgress.current) return;
    const requestId = ++captchaRequest.current;
    setSessionId(null);
    setCaptchaStr('');
    setAutomationReady(false);
    setIsPreparingSignIn(true);
    setAutomationMessage('Preparing secure sign-in…');
    if (clearError) setErrorMessage(null);

    const res = await fetchVtopCaptcha();
    if (requestId !== captchaRequest.current) return;
    if (res.interactiveChallenge) {
      setIsPreparingSignIn(false);
      setAutomationMessage('VTOP requires an additional security check.');
      setErrorMessage(previous=>previous||'Complete the required security check on official VTOP. CATlas cannot continue this sign-in.');
      return;
    }

    if (res.success && res.sessionId && res.captchaImage) {
      try {
        const {solveCaptcha} = await import('../uniCaptcha/solveCaptcha.js');
        const answer = await solveCaptcha(res.captchaImage);
        if (requestId !== captchaRequest.current) return;
        if (/^[A-Z2-9]{6}$/.test(answer)) {
          setSessionId(res.sessionId);
          setCaptchaStr(answer);
          setAutomationReady(true);
          setAutomationMessage('Sign-in is ready. Continue with your VTOP credentials.');
        } else {
          setAutomationMessage('CATlas could not verify the VTOP CAPTCHA automatically. Try again.');
          setErrorMessage('Automatic VTOP verification did not complete. Try again in CATlas or use official VTOP if the portal is blocking automation.');
        }
      } catch {
        if (requestId !== captchaRequest.current) return;
        setAutomationMessage('CATlas could not solve the VTOP CAPTCHA automatically.');
        setErrorMessage('Automatic VTOP verification is currently unavailable in this browser. Try again or continue on official VTOP.');
      }
    } else {
      setErrorMessage(res.error || 'Failed to prepare VTOP sign-in. Please try again.');
      setAutomationMessage('Secure sign-in is not ready yet.');
    }
    if (requestId === captchaRequest.current) setIsPreparingSignIn(false);
  };

  useEffect(() => {
    if (isOpen) {
      setIsSyncing(false);
      setIsChoosingPassword(false);
      setPasswordManagerMessage('');
      setErrorMessage(null);
      setUsername(currentUser?.studentId || '');
      void prepareAutomatedSignIn();
    } else {
      captchaRequest.current++;
      setUsername('');
      setSessionId(null);
      setCaptchaStr('');
      setAutomationReady(false);
      setAutomationMessage('Preparing secure sign-in…');
    }
    return () => { captchaRequest.current++; };
  }, [isOpen, currentUser?.studentId]);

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
        setPasswordManagerMessage('Saved sign-in filled.');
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
    if (!submittedUsername) {
      setErrorMessage('Please enter your VTOP Registration Number.');
      return;
    }
    if (!submittedPassword) {
      setErrorMessage('Please enter your Password.');
      return;
    }
    if (!sessionId || !captchaStr.trim()) {
      setErrorMessage('CATlas is still preparing the secure VTOP sign-in. Please wait a moment or retry.');
      if (!isPreparingSignIn) await prepareAutomatedSignIn(false);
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
    // Preserve the specific login rejection. A fresh challenge is requested only
    // when the student chooses Retry, not immediately after invalid credentials.
    setAutomationReady(false);setSessionId(null);setCaptchaStr('');
    setAutomationMessage('Try sign-in setup again after checking your details.');
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      closeDisabled={isSyncing}
      title="Sign in to CATlas"
      maxWidth="md"
      className="workspace-sign-in"
    >
      <div className="space-y-4 text-[var(--text)]">
        {isSyncing ? (
          <div className="text-center py-8 space-y-4" role="status">
            <div className="w-16 h-16 rounded-full bg-[var(--brand-soft)] border border-[var(--line)] flex items-center justify-center text-[var(--brand)] mx-auto">
              <Loader2 className="w-8 h-8 motion-safe:animate-spin" aria-hidden="true"/>
            </div>
            <p className="text-base sm:text-lg font-bold">Signing in to VTOP…</p>
          </div>
        ) : null}
        <div hidden={isSyncing}>
          <form ref={signInForm} autoComplete="on" onSubmit={handleSubmit} className="space-y-3.5">
            {syncAll && <p className="workspace-note">Connect your academic portals using the account details published in VTOP.</p>}
            <div>
              <label htmlFor="vtop-username" className="block text-xs font-bold uppercase tracking-wider text-[var(--text-muted)] mb-1">
                Registration number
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
                Password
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

            <div className="p-4 rounded-lg bg-[var(--card-overlay)] border border-[var(--border)] space-y-3">
              <div className="flex items-start gap-3">
                <span className="workspace-icon is-vtop"><ShieldCheck size={18} aria-hidden="true"/></span>
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">VTOP sign-in</p>
                  <p className="text-sm text-[var(--text-muted)]">Sign in with your VTOP registration number and password. CATlas connects your published LMS and VITOL accounts when available.</p>
                </div>
              </div>
              <div className="catlas-automation-status" data-ready={automationReady || undefined}>
                <span className="catlas-automation-status-icon">{isPreparingSignIn ? <Loader2 size={16} className="motion-safe:animate-spin" aria-hidden="true"/> : <Sparkles size={16} aria-hidden="true"/>}</span>
                <span>{automationMessage}</span>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <Button type="button" size="sm" variant="outline" isLoading={isPreparingSignIn} disabled={isPreparingSignIn || isSyncing} onClick={()=>void prepareAutomatedSignIn()}>
                  Retry connection
                </Button>
                <a className="workspace-text-link" href={officialVtopUrl} target="_blank" rel="noopener noreferrer">Open official VTOP</a>
              </div>
            </div>

            {errorMessage && <p role="alert" className="text-sm text-[var(--text)]">{errorMessage}</p>}

            <div className="vtop-form-actions pt-2 flex flex-wrap items-center gap-2 border-t border-[var(--border)]">
              <Button type="button" variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" isLoading={isSyncing} disabled={!automationReady || isPreparingSignIn || isSyncing || isChoosingPassword}>
                Sign in
              </Button>
            </div>
          </form>
        </div>
      </div>
    </Modal>
  );
};
