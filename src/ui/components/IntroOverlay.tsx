import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, CalendarDays, Check, Clock3 } from 'lucide-react';

interface IntroOverlayProps {
  onComplete: () => void;
  forcePlay?: boolean;
}

export const SESSION_INTRO_KEY = 'catalystcc-intro-session-played';
export const INTRO_SEEN_KEY = 'catalystcc-intro-seen';

export function IntroOverlay({onComplete, forcePlay = false}: IntroOverlayProps) {
  const [fading, setFading] = useState(false);
  const exitTimer = useRef<number | undefined>(undefined);
  const skipButton = useRef<HTMLButtonElement>(null);

  const finish = useCallback(() => {
    if (exitTimer.current !== undefined) return;
    try {
      sessionStorage.setItem(SESSION_INTRO_KEY, '1');
      localStorage.setItem(INTRO_SEEN_KEY, '1');
    } catch {
      // Storage may be disabled.
    }
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      onComplete();
      return;
    }
    setFading(true);
    exitTimer.current = window.setTimeout(onComplete, 380);
  }, [onComplete]);

  useEffect(() => {
    const requested = new URLSearchParams(window.location.search).get('intro');
    try {
      if (!forcePlay && requested !== 'true' && requested !== '1' && sessionStorage.getItem(SESSION_INTRO_KEY) === '1') {
        onComplete();
        return;
      }
    } catch {
      // The intro can still play without storage.
    }

    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      finish();
      return;
    }

    const previousFocus = document.activeElement;
    skipButton.current?.focus({ preventScroll: true });

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' || (event.key === ' ' && event.target === document.body)) {
        event.preventDefault();
        finish();
        return;
      }
      if (event.key === 'Tab') {
        event.preventDefault();
        skipButton.current?.focus({ preventScroll: true });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    const holdTimer = window.setTimeout(finish, 1850);
    return () => {
      window.clearTimeout(holdTimer);
      window.clearTimeout(exitTimer.current);
      exitTimer.current = undefined;
      window.removeEventListener('keydown', onKeyDown);
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, [finish, forcePlay, onComplete]);

  return (
    <section className="planner-intro" aria-label="CATalystCC intro" data-fading={fading || undefined}>
      <button ref={skipButton} type="button" className="planner-intro-skip" aria-label="Skip intro animation" onClick={finish}>
        Skip <ArrowRight size={16} aria-hidden="true"/>
      </button>
      <div className="planner-intro-content">
        <div className="planner-intro-emblem" aria-hidden="true">
          <span className="planner-intro-orbit"/>
          <span className="planner-intro-card" data-card="calendar"><CalendarDays/></span>
          <span className="planner-intro-card" data-card="clock"><Clock3/></span>
          <span className="planner-intro-card" data-card="check"><Check/></span>
          <span className="planner-intro-mark"><img src="/icons/catalystcc-192.png" width="104" height="104" alt=""/></span>
          <span className="planner-intro-flash"/>
        </div>
        <p className="planner-intro-name"><span>CAT</span>alystCC</p>
      </div>
    </section>
  );
}
