// @vitest-environment happy-dom
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { SeatingCard } from '../../src/ui/components/SeatingCard.js';
import { SourceHealthPill } from '../../src/ui/components/SourceHealthPill.js';
import { ProvenanceBadge, StatusBadge } from '../../src/ui/components/Badge.js';
import { DiffViewer } from '../../src/ui/components/DiffViewer.js';
import { ExamTicketCard } from '../../src/ui/components/ExamTicketCard.js';
import { formatIstTime, safeHref } from '../../src/ui/format.js';

describe('UI Components Unit Tests', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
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
      render(
        <>
          <StatusBadge status="scheduled" />
          <StatusBadge status="past exam" />
          <StatusBadge status="awaiting verification" />
        </>
      );
      expect(screen.getByText('Scheduled')).toBeDefined();
      expect(screen.getByText('Past exam').closest('.vx-badge')?.classList.contains('vx-tone-neutral')).toBe(true);
      expect(screen.getByText('Awaiting verification').closest('.vx-badge')?.classList.contains('vx-tone-warn')).toBe(true);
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

    it('omits empty del/ins pills when values are empty strings', () => {
      const { container } = render(
        <DiffViewer
          changes={[
            { fieldName: 'seatNo', previousValue: '', newValue: 'B12' },
            { fieldName: 'venue', previousValue: 'AB1-101', newValue: '' },
          ]}
        />
      );
      expect(container.querySelectorAll('del')).toHaveLength(1);
      expect(container.querySelectorAll('ins')).toHaveLength(1);
      expect(screen.getByText('B12')).toBeDefined();
      expect(screen.getByText('AB1-101')).toBeDefined();
      expect(screen.getByText('(removed)')).toBeDefined();
    });
  });

  describe('Safety & Accessibility Helpers', () => {
    it('safeHref only allows http and https URLs', () => {
      expect(safeHref('https://lms.vit.ac.in/mod/assign/view.php?id=1')).toBe('https://lms.vit.ac.in/mod/assign/view.php?id=1');
      expect(safeHref('http://example.test/page')).toBe('http://example.test/page');
      expect(safeHref('javascript:alert(1)')).toBeUndefined();
      expect(safeHref('data:text/html,<script>alert(1)</script>')).toBeUndefined();
      expect(safeHref('/relative/path')).toBeUndefined();
    });

    it('ExamTicketCard renders dueAt alongside startsAt for portal work, rejects unsafe submissionUrl, and supports keyboard activation', () => {
      const onSelect = vi.fn();
      render(
        <ExamTicketCard
          onSelect={onSelect}
          event={{
            id: 'quiz-1',
            origin: 'vitol',
            kind: 'quiz',
            title: 'Unsafe Quiz',
            courseCode: 'CSE1001',
            startsOn: '2026-12-12',
            startsAt: '09:00',
            dueAt: '2026-12-12T10:00:00Z',
            lastVerifiedAt: 'not-a-date',
            submissionUrl: 'javascript:alert(1)',
          }}
        />
      );
      expect(screen.queryByRole('link', { name: 'Unsafe Quiz' })).toBeNull();
      expect(screen.getByText('09:00')).toBeDefined();
      expect(screen.getByText('Due')).toBeDefined();
      expect(screen.getByText('15:30')).toBeDefined();
      expect(screen.queryByText(/Invalid Date/i)).toBeNull();

      const card = screen.getByRole('button', { name: /Unsafe Quiz/i });
      fireEvent.keyDown(card, { key: 'Enter' });
      expect(onSelect).toHaveBeenCalledTimes(1);
    });

    it('formats midnight IST with 00:xx via h23 hourCycle', () => {
      expect(formatIstTime('2026-12-12T18:30:00Z')).toBe('00:00 IST');
      expect(formatIstTime('2026-12-12T19:05:00Z')).toBe('00:35 IST');
    });
  });
});
