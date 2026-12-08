// @vitest-environment happy-dom
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { IntroOverlay, INTRO_SEEN_KEY, SESSION_INTRO_KEY } from '../../src/ui/components/IntroOverlay.js';

describe('IntroOverlay Component', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('renders and plays even if session or local storage already marked intro seen', () => {
    sessionStorage.setItem(SESSION_INTRO_KEY, '1');
    localStorage.setItem(INTRO_SEEN_KEY, '1');
    const onComplete = vi.fn();

    render(<IntroOverlay onComplete={onComplete} />);

    expect(onComplete).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /Skip intro/i })).toBeDefined();
    expect(screen.getByRole('dialog', { name: 'Welcome to CATlas' })).toBeDefined();
  });

  it('renders intro stage and skip button when not seen', () => {
    const onComplete = vi.fn();

    render(<IntroOverlay onComplete={onComplete} />);

    expect(screen.getByRole('button', { name: /Skip intro/i })).toBeDefined();
    expect(screen.getByRole('dialog', { name: 'Welcome to CATlas' })).toBeDefined();
    expect(screen.queryByText('Your semester, in one place.')).toBeNull();
  });

  it('clicking skip button marks session storage and triggers completion', async () => {
    vi.useFakeTimers();
    const onComplete = vi.fn();

    render(<IntroOverlay onComplete={onComplete} />);

    const skipBtn = screen.getByRole('button', { name: /Skip intro/i });
    fireEvent.click(skipBtn);

    expect(sessionStorage.getItem(SESSION_INTRO_KEY)).toBe('1');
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
  });
});
