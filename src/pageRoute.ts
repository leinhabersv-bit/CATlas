import type {ScreenId} from './ui/types.js';

const pages = ['landing', 'onboarding', 'dashboard', 'exams', 'assignments', 'quizzes',
  'calendar', 'updates', 'sources', 'rooms', 'settings', 'new-deadline', 'invite', 'help'] as const;

export function readPageRoute(pathname: string): {screen: ScreenId; eventId?: string; roomId?: string} {
  if (pathname === '/') return {screen: 'landing'};
  if (/^\/teams\/?$/.test(pathname)) return {screen:'dashboard'}; // Retired bookmark.
  const match = /^\/([^/]+)(?:\/([^/]+))?\/?$/.exec(pathname);
  if (!match) return {screen: 'not-found'};

  const [, page, segment] = match;
  if (!segment) return {screen: page === 'inbox' ? 'updates' : pages.find(name => name === page) ?? 'not-found'};
  if (page !== 'exams' && page !== 'rooms' && page !== 'new-deadline' && page !== 'invite') {
    return {screen: 'not-found'};
  }

  let id = segment;
  try { id = decodeURIComponent(segment); } catch { /* Unknown IDs stay on the corresponding detail page. */ }
  if (page === 'exams') return {screen: 'exam-detail', eventId: id};
  return {screen: page === 'rooms' ? 'room-detail' : page, roomId: id};
}

