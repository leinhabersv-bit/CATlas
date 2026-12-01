const productionOrigin = 'https://catalystcc.vercel.app';

function apiFailure(status, error, message) {
  return Response.json({success: false, error, message}, {status, headers: {'Cache-Control': 'no-store'}});
}

export default {
  async fetch(request) {
    const publicUrl = new URL(request.url);
    if (publicUrl.protocol !== 'https:') {
      publicUrl.protocol = 'https:';
      return Response.redirect(publicUrl, 308);
    }

    const isApi = publicUrl.pathname.startsWith('/api/');
    const sourceOrigin = request.headers.get('origin');
    if (isApi && ((sourceOrigin && sourceOrigin !== publicUrl.origin) ||
      request.headers.get('sec-fetch-site') === 'cross-site')) {
      return apiFailure(403, 'CROSS_ORIGIN_DENIED', 'The request must come from CATalystCC.');
    }

    const upstreamUrl = new URL(productionOrigin);
    upstreamUrl.pathname = publicUrl.pathname;
    upstreamUrl.search = publicUrl.search;
    const headers = new Headers(request.headers);
    for (const header of ['host', 'forwarded', 'x-forwarded-host', 'x-forwarded-proto', 'x-forwarded-port', 'x-forwarded-for']) {
      headers.delete(header);
    }
    if (isApi) {
      headers.set('accept', 'application/json');
      // The public origin was checked above. Vercel's same-origin guard then sees its own origin.
      if (sourceOrigin) headers.set('origin', productionOrigin);
    } else {
      headers.delete('cookie');
      headers.delete('authorization');
    }

    let response;
    try {
      const forwarded = new Request(upstreamUrl, request);
      response = await fetch(forwarded, {
        headers,
        redirect: 'manual',
        ...(isApi ? {cache: 'no-store'} : {}),
      });
    } catch {
      if (isApi) return apiFailure(502, 'UPSTREAM_RESPONSE_UNEXPECTED', 'CATalystCC could not reach its server. Please try again.');
      return new Response('CATalystCC is temporarily unavailable. Please try again.', {
        status: 502, headers: {'Cache-Control': 'no-store'},
      });
    }
    if (isApi && request.method !== 'HEAD' && ![204, 205].includes(response.status) &&
      !/^application\/(?:json|[^;]+\+json)(?:;|$)/i.test(response.headers.get('content-type') ?? '')) {
      const status = response.status >= 400 ? response.status : 502;
      const blocked = status === 401 || status === 403 || status === 429 || response.headers.get('cf-mitigated') === 'challenge';
      return apiFailure(blocked && status === 502 ? 403 : status,
        blocked ? 'UPSTREAM_ACCESS_RESTRICTED' : 'UPSTREAM_RESPONSE_UNEXPECTED',
        blocked ? 'The server could not accept this request. Please try again later.' : 'CATalystCC received an unexpected server response. Please try again.');
    }
    const location = response.headers.get('location');
    if (response.status < 300 || response.status >= 400 || !location) return response;

    const redirect = new URL(location, upstreamUrl);
    if (redirect.origin !== productionOrigin) {
      return new Response('Unexpected redirect from CATalystCC.', {
        status: 502, headers: {'Cache-Control': 'no-store'},
      });
    }
    const redirectHeaders = new Headers(response.headers);
    redirectHeaders.set('location', publicUrl.origin + redirect.pathname + redirect.search + redirect.hash);
    return new Response(response.body, {status: response.status, headers: redirectHeaders});
  },
};
