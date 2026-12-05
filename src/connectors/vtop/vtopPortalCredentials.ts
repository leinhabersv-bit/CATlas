import type { ConnectorErrorCode } from '../types.js';
import { extractBalancedTables } from './vtopParser.js';

export class PortalCredentialError extends Error {
  constructor(public code: ConnectorErrorCode, message: string) {
    super(message);
  }
}

export interface PortalAccount {
  username: string;
  password: string;
  host: string;
}

const HTML_TAG_RE =
  /<!--[\s\S]*?-->|<\/?(?:a|abbr|b|br|code|div|em|font|h[1-6]|i|img|input|label|li|ol|p|pre|s|small|span|strong|sub|sup|table|tbody|td|tfoot|th|thead|tr|u|ul|wbr)\b(?:\s+(?:"[^"]*"|'[^']*'|[^>"'])*)?\s*\/?>/gi;

const decodeCell = (html: string): string =>
  html
    .replace(HTML_TAG_RE, '')
    .replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (full, entity: string) => {
      if (entity.startsWith('#')) {
        const n = entity[1]?.toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
        return Number.isInteger(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : full;
      }
      return ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' } as Record<string, string>)[entity.toLowerCase()] ?? full;
    })
    .trim();

function extractCalendarYear(label: string, termHint?: string): string | undefined {
  const term = (label.match(/(?:^|[^a-z])(fall|winter|summer)(?:$|[^a-z])/i)?.[1] ?? termHint)?.toLowerCase();
  const range = label.match(/(20\d{2})\s*[-_/]\s*(?:20)?(\d{2})(?!\d)/);
  if (range) {
    const startYear = range[1]!;
    const endYear = `20${range[2]!}`;
    return term === 'winter' || term === 'summer' ? endYear : startYear;
  }
  return label.match(/(?:^|[^0-9])(20\d{2})(?:$|[^0-9])/)?.[1];
}

/** Only the selected account leaves the parser. Passwords are never returned to the browser. */
export function parsePortalAccount(html: string, source: 'lms' | 'vitol', semesterLabel?: string): PortalAccount {
  const candidates: Array<PortalAccount & { label: string }> = [];
  let recognized = false;
  for (const table of extractBalancedTables(html)) {
    const rows = [...table.directHtml.matchAll(/<tr\b((?:"[^"]*"|'[^']*'|[^>"'])*)>([\s\S]*?)<\/tr\s*>/gi)].map((r) =>
      [...r[2]!.matchAll(/<t([dh])\b((?:"[^"]*"|'[^']*'|[^>"'])*)>([\s\S]*?)<\/t\1\s*>/gi)].map((c) => c[3]!)
    );
    const header = rows.findIndex((row) =>
      ['account', 'username', 'defaultcredentials', 'url'].every((label) =>
        row.map((c) => decodeCell(c).toLowerCase().replace(/\W/g, '')).includes(label)
      )
    );
    if (header < 0) continue;
    recognized = true;
    const columns = rows[header]!.map((c) => decodeCell(c).toLowerCase().replace(/\W/g, ''));
    for (const row of rows.slice(header + 1)) {
      const label = decodeCell(row[columns.indexOf('account')] || '');
      if (!(source === 'lms' ? /^lms$/i : /^vitol(?:\b|[-\s_])/i).test(label)) continue;
      const username = decodeCell(row[columns.indexOf('username')] || '');
      const password = decodeCell(row[columns.indexOf('defaultcredentials')] || '');
      const cell = row[columns.indexOf('url')] || '';
      const href = /href\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i.exec(cell);
      let address = href ? decodeCell(href[1] || href[2] || href[3] || '') : decodeCell(cell);
      if (/^(?:lms|vitolcc[12]?)\.vit\.ac\.in(?:\/[^\s]*)?$/i.test(address)) address = `https://${address}`;
      let url: URL;
      try {
        url = new URL(address);
      } catch {
        throw new PortalCredentialError('PARSER_ERROR', 'VTOP did not publish a recognized portal link for this account.');
      }
      const allowed = source === 'lms' ? url.hostname === 'lms.vit.ac.in' : /^vitolcc[12]?\.vit\.ac\.in$/.test(url.hostname);
      if (!allowed || url.protocol !== 'https:' || url.port || url.username || url.password) {
        throw new PortalCredentialError(
          'INVALID_CONFIG',
          'VTOP published a portal host outside the approved university allowlist. No credentials were sent.'
        );
      }
      if (!username || !password || /^[-—]+$/.test(username) || /^[-—]+$/.test(password)) {
        throw new PortalCredentialError('PARSER_ERROR', 'VTOP has not published complete credentials for this account.');
      }
      candidates.push({ label, username, password, host: url.hostname });
    }
  }
  if (!recognized) {
    throw new PortalCredentialError('PARSER_ERROR', 'VTOP returned an unrecognized credentials page. No credentials were used.');
  }
  let selected = candidates;
  if (source === 'vitol' && candidates.length > 1) {
    const term = semesterLabel?.match(/(?:^|[^a-z])(fall|winter|summer)(?:$|[^a-z])/i)?.[1]?.toLowerCase();
    const targetYear = semesterLabel ? extractCalendarYear(semesterLabel, term) : undefined;
    selected =
      term && targetYear
        ? candidates.filter(
            (c) =>
              new RegExp(`(?:^|[^a-z])${term}(?:$|[^a-z])`, 'i').test(c.label) &&
              extractCalendarYear(c.label, term) === targetYear
          )
        : [];
  }
  if (selected.length !== 1) {
    throw new PortalCredentialError(
      'PARSER_ERROR',
      candidates.length
        ? 'VTOP account selection is ambiguous for the verified semester. No portal link or password was guessed.'
        : 'VTOP did not publish an account for this source.'
    );
  }
  const { username, password, host } = selected[0]!;
  return { username, password, host };
}
