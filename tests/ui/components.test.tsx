// @vitest-environment happy-dom
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { SeatingCard } from '../../src/ui/components/SeatingCard.js';
import { SourceHealthPill } from '../../src/ui/components/SourceHealthPill.js';
import { ProvenanceBadge, StatusBadge } from '../../src/ui/components/Badge.js';
import { DiffViewer } from '../../src/ui/components/DiffViewer.js';
import { Modal } from '../../src/ui/components/Modal.js';
import { VtopConnectModal } from '../../src/ui/components/VtopConnectModal.js';
import { SyncButton } from '../../src/ui/components/SyncButton.js';

const appState = vi.hoisted(() => ({ mockApp: null as any }));
vi.mock('../../src/ui/context/AppContext.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/ui/context/AppContext.js')>();
  return { ...actual, useApp: () => appState.mockApp || actual.useApp() };
});

describe('UI Components Unit Tests', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    appState.mockApp = null;
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    appState.mockApp = null;
  });

  describe('SeatingCard Component', () => {
    it('renders seating details unmasked by default', () => {
      render(
        <SeatingCard
          venue="AB3-201"
          row="3"
          seatNo="EX-42"
          reportingTime="08:45"
          examSlot="B1"
          session="FN"
        />
      );

      expect(screen.getByText('AB3-201')).toBeDefined();
      expect(screen.getByText('3')).toBeDefined();
      expect(screen.getByText('EX-42')).toBeDefined();
      expect(screen.getByText('Mask')).toBeDefined();
    });

    it('toggles privacy masking when Reveal/Mask button is clicked', () => {
      render(
        <SeatingCard
          venue="AB3-201"
          row="3"
          seatNo="EX-42"
          maskByDefault={true}
        />
      );

      // Masked initially: check masked indicators
      const maskedElements = screen.getAllByText('••••••••');
      expect(maskedElements.length).toBe(2); // Venue & Seat
      expect(screen.getByText('••')).toBeDefined(); // Row
      expect(screen.queryByText('AB3-201')).toBeNull();

      // Click Reveal
      const toggleBtn = screen.getByRole('button', { name: /reveal/i });
      fireEvent.click(toggleBtn);

      // Now unmasked
      expect(screen.getByText('AB3-201')).toBeDefined();
      expect(screen.getByText('EX-42')).toBeDefined();
      expect(screen.getByText('3')).toBeDefined();
      expect(screen.getByRole('button', { name: /hide/i })).toBeDefined();

      // Click Mask again
      fireEvent.click(screen.getByRole('button', { name: /hide/i }));
      expect(screen.getAllByText('••••••••').length).toBe(2);
    });

    it('copies seating allocation to clipboard on copy click', async () => {
      const writeTextMock = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: writeTextMock,
        },
        writable: true,
        configurable: true,
      });

      render(
        <SeatingCard
          venue="AB1-101"
          row="5"
          seatNo="S-12"
          reportingTime="09:00"
        />
      );

      const copyBtn = screen.getByRole('button', { name: /copy seating allocation/i });
      fireEvent.click(copyBtn);

      expect(writeTextMock).toHaveBeenCalledWith(
        'Venue: AB1-101 | Row: 5 | Seat: S-12 | Report: 09:00'
      );
      await waitFor(() => {
        expect(screen.getByText('Copied')).toBeDefined();
      });
    });
  });

  describe('SourceHealthPill Component', () => {
    it('renders Active status for synced source', () => {
      render(
        <SourceHealthPill
          source="vtop"
          status="active"
          lastAttempt="17:28 IST"
        />
      );
      expect(screen.getByText('VTOP')).toBeDefined();
      expect(screen.getByText('Active')).toBeDefined();
    });

    it('renders Upstream Error status for failed source', () => {
      render(
        <SourceHealthPill
          source="vtop"
          status="down"
          lastAttempt="17:30 IST"
        />
      );
      expect(screen.getByText('VTOP')).toBeDefined();
      expect(screen.getByText('Upstream Error')).toBeDefined();
    });
  });

  describe('Badge Component', () => {
    it('renders official provenance badge correctly', () => {
      render(<ProvenanceBadge provenance="vtop" verified={true} />);
      expect(screen.getByText('VTOP Official')).toBeDefined();
    });

    it('renders status badge correctly', () => {
      render(<StatusBadge status="scheduled" />);
      expect(screen.getByText('Scheduled')).toBeDefined();
    });
  });

  describe('DiffViewer Component', () => {
    it('renders field changes with strikethrough for old values', () => {
      const changes = [
        {
          fieldName: 'examDate',
          previousValue: '2026-11-26',
          newValue: '2026-11-30',
          detectedAt: '2026-11-20T12:00:00Z',
        },
      ];

      render(<DiffViewer changes={changes} />);
      expect(screen.getByText(/Exam Date/i)).toBeDefined();
      expect(screen.getByText('2026-11-26')).toBeDefined();
      expect(screen.getByText('2026-11-30')).toBeDefined();
    });
  });

  describe('VtopConnectModal Component', () => {
    it('prefills currentUser.studentId on initial open and after closing and reopening', async () => {
      appState.mockApp = {
        currentUser: { studentId: '21BCE1000' },
        fetchVtopCaptcha: vi.fn().mockResolvedValue({
          success: true,
          sessionId: 'sess-1',
          captchaImage: 'data:image/png;base64,c3ludGhldGlj',
        }),
        loginVtop: vi.fn(),
      };

      const { rerender } = render(
        <VtopConnectModal isOpen={true} onChallenge={vi.fn()} onClose={vi.fn()} />
      );
      await screen.findByRole('img', { name: 'VTOP CAPTCHA' });
      expect(screen.getByLabelText<HTMLInputElement>('VTOP username').value).toBe('21BCE1000');

      rerender(<VtopConnectModal isOpen={false} onChallenge={vi.fn()} onClose={vi.fn()} />);
      rerender(<VtopConnectModal isOpen={true} onChallenge={vi.fn()} onClose={vi.fn()} />);
      await screen.findByRole('img', { name: 'VTOP CAPTCHA' });
      expect(screen.getByLabelText<HTMLInputElement>('VTOP username').value).toBe('21BCE1000');
    });

    it('supports silent Credential Management API autofill on open and focuses CAPTCHA when loaded', async () => {
      class FakePasswordCredential {
        readonly type = 'password';
        readonly id: string;
        readonly password: string;
        constructor(data: { id: string; password: string }) {
          this.id = data.id;
          this.password = data.password;
        }
      }
      const saved = new FakePasswordCredential({ id: '22BCE2048', password: 'secret-pass' });
      const get = vi.fn().mockResolvedValue(saved);
      const prior = Object.getOwnPropertyDescriptor(navigator, 'credentials');
      vi.stubGlobal('PasswordCredential', FakePasswordCredential);
      Object.defineProperty(navigator, 'credentials', { configurable: true, value: { get, store: vi.fn() } });

      appState.mockApp = {
        currentUser: null,
        fetchVtopCaptcha: vi.fn().mockResolvedValue({
          success: true,
          sessionId: 'sess-2',
          captchaImage: 'data:image/png;base64,c3ludGhldGlj',
        }),
        loginVtop: vi.fn(),
      };

      try {
        render(<VtopConnectModal isOpen={true} onChallenge={vi.fn()} onClose={vi.fn()} />);
        await screen.findByText('Saved sign-in filled. Complete the VTOP check to continue.');
        expect(get).toHaveBeenCalledWith({ password: true, mediation: 'silent' });
        expect(screen.getByLabelText<HTMLInputElement>('VTOP username').value).toBe('22BCE2048');
        expect(screen.getByLabelText<HTMLInputElement>('Password').value).toBe('secret-pass');
        const captchaInput = await screen.findByLabelText<HTMLInputElement>('CAPTCHA characters');
        await waitFor(() => expect(document.activeElement).toBe(captchaInput));
      } finally {
        if (prior) Object.defineProperty(navigator, 'credentials', prior);
        else Reflect.deleteProperty(navigator, 'credentials');
      }
    });

    it('ignores errors silently when silent Credential Management API lookup rejects', async () => {
      class FakePasswordCredential {
        readonly type = 'password';
        readonly id = '';
        readonly password = '';
      }
      const get = vi.fn().mockRejectedValue(new Error('Not supported'));
      const prior = Object.getOwnPropertyDescriptor(navigator, 'credentials');
      vi.stubGlobal('PasswordCredential', FakePasswordCredential);
      Object.defineProperty(navigator, 'credentials', { configurable: true, value: { get, store: vi.fn() } });

      appState.mockApp = {
        currentUser: { studentId: '23BCE0101' },
        fetchVtopCaptcha: vi.fn().mockResolvedValue({
          success: true,
          sessionId: 'sess-3',
          captchaImage: 'data:image/png;base64,c3ludGhldGlj',
        }),
        loginVtop: vi.fn(),
      };

      try {
        render(<VtopConnectModal isOpen={true} onChallenge={vi.fn()} onClose={vi.fn()} />);
        await screen.findByRole('img', { name: 'VTOP CAPTCHA' });
        expect(get).toHaveBeenCalledWith({ password: true, mediation: 'silent' });
        expect(screen.queryByRole('alert')).toBeNull();
        expect(screen.getByLabelText<HTMLInputElement>('VTOP username').value).toBe('23BCE0101');
      } finally {
        if (prior) Object.defineProperty(navigator, 'credentials', prior);
        else Reflect.deleteProperty(navigator, 'credentials');
      }
    });

    it('uses reassuring safety check copy when currentUser.vtopConnected is true and first-time copy otherwise', async () => {
      appState.mockApp = {
        currentUser: { studentId: '21BCE1000', vtopConnected: true },
        fetchVtopCaptcha: vi.fn().mockResolvedValue({
          success: true,
          sessionId: 'sess-reconnect',
          captchaImage: 'data:image/png;base64,c3ludGhldGlj',
        }),
        loginVtop: vi.fn(),
      };

      const view = render(<VtopConnectModal isOpen={true} onChallenge={vi.fn()} onClose={vi.fn()} />);
      await screen.findByRole('img', { name: 'VTOP CAPTCHA' });
      expect(screen.getByRole('heading', { name: 'Safety check — Enter CAPTCHA' })).toBeDefined();
      expect(screen.getByText('Quick safety check')).toBeDefined();
      expect(screen.getByText('We do this for your safety — just enter the CAPTCHA to continue.')).toBeDefined();
      expect(screen.getByRole('button', { name: 'Verify CAPTCHA' })).toBeDefined();

      appState.mockApp.currentUser = { studentId: '21BCE1000', vtopConnected: false };
      view.rerender(<VtopConnectModal isOpen={true} onChallenge={vi.fn()} onClose={vi.fn()} />);
      expect(screen.getByRole('heading', { name: 'Sign in to CATlas' })).toBeDefined();
      expect(screen.getByText('VTOP sign-in')).toBeDefined();
      expect(screen.getByRole('button', { name: 'Sign in' })).toBeDefined();
    });

    it('closes without reloading CAPTCHA on first-time login when currentUser.studentId updates mid-submit', async () => {
      const fetchVtopCaptcha = vi.fn().mockResolvedValue({
        success: true,
        sessionId: 'sess-first',
        captchaImage: 'data:image/png;base64,c3ludGhldGlj',
      });
      const onClose = vi.fn();
      let resolveLogin!: (val: { success: boolean }) => void;
      const loginVtop = vi.fn().mockImplementation(
        () => new Promise<{ success: boolean }>((resolve) => {
          resolveLogin = resolve;
        })
      );

      appState.mockApp = {
        currentUser: null,
        fetchVtopCaptcha,
        loginVtop,
      };

      const view = render(<VtopConnectModal isOpen={true} onChallenge={vi.fn()} onClose={onClose} />);
      await screen.findByRole('img', { name: 'VTOP CAPTCHA' });
      expect(fetchVtopCaptcha).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('checkbox',{name:/automatically retry/i})).toBeNull();
      expect(screen.getByText(/CATlas automatically retries once/)).toBeDefined();

      fireEvent.change(screen.getByLabelText('VTOP username'), { target: { value: '21BCE1000' } });
      fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'secret-pass' } });
      fireEvent.change(screen.getByLabelText('CAPTCHA characters'), { target: { value: 'ABC123' } });
      fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

      // Simulate AppContext updating currentUser.studentId while loginVtop promise is still pending
      appState.mockApp = {
        currentUser: { studentId: '21BCE1000', vtopConnected: true },
        fetchVtopCaptcha,
        loginVtop,
      };
      view.rerender(<VtopConnectModal isOpen={true} onChallenge={vi.fn()} onClose={onClose} />);

      resolveLogin({ success: true });
      await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
      expect(fetchVtopCaptcha).toHaveBeenCalledTimes(1);
    });
  });

  describe('Modal Component', () => {
    it('tracks stacked modals with openModalCount and restores body overflow only when last modal closes', () => {
      document.body.style.overflow = 'auto';
      const { rerender } = render(
        <>
          <Modal isOpen={true} onClose={vi.fn()} title="First">
            <p>One</p>
          </Modal>
          <Modal isOpen={false} onClose={vi.fn()} title="Second">
            <p>Two</p>
          </Modal>
        </>
      );
      expect(document.body.style.overflow).toBe('hidden');

      rerender(
        <>
          <Modal isOpen={true} onClose={vi.fn()} title="First">
            <p>One</p>
          </Modal>
          <Modal isOpen={true} onClose={vi.fn()} title="Second">
            <p>Two</p>
          </Modal>
        </>
      );
      expect(document.body.style.overflow).toBe('hidden');

      rerender(
        <>
          <Modal isOpen={true} onClose={vi.fn()} title="First">
            <p>One</p>
          </Modal>
          <Modal isOpen={false} onClose={vi.fn()} title="Second">
            <p>Two</p>
          </Modal>
        </>
      );
      expect(document.body.style.overflow).toBe('hidden');

      rerender(
        <>
          <Modal isOpen={false} onClose={vi.fn()} title="First">
            <p>One</p>
          </Modal>
          <Modal isOpen={false} onClose={vi.fn()} title="Second">
            <p>Two</p>
          </Modal>
        </>
      );
      expect(document.body.style.overflow).toBe('auto');
    });

    it('does not close when drag starts inside panel and ends on backdrop', () => {
      const onClose = vi.fn();
      render(
        <Modal isOpen={true} onClose={onClose} title="Drag Test">
          <p>Selectable text</p>
        </Modal>
      );

      const dialog = screen.getByRole('dialog');
      const innerText = screen.getByText('Selectable text');

      fireEvent.mouseDown(innerText);
      fireEvent.click(dialog);
      expect(onClose).not.toHaveBeenCalled();

      fireEvent.mouseDown(dialog);
      fireEvent.click(dialog);
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  describe('SyncButton Component', () => {
    it('spins RefreshCw icon during syncInProgress', () => {
      appState.mockApp = {
        syncSource: vi.fn(),
        syncJob: null,
        sourceReports: {},
        currentUser: { vtopConnected: true },
        isOffline: false,
        syncInProgress: true,
        events: [],
        academicCalendar: [],
        academicCalendarByGroup: {},
      };

      const { rerender } = render(<SyncButton onReconnectVtop={vi.fn()} />);
      const spinningIcon = screen.getByRole('button').querySelector('svg');
      expect(spinningIcon?.classList.contains('motion-safe:animate-spin')).toBe(true);

      appState.mockApp = { ...appState.mockApp, syncInProgress: false };
      rerender(<SyncButton onReconnectVtop={vi.fn()} />);
      const idleIcon = screen.getByRole('button').querySelector('svg');
      expect(idleIcon?.classList.contains('motion-safe:animate-spin')).toBe(false);
    });
  });
});
