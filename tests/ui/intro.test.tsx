// @vitest-environment happy-dom
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import { IntroOverlay, INTRO_SEEN_KEY, SESSION_INTRO_KEY } from '../../src/ui/components/IntroOverlay.js';
import { AppProvider } from '../../src/ui/context/AppContext.js';
import { App } from '../../src/ui/App.js';

describe('IntroOverlay Component', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    window.history.replaceState(null, '', '/');
  });

  it('renders and plays even if session or local storage already marked intro seen', () => {
    sessionStorage.setItem(SESSION_INTRO_KEY, '1');
    localStorage.setItem(INTRO_SEEN_KEY, '1');
    const onComplete = vi.fn();

    render(<IntroOverlay onComplete={onComplete} />);

    expect(onComplete).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /Skip intro/i })).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Welcome to CATlas' })).toBeDefined();
  });

  it('renders intro stage without skip button when not seen', () => {
    const onComplete = vi.fn();

    render(<IntroOverlay onComplete={onComplete} />);

    expect(screen.queryByRole('button', { name: /Skip intro/i })).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Welcome to CATlas' })).toBeDefined();
    expect(screen.queryByText('Your semester, in one place.')).toBeNull();
  });

  it('catlas-intro-complete postMessage marks storage and triggers completion', () => {
    const onComplete = vi.fn();

    render(<IntroOverlay onComplete={onComplete} />);

    const iframe = screen.getByTitle('CATlas welcome animation') as HTMLIFrameElement;
    act(() => {
      window.dispatchEvent(new MessageEvent('message', {
        origin: window.location.origin,
        source: iframe.contentWindow,
        data: { type: 'catlas-intro-complete' },
      }));
    });

    expect(sessionStorage.getItem(SESSION_INTRO_KEY)).toBe('1');
    expect(localStorage.getItem(INTRO_SEEN_KEY)).toBe('1');
    expect(onComplete).toHaveBeenCalledTimes(1);
  });
  it('skips animation immediately when reduced motion is enabled', () => {
    vi.spyOn(window, 'matchMedia').mockReturnValue({matches:true} as MediaQueryList);
    const onComplete = vi.fn();
    render(<IntroOverlay onComplete={onComplete} />);
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it('pressing Escape key triggers completion', () => {
    const onComplete = vi.fn();

    render(<IntroOverlay onComplete={onComplete} />);

    fireEvent.keyDown(window, { key: 'Escape' });

    expect(sessionStorage.getItem(SESSION_INTRO_KEY)).toBe('1');
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it('plays IntroOverlay immediately while workspace loads in background and reveals loaded workspace', async () => {
    window.history.replaceState(null, '', '/dashboard');
    let resolveWorkspace!: (res: Response) => void;
    const workspacePromise = new Promise<Response>((resolve) => {
      resolveWorkspace = resolve;
    });
    vi.stubGlobal('fetch', vi.fn(() => workspacePromise));

    render(<AppProvider><App /></AppProvider>);

    expect(screen.getByRole('dialog', { name: 'Welcome to CATlas' })).toBeDefined();
    expect(screen.queryByRole('button', { name: /Skip intro/i })).toBeNull();
    expect(document.querySelector('.catlas-boot')).toBeNull();
    expect(screen.queryByLabelText('Loading CATlas')).toBeNull();

    await act(async () => {
      resolveWorkspace(Response.json({
        user: { id: 'synthetic', studentId: 'SYNTHETIC', name: 'Synthetic', vtopConnected: true },
        events: [],
        changes: [],
        notifications: [],
        health: {},
        statusReports: {},
        dailySync: { available: true, enabled: false },
      }));
      await workspacePromise;
    });

    fireEvent.keyDown(window, { key: 'Escape' });

    expect(screen.queryByRole('dialog', { name: 'Welcome to CATlas' })).toBeNull();
    expect(await screen.findByRole('heading', { name: 'Your academic dashboard' })).toBeDefined();
  });

  it('shows minimal theme-aware loading container without .catlas-boot if intro is dismissed while still loading', () => {
    window.history.replaceState(null, '', '/dashboard');
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})));

    render(<AppProvider><App /></AppProvider>);

    expect(screen.queryByRole('button', { name: /Skip intro/i })).toBeNull();
    fireEvent.keyDown(window, { key: 'Escape' });

    expect(screen.queryByRole('dialog', { name: 'Welcome to CATlas' })).toBeNull();
    const loader = screen.getByLabelText('Loading CATlas');
    expect(loader).toBeDefined();
    expect(loader.classList.contains('catlas-boot')).toBe(false);
    expect((loader as HTMLElement).style.background).toBe('var(--bg)');
  });
});
