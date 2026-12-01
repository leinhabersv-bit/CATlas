// @vitest-environment happy-dom
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, fireEvent, cleanup } from '@testing-library/react';
import { IntroOverlay, SESSION_INTRO_KEY } from '../../src/ui/components/IntroOverlay.js';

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

  it('immediately invokes onComplete if intro was already played in this session', () => {
    sessionStorage.setItem(SESSION_INTRO_KEY, '1');
    const onComplete = vi.fn();

    render(<IntroOverlay onComplete={onComplete} />);

    expect(onComplete).toHaveBeenCalled();
  });

  it('renders intro stage and skip button when not seen', () => {
    const onComplete = vi.fn();

    render(<IntroOverlay onComplete={onComplete} />);

    expect(screen.getByRole('button', { name: /Skip intro animation/i })).toBeDefined();
    expect(screen.getByRole('region', { name: 'CATalystCC intro' })).toBeDefined();
    expect(screen.queryByText('Your semester, in one place.')).toBeNull();
  });

  it('clicking skip button marks session storage and triggers completion', async () => {
    vi.useFakeTimers();
    const onComplete = vi.fn();

    render(<IntroOverlay onComplete={onComplete} />);

    const skipBtn = screen.getByRole('button', { name: /Skip intro animation/i });
    fireEvent.click(skipBtn);

    expect(sessionStorage.getItem(SESSION_INTRO_KEY)).toBe('1');
    act(() => vi.advanceTimersByTime(380));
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
