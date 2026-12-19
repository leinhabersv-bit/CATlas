import React from 'react';

const syncDate = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Kolkata',
});

export function LastSuccessfulSync({at}: {at?: string}) {
  if (!at || !Number.isFinite(Date.parse(at))) return <span>No successful sync yet</span>;
  return <span>Last synced <time dateTime={at} className="whitespace-nowrap">{syncDate.format(new Date(at))} IST</time></span>;
}
