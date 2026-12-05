import type {ConnectorErrorCode, SourceConnectorResult} from './types.js';

export type AcademicSource = 'vtop' | 'lms' | 'vitol';
export type SyncState = 'synchronized' | 'verified_empty' | 'partial' | 'session_unverified'
  | 'sign_in_required' | 'upstream_unavailable' | 'access_denied' | 'rate_limited'
  | 'semester_verification_required' | 'parsing_failed' | 'not_connected' | 'queued' | 'running';
export type SourceSyncResult = {
  state: SyncState;
  attemptedAt?: string;
  importedCount?: number;
  code?: ConnectorErrorCode;
  dependency?: 'vtop';
};
export type SourceSyncResults = Partial<Record<AcademicSource, SourceSyncResult>>;

export function failedSource(code: ConnectorErrorCode, attemptedAt?: string, dependency?: 'vtop'): SourceSyncResult {
  const state: SyncState = code === 'AUTH_EXPIRED' || code === 'CAPTCHA_REQUIRED' ? 'sign_in_required'
    : code === 'RATE_LIMITED' ? 'rate_limited'
    : code === 'ACCESS_DENIED' ? 'access_denied'
    : code === 'SEMESTER_UNVERIFIED' ? 'semester_verification_required'
    : code === 'PARSER_ERROR' ? 'parsing_failed'
    : code === 'SESSION_UNVERIFIED' || code === 'INVALID_CONFIG' ? 'session_unverified'
    : 'upstream_unavailable';
  return {state, code, attemptedAt, dependency};
}

export function sourceResult(result: SourceConnectorResult<unknown>): SourceSyncResult {
  if (!result.success) {
    if (result.sourceStatus === 'unconfigured') return {state:'not_connected', attemptedAt:result.fetchedAt};
    return failedSource(result.errorClassification ?? 'PARSER_ERROR', result.fetchedAt);
  }
  const importedCount = result.normalizedEvents.length;
  return {state: result.isPartial ? 'partial' : importedCount ? 'synchronized' : 'verified_empty',
    importedCount, attemptedAt:result.fetchedAt};
}

export function summarizeSources(results: SourceSyncResults) {
  const labels: Record<SyncState, string> = {
    synchronized:'updated', verified_empty:'verified an empty schedule', partial:'updated partially',
    session_unverified:'session could not be verified', sign_in_required:'requires sign-in',
    upstream_unavailable:'temporarily unavailable', access_denied:'access denied', rate_limited:'is rate limited',
    semester_verification_required:'needs semester verification', parsing_failed:'response could not be read',
    not_connected:'is not connected', queued:'sync queued', running:'is syncing',
  };
  return Object.entries(results).map(([source, result]) =>
    `${source.toUpperCase()} ${labels[result.state]}${result.dependency ? ' (requires access to VTOP)' : ''}.`).join(' ');
}
