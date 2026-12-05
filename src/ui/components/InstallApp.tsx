import React, {useEffect, useRef, useState} from 'react';
import {Modal} from './Modal.js';

type BrowserInstallPrompt = Event & {
  prompt: () => Promise<unknown>;
  userChoice: Promise<{outcome: 'accepted' | 'dismissed'}>;
};

function isInstalledWindow() {
  return (navigator as Navigator & {standalone?: boolean}).standalone === true ||
    window.matchMedia?.('(display-mode: standalone)').matches === true;
}

export function useAppInstall() {
  const prompt = useRef<BrowserInstallPrompt | null>(null);
  const [installed, setInstalled] = useState(isInstalledWindow);
  const [showInstructions, setShowInstructions] = useState(false);

  useEffect(() => {
    const capture = (event: Event) => {
      event.preventDefault();
      prompt.current = event as BrowserInstallPrompt;
    };
    const onInstalled = () => {
      prompt.current = null;
      setInstalled(true);
      setShowInstructions(false);
    };
    window.addEventListener('beforeinstallprompt', capture);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', capture);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const install = async () => {
    const pending = prompt.current;
    if (!pending) {
      setShowInstructions(true);
      return;
    }
    prompt.current = null;
    try {
      await pending.prompt();
      if ((await pending.userChoice).outcome === 'accepted') {
        setInstalled(true);
        setShowInstructions(false);
      }
    } catch {
      setShowInstructions(true);
    }
  };

  return {installed, install, showInstructions, closeInstructions: () => setShowInstructions(false)};
}

const devices = [
  {id: 'ios', label: 'iPhone / iPad'},
  {id: 'android', label: 'Android'},
  {id: 'computer', label: 'Computer'},
] as const;

function currentDevice(): typeof devices[number]['id'] {
  if (/iPhone|iPad|iPod/i.test(navigator.userAgent) ||
      (/Macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1)) return 'ios';
  return /Android/i.test(navigator.userAgent) ? 'android' : 'computer';
}

const installSteps = {
  ios: [
    <>Open this page in <strong>Safari</strong>.</>,
    <>Tap <strong>Share</strong>, then <strong>Add to Home Screen</strong>.</>,
    <>Turn on <strong>Open as Web App</strong> if shown, then tap <strong>Add</strong>.</>,
  ],
  android: [
    <>Open this page in <strong>Chrome</strong>.</>,
    <>Tap the browser menu <strong>⋮</strong>, then <strong>Install app</strong> or <strong>Add to Home screen</strong>.</>,
    <>Confirm to add CATlas to your home screen.</>,
  ],
  computer: [
    <>In <strong>Chrome or Edge</strong>, choose the install icon in the address bar or the install option in the browser menu.</>,
    <>In <strong>Safari on Mac</strong>, choose <strong>File → Add to Dock</strong>.</>,
  ],
};

export function InstallAppInstructions({open, onClose}: {open: boolean; onClose: () => void}) {
  const [device, setDevice] = useState(currentDevice);
  return <Modal isOpen={open} onClose={onClose} title="Install CATlas" className="install-sheet" mobileSheet>
    <div style={{display:"flex",alignItems:"center",gap:12,padding:"4px 0 12px"}}><img src="/icons/catlas.svg" width="52" height="52" alt="" style={{borderRadius:13}}/><div><strong>CATlas</strong><p style={{margin:"3px 0 0",fontSize:13,color:"var(--text-muted)"}}>Your semester, mapped.</p></div></div>
    <div className="install-device-picker" role="group" aria-label="Choose your device">
      {devices.map(option => (
        <button type="button" key={option.id} aria-pressed={device === option.id}
          onClick={() => setDevice(option.id)}>{option.label}</button>
      ))}
    </div>
    <ol className="install-steps" aria-live="polite">
      {installSteps[device].map((step, index) => <li key={index}><span>{step}</span></li>)}
    </ol>
  </Modal>;
}
