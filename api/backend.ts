import type {IncomingMessage, ServerResponse} from 'node:http';
import {app} from '../src/server.js';

export default function handler(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url || '/', 'http://localhost');
  const route = url.searchParams.get('__catalystRoute') ||
    (url.pathname.startsWith('/api/') && url.pathname !== '/api/backend' ? url.pathname.slice(5) : null);
  if (!route || !/^[a-zA-Z0-9/_-]+$/.test(route)) {
    res.statusCode = 404;
    res.end();
    return;
  }
  url.searchParams.delete('__catalystRoute');
  req.url = '/api/' + route + url.search;
  app(req, res);
}
