import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import https from 'node:https';
import {MoodleClient,MoodleError} from '../src/connectors/moodle/moodleClient.js';
import { app, appSessions, repository, vtopConnector } from '../src/server.js';
import { VtopConnector } from '../src/connectors/vtop/vtopConnector.js';
import { authenticateVtop, _setMockVtopSession } from '../src/connectors/vtop/vtopAuth.js';

describe('Stage 2C: Real Authentication & Live Data Isolation', () => {
  beforeEach(() => {
    vi.spyOn(MoodleClient.prototype,'login').mockRejectedValue(new MoodleError('AUTH_EXPIRED','Synthetic portal rejection'));
    appSessions.clear();
    vtopConnector.clearSession();
  });

  // =========================================================================
  // 1. Backend Authentication Endpoints (/api/auth)
  // =========================================================================
  describe('Application Authentication (/api/auth)', () => {
    it('rejects direct password login endpoint with DEPRECATED_LOGIN error', async () => {
      const req = {
        body: { username: '21BCE1055', password: 'secretAppPassword' },
      } as any;
      let statusCode = 200;
      let jsonResult: any;

      const res = {
        status: (code: number) => { statusCode = code; return res; },
        json: (val: any) => { jsonResult = val; return res; },
      } as any;

      const loginHandler = (app._router.stack as any[]).find(
        (layer: any) => layer.route && [layer.route.path].flat().includes('/api/auth/login') && layer.route.methods.post
      )?.route?.stack[0]?.handle;

      expect(loginHandler).toBeDefined();
      await loginHandler(req, res);

      expect(statusCode).toBe(400);
      expect(jsonResult.success).toBe(false);
      expect(jsonResult.error).toBe('DEPRECATED_LOGIN');
      expect(jsonResult.message).toContain('VTOP');
    });

    it('returns authenticated: false when session cookie is absent', async () => {
      const req = { headers: {} } as any;
      let jsonResult: any;

      const res = {
        json: (val: any) => { jsonResult = val; return res; },
      } as any;

      const sessionHandler = (app._router.stack as any[]).find(
        (layer: any) => layer.route && [layer.route.path].flat().includes('/api/auth/session') && layer.route.methods.get
      )?.route?.stack[0]?.handle;

      await sessionHandler(req, res);

      expect(jsonResult.authenticated).toBe(false);
      expect(jsonResult.user).toBeNull();
    });

    it('returns authenticated: true when valid session cookie is provided', async () => {
      const token = 'test-token-123';
      appSessions.set(token, {
        token,
        user: {
          id: 'user_live_1',
          studentId: '21BCE9999',
          name: 'Student (21BCE9999)',
          vtopConnected: false,
        },
        createdAt: Date.now(),
      });

      const req = {
        headers: { cookie: `catalyst_session=${token}` },
      } as any;
      let jsonResult: any;

      const res = {
        json: (val: any) => { jsonResult = val; return res; },
      } as any;

      const sessionHandler = (app._router.stack as any[]).find(
        (layer: any) => layer.route && [layer.route.path].flat().includes('/api/auth/session') && layer.route.methods.get
      )?.route?.stack[0]?.handle;

      await sessionHandler(req, res);

      expect(jsonResult.authenticated).toBe(true);
      expect(jsonResult.user.studentId).toBe('21BCE9999');
    });

    it('clears session and cookie on logout', async () => {
      const token = 'test-token-logout';
      appSessions.set(token, {
        token,
        user: {
          id: 'user_live_2',
          studentId: '21BCE7777',
          name: 'Student',
          vtopConnected: true,
        },
        createdAt: Date.now(),
      });

      const req = {
        headers: { cookie: `catalyst_session=${token}` },
      } as any;
      let jsonResult: any;
      let setCookieHeader: string | undefined;

      const res = {
        json: (val: any) => { jsonResult = val; return res; },
        setHeader: (name: string, val: string) => {
          if (name === 'Set-Cookie') setCookieHeader = val;
        },
      } as any;

      const logoutHandler = (app._router.stack as any[]).find(
        (layer: any) => layer.route && [layer.route.path].flat().includes('/api/auth/logout') && layer.route.methods.post
      )?.route?.stack[0]?.handle;

      await logoutHandler(req, res);

      expect(jsonResult.success).toBe(true);
      expect(appSessions.has(token)).toBe(false);
      expect(setCookieHeader).toEqual(expect.arrayContaining([
        expect.stringContaining('catalyst_session=;'),
        expect.stringContaining('catalyst_login=;'),
      ]));
    });
  });

  // =========================================================================
  // 2. Data Partitioning: Student Isolation
  // =========================================================================
  describe('Data Partitioning & Isolation (/api/events)', () => {
    it('rejects unauthenticated event reads', async () => {
      const req = { headers: {} } as any;
      let jsonResult: any;
      let statusCode = 200;

      const res = {
        status: (value: number) => {statusCode=value;return res;},
        json: (val: any) => { jsonResult = val; return res; },
      } as any;

      const eventsHandler = (app._router.stack as any[]).find(
        (layer: any) => layer.route && [layer.route.path].flat().includes('/api/events') && layer.route.methods.get
      )?.route?.stack[0]?.handle;

      await eventsHandler(req, res);

      expect(statusCode).toBe(401);
      expect(jsonResult.error).toBe("AUTH_REQUIRED");
    });

    it('returns ONLY student events, empty if none published', async () => {
      const token = 'live-token-isolated';
      appSessions.set(token, {
        token,
        user: {
          id: 'user_live_isolated',
          studentId: '22BCE8888',
          name: 'Student 22BCE8888',
          vtopConnected: false,
        },
        createdAt: Date.now(),
      });

      const req = {
        headers: { cookie: `catalyst_session=${token}` },
      } as any;
      let jsonResult: any;

      const res = {
        json: (val: any) => { jsonResult = val; return res; },
      } as any;

      const eventsHandler = (app._router.stack as any[]).find(
        (layer: any) => layer.route && [layer.route.path].flat().includes('/api/events') && layer.route.methods.get
      )?.route?.stack[0]?.handle;

      await eventsHandler(req, res);

      expect(jsonResult.success).toBe(true);
      // For a new student with 0 events, returns genuine empty array, NOT fixtures!
      expect(jsonResult.events).toHaveLength(0);
      expect(jsonResult.count).toBe(0);
    });
  });

  // =========================================================================
  // 3. VTOP Connector Strict Live Mode Policy
  // =========================================================================
  describe('VtopConnector Live Mode Strict Policy', () => {
    it('returns unconfigured status when unconfigured and NEVER loads fixtures', async () => {
      const connector = new VtopConnector();
      const res = await connector.sync({ studentId: '24BCE1234' });

      expect(res.success).toBe(false);
      expect(res.sourceStatus).toBe('unconfigured');
      expect(res.items).toHaveLength(0);
      expect(res.normalizedEvents).toHaveLength(0);
    });

    it('in live mode, empty schedule returns 0 items and NEVER loads fixtures', async () => {
      const connector = new VtopConnector();
      // Configure with a mock active session
      connector.setSession({
        source: 'vtop',
        cookies: 'JSESSIONID=mock_session_123; SERVERID=vt1',
        authorizedId: 'server-authorized-id',
        csrfToken:'synthetic-csrf',
        createdAt: new Date().toISOString(),
      });

      // Mock fetchLiveExamSchedule returning empty table
      (connector as any).fetchLiveExamSchedule = vi.fn().mockResolvedValue(`
        <table class="table">
          <thead><tr><th>Course Code</th><th>Exam Date</th></tr></thead>
          <tbody></tbody>
        </table>
      `);

      const res = await connector.sync({ studentId: '21BCE0001' });

      expect(res.success).toBe(true);
      expect(res.items).toHaveLength(0);
      expect(res.normalizedEvents).toHaveLength(0);
      expect(res.sourceStatus).toBe('live_synced');
      expect(res.metadata?.message).toContain('No official examinations');
    });

    it('in live mode, session expired returns auth_required and NEVER loads fixtures', async () => {
      const connector = new VtopConnector();
      connector.setSession({
        source: 'vtop',
        cookies: 'JSESSIONID=expired_session; SERVERID=vt1',
        authorizedId: 'server-authorized-id',
        csrfToken:'synthetic-csrf',
        createdAt: new Date().toISOString(),
      });

      (connector as any).fetchLiveExamSchedule = vi.fn().mockResolvedValue(`
        <html><body><h1>Your session has expired. Please login again.</h1></body></html>
      `);

      const res = await connector.sync({ studentId: '21BCE0001' });

      expect(res.success).toBe(false);
      expect(res.sourceStatus).toBe('auth_required');
      expect(res.items).toHaveLength(0);
      expect(res.normalizedEvents).toHaveLength(0);
    });

    it('in live mode, upstream network failure returns error and NEVER loads fixtures', async () => {
      const connector = new VtopConnector();
      connector.setSession({
        source: 'vtop',
        cookies: 'JSESSIONID=live_session; SERVERID=vt1',
        authorizedId: 'server-authorized-id',
        csrfToken:'synthetic-csrf',
        createdAt: new Date().toISOString(),
      });

      const request = vi.spyOn(https, 'request').mockImplementationOnce(() => {
        throw Object.assign(new Error('Synthetic network failure'), {code: 'ECONNRESET'});
      });
      const res = await connector.sync({ studentId: '21BCE0001' });
      request.mockRestore();


      expect(res.success).toBe(false);
      expect(res.errorClassification).toBe('UPSTREAM_5XX');
      expect(res.items).toHaveLength(0);
      expect(res.normalizedEvents).toHaveLength(0);
    });
  });

  // =========================================================================
  // 4. VTOP Auth Pipeline Unit Validation
  // =========================================================================
  describe('VTOP Authentication Logic', () => {
    it('rejects authentication when session is not in cache or expired', async () => {
      const res = await authenticateVtop('non-existent-session-id', '21BCE1000', 'pass123', 'ABC12');
      expect(res.success).toBe(false);
      expect(res.error).toBe('SESSION_EXPIRED');
    });

    it('rejects POST /api/sources/vtop/login when authentication fails and returns HTTP 401', async () => {
      const vtopLoginHandler = (app._router.stack as any[]).find(
        (layer: any) => layer.route && [layer.route.path].flat().includes('/api/sources/vtop/login') && layer.route.methods.post
      )?.route?.stack[0]?.handle;

      expect(vtopLoginHandler).toBeDefined();

      const token = 'live-user-token';
      appSessions.set(token, {
        token,
        user: {
          id: 'user_live_test',
          studentId: '21BCE1000',
          name: 'Student',
          vtopConnected: false,
        },
        createdAt: Date.now(),
      });

      let statusCode = 200;
      let jsonResult: any;
      const req = {
        headers: { cookie: `catalyst_session=${token}; catalyst_login=mock-session-id` },
        body: {
          sessionId: 'mock-session-id',
          username: '21BCE1000',
          password: 'wrongPassword',
          captchaStr: 'WRONG',
        },
      } as any;

      const res = {
        status: (code: number) => {
          statusCode = code;
          return res;
        },
        json: (val: any) => {
          jsonResult = val;
          return res;
        },
      } as any;

      await vtopLoginHandler(req, res);

      expect(statusCode).toBe(401);
      expect(jsonResult.success).toBe(false);
      expect(appSessions.get(token)?.user.vtopConnected).toBe(false);
      expect(vtopConnector.getSession()).toBeUndefined();
    });

    it('authenticateVtop correctly parses upstream Invalid Captcha error and returns INVALID_CAPTCHA', async () => {
      const sessionId = 'test-captcha-err';
      _setMockVtopSession(sessionId, {
        cookies: ['JSESSIONID=test123'],
        csrf: 'csrf-123',
        createdAt: Date.now(),
      });

      const EventEmitter = (await import('node:events')).EventEmitter;
      const spy = vi.spyOn(https, 'request').mockImplementation((options: any, callback: any) => {
        const req = new EventEmitter() as any;
        req.write = vi.fn();
        req.end = vi.fn(() => {
          if (options.path === '/vtop/login' && options.method === 'POST') {
            const res = new EventEmitter() as any;
            res.statusCode = 302;
            res.headers = { location: '/vtop/login/error', 'set-cookie': ['JSESSIONID=test123'] };
            callback(res);
            res.emit('end');
          } else if (options.path === '/vtop/login/error') {
            const res = new EventEmitter() as any;
            res.statusCode = 200;
            res.headers = {};
            callback(res);
            res.emit('data', Buffer.from('<html><body><span class="text-danger">Invalid Captcha</span></body></html>'));
            res.emit('end');
          }
        });
        return req;
      });

      const res = await authenticateVtop(sessionId, '21BCE1000', 'password', 'ABC');
      spy.mockRestore();

      expect(res.success).toBe(false);
      expect(res.error).toBe('INVALID_CAPTCHA');
      expect(res.message).toContain('VTOP rejected the CAPTCHA');
    });

    it('authenticateVtop correctly parses upstream Invalid Login ID / Password and returns INVALID_CREDENTIALS', async () => {
      const sessionId = 'test-cred-err';
      _setMockVtopSession(sessionId, {
        cookies: ['JSESSIONID=test123'],
        csrf: 'csrf-123',
        createdAt: Date.now(),
      });

      const EventEmitter = (await import('node:events')).EventEmitter;
      const spy = vi.spyOn(https, 'request').mockImplementation((options: any, callback: any) => {
        const req = new EventEmitter() as any;
        req.write = vi.fn();
        req.end = vi.fn(() => {
          if (options.path === '/vtop/login' && options.method === 'POST') {
            const res = new EventEmitter() as any;
            res.statusCode = 302;
            res.headers = { location: '/vtop/login/error', 'set-cookie': ['JSESSIONID=test123'] };
            callback(res);
            res.emit('end');
          } else if (options.path === '/vtop/login/error') {
            const res = new EventEmitter() as any;
            res.statusCode = 200;
            res.headers = {};
            callback(res);
            res.emit('data', Buffer.from('<html><body><span class="text-danger">Invalid Login ID / Password</span></body></html>'));
            res.emit('end');
          }
        });
        return req;
      });

      const res = await authenticateVtop(sessionId, '21BCE1000', 'wrongpass', 'ABCDEF');
      spy.mockRestore();

      expect(res.success).toBe(false);
      expect(res.error).toBe('INVALID_CREDENTIALS');
      expect(res.message).toContain('VTOP rejected the username or password');
    });

    it('authenticateVtop verifies student session on success and extracts authorizedID and cookies', async () => {
      const sessionId = 'test-success';
      _setMockVtopSession(sessionId, {
        cookies: ['JSESSIONID=authed123'],
        csrf: 'csrf-123',
        createdAt: Date.now(),
      });

      const EventEmitter = (await import('node:events')).EventEmitter;
      const spy = vi.spyOn(https, 'request').mockImplementation((options: any, callback: any) => {
        const req = new EventEmitter() as any;
        req.write = vi.fn();
        req.end = vi.fn(() => {
          if (options.path === '/vtop/login' && options.method === 'POST') {
            const res = new EventEmitter() as any;
            res.statusCode = 302;
            res.headers = { location: '/vtop/open/page', 'set-cookie': ['JSESSIONID=authed123', 'SERVERID=vt2'] };
            callback(res);
            res.emit('end');
          } else if (options.path === '/vtop/open/page' || options.path === '/vtop/content') {
            const res = new EventEmitter() as any;
            res.statusCode = 200;
            res.headers = { 'set-cookie': ['JSESSIONID=authed123', 'SERVERID=vt2'] };
            callback(res);
            res.emit('data', Buffer.from(`
              <html>
                <body>
                  <input type="hidden" name="authorizedidx" value="yes" />
                  <input type="hidden" id="authorizedID" value="21BCE1000" />
                  <input type="hidden" name="_csrf" value="new-csrf-token-999" />
                  <h4>Welcome John Doe</h4>
                </body>
              </html>
            `));
            res.emit('end');
          }
        });
        return req;
      });

      const res = await authenticateVtop(sessionId, '21BCE1000', 'correctpass', 'ABCDEF');
      spy.mockRestore();

      expect(res.success).toBe(true);
      expect(res.authorizedID).toBe('21BCE1000');
      expect(res.studentName).toBe('John Doe');
      expect(res.csrf).toBe('new-csrf-token-999');
      expect(res.cookies).toContain('JSESSIONID=authed123');
    });

    it('POST /api/sources/vtop/login on genuine success sets session vtopConnected = true', async () => {
      const vtopLoginHandler = (app._router.stack as any[]).find(
        (layer: any) => layer.route && [layer.route.path].flat().includes('/api/sources/vtop/login') && layer.route.methods.post
      )?.route?.stack[0]?.handle;

      const token = 'live-user-token-2';
      appSessions.set(token, {
        token,
        user: {
          id: 'user_live_test_2',
          studentId: '21BCE2000',
          name: 'Student',
          vtopConnected: false,
        },
        createdAt: Date.now(),
      });

      const sessionId = 'success-session-id';
      _setMockVtopSession(sessionId, {
        cookies: ['JSESSIONID=sess1', 'SERVERID=vt1'],
        csrf: 'csrf-1',
        createdAt: Date.now(),
      });

      const EventEmitter = (await import('node:events')).EventEmitter;
      const spy = vi.spyOn(https, 'request').mockImplementation((options: any, callback: any) => {
        const req = new EventEmitter() as any;
        req.write = vi.fn();
        req.end = vi.fn(() => {
          const res = new EventEmitter() as any;
          res.statusCode = 200;
          res.headers = {};
          callback(res);
          res.emit('data', Buffer.from(`
            <html>
              <body>
                <input type="hidden" name="authorizedidx" value="yes" />
                <input type="hidden" id="authorizedID" value="21BCE2000" /><input name="_csrf" value="refreshed-csrf" />
                <h4>Welcome Alice</h4>
              </body>
            </html>
          `));
          res.emit('end');
        });
        return req;
      });

      vi.spyOn(VtopConnector.prototype, 'sync').mockResolvedValueOnce({
        source: 'vtop',
        success: true,
        items: [],
        normalizedEvents: [],
        isPartial: false,
        sourceStatus: 'live_synced',
        connectionMethod: 'attended_session',
        fetchedAt: new Date().toISOString(),
      });

      let statusCode = 200;
      let jsonResult: any;
      const req = {
        headers: { cookie: `catalyst_session=${token}; catalyst_login=${sessionId}` },
        body: {
          sessionId,
          username: '21BCE2000',
          password: 'validPassword',
          captchaStr: 'VALID',
        },
      } as any;

      let setCookies: string[] = [];
      const res = {
        setHeader: (_name:string, value:string[]) => {setCookies=value;},
        status: (code: number) => {
          statusCode = code;
          return res;
        },
        json: (val: any) => {
          jsonResult = val;
          return res;
        },
      } as any;

      await vtopLoginHandler(req, res);
      spy.mockRestore();

      expect(statusCode).toBe(200);
      expect(jsonResult.success).toBe(true);
      expect(appSessions.has(token)).toBe(false);
      const freshToken = setCookies[0]!.match(/catalyst_session=([^;]+)/)![1]!;
      expect(freshToken).not.toBe(token);
      expect(appSessions.get(freshToken)?.user.vtopConnected).toBe(true);
      expect(appSessions.get(freshToken)?.connectors?.vtop.getSession()?.authorizedId).toBe('21BCE2000');
      expect(vtopConnector.getSession()).toBeUndefined();
    });
  });
});
