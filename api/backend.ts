import type {IncomingMessage, ServerResponse} from 'node:http';
import {app} from '../src/server.js';

function isSafeRoute(route: string | null): route is string {
  if (!route || !/^[a-zA-Z0-9/_.:-]+$/.test(route) || route.includes('..')) return false;
  return route.split('/').every((segment) => segment.length > 0 && segment !== '.' && segment !== '..');
}

export default function handler(req: IncomingMessage, res: ServerResponse) {
  let url: URL;
  try {
    url = new URL(req.url || '/', 'http://localhost');
  } catch {
    res.statusCode = 400;
    res.end();
    return;
  }
  let route: string | null = null;
  if (url.pathname === '/api/backend') {
    const routes = url.searchParams.getAll('__catalystRoute');
    route = routes.length === 1 ? routes[0]! : null;
  } else if (url.pathname.startsWith('/api/')) {
    route = url.pathname.slice(5);
  }
  if (!isSafeRoute(route)) {
    res.statusCode = 404;
    res.end();
    return;
  }
  url.searchParams.delete('__catalystRoute');
  req.url = '/api/' + route + url.search;
  app(req, res);
}
