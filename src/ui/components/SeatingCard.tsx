import React, { useEffect, useRef, useState } from 'react';
import './ui.css';

export interface SeatingCardProps {
  venue: string;
  row: string;
  seatNo: string;
  reportingTime?: string;
  examSlot?: string;
  session?: string;
  maskByDefault?: boolean;
  className?: string;
}

const MASK_LONG = '••••••••';
const MASK_SHORT = '••';

const Icon = ({ d }: { d: string }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);
const EYE = 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM12 15a3 3 0 100-6 3 3 0 000 6z';
const EYE_OFF = 'M3 3l18 18M10.6 6.1A9.7 9.7 0 0112 6c6.5 0 10 6 10 6a17 17 0 01-3.2 3.9M6.6 6.6A16.6 16.6 0 002 12s3.5 7 10 7a9.6 9.6 0 004-.9';
const COPY = 'M9 9h10v10H9zM5 15V5h10';
const CHECK = 'M5 12l5 5 9-10';

export function SeatingCard({
  venue, row, seatNo, reportingTime, examSlot, session, maskByDefault = false, className,
}: SeatingCardProps) {
  const [masked, setMasked] = useState(maskByDefault);
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  async function copyAllocation() {
    const parts = [`Venue: ${venue}`, `Row: ${row}`, `Seat: ${seatNo}`];
    if (reportingTime) parts.push(`Report: ${reportingTime}`);
    try {
      await navigator.clipboard.writeText(parts.join(' | '));
      setCopied(true);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(false), 1800);
    } catch {
      /* clipboard unavailable: leave the button unchanged */
    }
  }

  return (
    <article className={`vx-card ${className || ''}`} aria-label="Exam seating allocation">
      <div className="vx-card__main">
        <div>
          <p className="vx-card__label">Venue</p>
          <p className="vx-card__venue">{masked ? MASK_LONG : venue}</p>
        </div>

        <dl className="vx-card__meta">
          <div><dt>Row</dt><dd>{masked ? MASK_SHORT : row}</dd></div>
          {examSlot && <div><dt>Slot</dt><dd>{examSlot}</dd></div>}
          {session && <div><dt>Session</dt><dd>{session}</dd></div>}
        </dl>

        <div className="vx-card__foot">
          {reportingTime ? (
            <span className="vx-card__report">Report by <time>{reportingTime}</time></span>
          ) : <span />}
          <div className="vx-card__actions">
            <button
              type="button"
              className="vx-btn"
              onClick={() => setMasked((m) => !m)}
              aria-label={masked ? 'Reveal seating details' : 'Hide seating details'}
            >
              <Icon d={masked ? EYE : EYE_OFF} />
              <span>{masked ? 'Reveal' : 'Mask'}</span>
            </button>
            <button
              type="button"
              className="vx-btn"
              onClick={copyAllocation}
              aria-label="Copy seating allocation"
            >
              <Icon d={copied ? CHECK : COPY} />
              <span aria-live="polite">{copied ? 'Copied' : 'Copy'}</span>
            </button>
          </div>
        </div>
      </div>

      <div className="vx-card__stub">
        <p className="vx-card__label">Seat</p>
        <p className="vx-card__seat">{masked ? MASK_LONG : seatNo}</p>
      </div>
    </article>
  );
}