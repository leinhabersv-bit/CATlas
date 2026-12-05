import React from 'react';
import './ui.css';

const Check = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M5 12l5 5 9-10" />
  </svg>
);

const titleCase = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();

export interface ProvenanceBadgeProps {
  provenance: string;
  verified?: boolean;
}

export function ProvenanceBadge({ provenance, verified = false }: ProvenanceBadgeProps) {
  const name = provenance.toLowerCase() === 'vtop' ? 'VTOP' : titleCase(provenance);
  return (
    <span className={`vx-badge ${verified ? 'vx-tone-info' : 'vx-tone-neutral'}`}>
      {verified ? <Check /> : <span className="vx-dot" aria-hidden="true" />}
      <span>{`${name} ${verified ? 'Official' : 'Unverified'}`}</span>
    </span>
  );
}

const STATUS_TONE: Record<string, string> = {
  scheduled: 'info',
  completed: 'ok',
  'past exam': 'neutral',
  postponed: 'warn',
  rescheduled: 'warn',
  'awaiting verification': 'warn',
  cancelled: 'bad',
};

export function StatusBadge({ status, version }: { status: string; version?: number }) {
  const tone = STATUS_TONE[status.toLowerCase()] ?? 'neutral';
  return (
    <span className={`vx-badge vx-tone-${tone}`}>
      <span className="vx-dot" aria-hidden="true" />
      <span>{titleCase(status)}{version ? ` (v${version})` : ''}</span>
    </span>
  );
}