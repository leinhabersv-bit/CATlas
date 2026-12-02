import React from 'react';
import './ui.css';

export type SourceStatus = 'active' | 'degraded' | 'down' | 'unknown';

export interface SourceHealthPillProps {
  source: string;
  status: SourceStatus;
  lastAttempt?: string;
  onClick?: () => void;
}

const STATUS: Record<SourceStatus, { label: string; tone: string }> = {
  active:   { label: 'Active',         tone: 'ok' },
  degraded: { label: 'Delayed',        tone: 'warn' },
  down:     { label: 'Upstream Error', tone: 'bad' },
  unknown:  { label: 'Unknown',        tone: 'neutral' },
};

export function SourceHealthPill({ source, status, lastAttempt, onClick }: SourceHealthPillProps) {
  const { label, tone } = STATUS[status] ?? STATUS.unknown;
  return (
    <span
      className={`vx-pill vx-tone-${tone} ${onClick ? 'cursor-pointer hover:opacity-80' : ''}`}
      role="status"
      onClick={onClick}
    >
      <span className="vx-pill__name" style={{ color: 'var(--vx-ink)' }}>{source.toUpperCase()}</span>
      <span className="vx-pill__status">
        <span className="vx-dot" aria-hidden="true" />
        <span>{label}</span>
      </span>
      {lastAttempt && <span className="vx-pill__time">{lastAttempt}</span>}
    </span>
  );
}