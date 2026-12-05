import React from 'react';
import './ui.css';

export interface FieldChange {
  fieldName: string;
  previousValue: string;
  newValue: string;
  detectedAt?: string;
}

const humanize = (field: string) =>
  field
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());

const formatTime = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
};

export function DiffViewer({ changes, title }: { changes: FieldChange[]; title?: string }) {
  if (!changes.length) {
    return <p className="vx-diff__empty">No changes detected since the last sync.</p>;
  }
  return (
    <div className="space-y-2">
      {title && <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--vx-muted)] font-mono">{title}</h4>}
      <ul className="vx-diff" aria-label="Detected changes">
        {changes.map((c) => {
          const hasOld = c.previousValue !== '';
          const hasNew = c.newValue !== '';
          return (
            <li className="vx-diff__row" key={`${c.fieldName}-${c.previousValue}-${c.newValue}-${c.detectedAt ?? ''}`}>
              <span className="vx-diff__field">{humanize(c.fieldName)}</span>
              <span className="vx-diff__values">
                {hasOld && <del className="vx-diff__old">{c.previousValue}</del>}
                {hasOld && hasNew && (
                  <svg className="vx-diff__arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-label="changed to" role="img">
                    <path d="M5 12h14M13 6l6 6-6 6" />
                  </svg>
                )}
                {hasNew && <ins className="vx-diff__new">{c.newValue}</ins>}
                {hasOld && !hasNew && <span className="text-xs text-[var(--vx-muted)]">(removed)</span>}
                {!hasOld && !hasNew && <span className="text-xs text-[var(--vx-muted)]">Updated</span>}
              </span>
              {c.detectedAt && (
                <time className="vx-diff__time" dateTime={c.detectedAt}>
                  Detected {formatTime(c.detectedAt)}
                </time>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}