import {afterEach, describe, expect, it, vi} from 'vitest';
import proxy from '../infra/cloudflare-pages/_worker.js';

const publicOrigin = 'https://catalystcc.pages.dev';
const productionOrigin = 'https://catalystcc.vercel.app';

afterEach(() => vi.unstubAllGlobals());

describe('Cloudflare public address', () => {
  it('preserves same-site form submissions and keeps the API out of cache', async () => {
    const submit = new Request(publicOrigin + '/api/sources/vtop/login', {
      method: 'POST',
      headers: {origin: publicOrigin, cookie: 'catalyst_login=fictional'},
      body: '{"password":"fictional"}',
    });
    const upstream = vi.fn(async (request: Request, options: RequestInit) => {
      expect(request.url).toBe(productionOrigin + '/api/sources/vtop/login');
      expect(request.method).toBe('POST');
      expect(new Headers(options.headers).get('origin')).toBe(productionOrigin);
      expect(new Headers(options.headers).get('cookie')).toBe('catalyst_login=fictional');
      expect(options.cache).toBe('no-store');
      expect(new Headers(options.headers).get('accept')).toBe('application/json');
      expect(options.redirect).toBe('manual');
      expect(await request.text()).toBe('{"password":"fictional"}');
      const headers = new Headers({'Cache-Control':'no-store'});
      headers.append('Set-Cookie','catalyst_session=fictional; Path=/; Secure; HttpOnly');
      headers.append('Set-Cookie','catalyst_login=; Path=/api/sources/vtop; Max-Age=0');
      return Response.json({success:true},{headers});
    });
    vi.stubGlobal('fetch',upstream);
    const response = await proxy.fetch(submit);
    expect(response.headers.getSetCookie()).toHaveLength(2);
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('rejects a foreign origin before calling the backend', async () => {
    const upstream = vi.fn();
    vi.stubGlobal('fetch',upstream);
    expect((await proxy.fetch(new Request(publicOrigin + '/api/sources/vtop/login',{
      method:'POST',headers:{origin:'https://example.test'},
    }))).status).toBe(403);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('returns JSON for unexpected upstream HTML without passing through its cookies', async () => {
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response('<!DOCTYPE html>',{
      headers:{'content-type':'text/html','set-cookie':'untrusted=fictional'},
    })));
    const result = await proxy.fetch(new Request(publicOrigin + '/api/sources/vtop/captcha'));
    expect(result.status).toBe(502);
    expect(result.headers.get('cache-control')).toBe('no-store');
    expect(result.headers.getSetCookie()).toEqual([]);
    expect(await result.json()).toMatchObject({success:false,error:'UPSTREAM_RESPONSE_UNEXPECTED'});
  });

  it('preserves an upstream security challenge as a rejection', async () => {
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response('<!DOCTYPE html>',{
      headers:{'content-type':'text/html','cf-mitigated':'challenge'},
    })));
    const result = await proxy.fetch(new Request(publicOrigin + '/api/sources/vtop/captcha'));
    expect(result.status).toBe(403);
    expect(await result.json()).toMatchObject({success:false,error:'UPSTREAM_ACCESS_RESTRICTED'});
  });

  it('rewrites local redirects and rejects redirects to another host', async () => {
    const upstream = vi.fn()
      .mockResolvedValueOnce(Response.redirect(productionOrigin + '/calendar'))
      .mockResolvedValueOnce(Response.redirect('https://example.test/'));
    vi.stubGlobal('fetch',upstream);
    const request = new Request(publicOrigin + '/', {headers:{cookie:'catalyst_session=fictional'}});
    const response = await proxy.fetch(request);
    expect(response.headers.get('location')).toBe(publicOrigin + '/calendar');
    expect(new Headers(upstream.mock.calls[0]?.[1]?.headers).has('cookie')).toBe(false);
    expect((await proxy.fetch(request)).status).toBe(502);
  });
});
