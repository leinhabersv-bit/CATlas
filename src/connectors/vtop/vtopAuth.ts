import {retryAfterAt} from '../retryAfter.js';
import https from 'node:https';
import tls from 'node:tls';
import crypto from 'node:crypto';
import { Window } from 'happy-dom';

// Bundled Sectigo intermediate CA certificate required for strict TLS verification with vtopcc.vit.ac.in
const SECTIGO_INTERMEDIATE_PEM = `-----BEGIN CERTIFICATE-----
MIIGTDCCBDSgAwIBAgIQOXpmzCdWNi4NqofKbqvjsTANBgkqhkiG9w0BAQwFADBf
MQswCQYDVQQGEwJHQjEYMBYGA1UEChMPU2VjdGlnbyBMaW1pdGVkMTYwNAYDVQQD
Ey1TZWN0aWdvIFB1YmxpYyBTZXJ2ZXIgQXV0aGVudGljYXRpb24gUm9vdCBSNDYw
HhcNMjEwMzIyMDAwMDAwWhcNMzYwMzIxMjM1OTU5WjBgMQswCQYDVQQGEwJHQjEY
MBYGA1UEChMPU2VjdGlnbyBMaW1pdGVkMTcwNQYDVQQDEy5TZWN0aWdvIFB1Ymxp
YyBTZXJ2ZXIgQXV0aGVudGljYXRpb24gQ0EgRFYgUjM2MIIBojANBgkqhkiG9w0B
AQEFAAOCAY8AMIIBigKCAYEAljZf2HIz7+SPUPQCQObZYcrxLTHYdf1ZtMRe7Yeq
RPSwygz16qJ9cAWtWNTcuICc++p8Dct7zNGxCpqmEtqifO7NvuB5dEVexXn9RFFH
12Hm+NtPRQgXIFjx6MSJcNWuVO3XGE57L1mHlcQYj+g4hny90aFh2SCZCDEVkAja
EMMfYPKuCjHuuF+bzHFb/9gV8P9+ekcHENF2nR1efGWSKwnfG5RawlkaQDpRtZTm
M64TIsv/r7cyFO4nSjs1jLdXYdz5q3a4L0NoabZfbdxVb+CUEHfB0bpulZQtH1Rv
38e/lIdP7OTTIlZh6OYL6NhxP8So0/sht/4J9mqIGxRFc0/pC8suja+wcIUna0HB
pXKfXTKpzgis+zmXDL06ASJf5E4A2/m+Hp6b84sfPAwQ766rI65mh50S0Di9E3Pn
2WcaJc+PILsBmYpgtmgWTR9eV9otfKRUBfzHUHcVgarub/XluEpRlTtZudU5xbFN
xx/DgMrXLUAPaI60fZ6wA+PTAgMBAAGjggGBMIIBfTAfBgNVHSMEGDAWgBRWc1hk
lfmSGrASKgRieaFAFYghSTAdBgNVHQ4EFgQUaMASFhgOr872h6YyV6NGUV3LBycw
DgYDVR0PAQH/BAQDAgGGMBIGA1UdEwEB/wQIMAYBAf8CAQAwHQYDVR0lBBYwFAYI
KwYBBQUHAwEGCCsGAQUFBwMCMBsGA1UdIAQUMBIwBgYEVR0gADAIBgZngQwBAgEw
VAYDVR0fBE0wSzBJoEegRYZDaHR0cDovL2NybC5zZWN0aWdvLmNvbS9TZWN0aWdv
UHVibGljU2VydmVyQXV0aGVudGljYXRpb25Sb290UjQ2LmNybDCBhAYIKwYBBQUH
AQEEeDB2ME8GCCsGAQUFBzAChkNodHRwOi8vY3J0LnNlY3RpZ28uY29tL1NlY3Rp
Z29QdWJsaWNTZXJ2ZXJBdXRoZW50aWNhdGlvblJvb3RSNDYucDdjMCMGCCsGAQUF
BzABhhdodHRwOi8vb2NzcC5zZWN0aWdvLmNvbTANBgkqhkiG9w0BAQwFAAOCAgEA
YtOC9Fy+TqECFw40IospI92kLGgoSZGPOSQXMBqmsGWZUQ7rux7cj1du6d9rD6C8
ze1B2eQjkrGkIL/OF1s7vSmgYVafsRoZd/IHUrkoQvX8FZwUsmPu7amgBfaY3g+d
q1x0jNGKb6I6Bzdl6LgMD9qxp+3i7GQOnd9J8LFSietY6Z4jUBzVoOoz8iAU84OF
h2HhAuiPw1ai0VnY38RTI+8kepGWVfGxfBWzwH9uIjeooIeaosVFvE8cmYUB4TSH
5dUyD0jHct2+8ceKEtIoFU/FfHq/mDaVnvcDCZXtIgitdMFQdMZaVehmObyhRdDD
4NQCs0gaI9AAgFj4L9QtkARzhQLNyRf87Kln+YU0lgCGr9HLg3rGO8q+Y4ppLsOd
unQZ6ZxPNGIfOApbPVf5hCe58EZwiWdHIMn9lPP6+F404y8NNugbQixBber+x536
WrZhFZLjEkhp7fFXf9r32rNPfb74X/U90Bdy4lzp3+X1ukh1BuMxA/EEhDoTOS3l
7ABvc7BYSQubQ2490OcdkIzUh3ZwDrakMVrbaTxUM2p24N6dB+ns2zptWCva6jzW
r8IWKIMxzxLPv5Kt3ePKcUdvkBU/smqujSczTzzSjIoR5QqQA6lN1ZRSnuHIWCvh
JEltkYnTAH41QJ6SAWO66GrrUESwN/cgZzL4JLEqz1Y=
-----END CERTIFICATE-----`;

export const VTOP_HOST = 'vtopcc.vit.ac.in';
export const VTOP_CA_BUNDLE = [...tls.rootCertificates, SECTIGO_INTERMEDIATE_PEM];
export const vtopHttpsAgent = new https.Agent({ keepAlive: true, ca: VTOP_CA_BUNDLE, maxSockets: 4 });

const TRANSIENT_HTTP_STATUSES = new Set([502, 503, 504]);
const TRANSIENT_NET_CODES = new Set(['ECONNRESET', 'EPIPE', 'EAI_AGAIN']);

export function isTransientHttpStatus(status: number): boolean {
  return TRANSIENT_HTTP_STATUSES.has(status);
}

export function isTransientNetError(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | null)?.code;
  return typeof code === 'string' && TRANSIENT_NET_CODES.has(code);
}

export interface VtopSessionState {
  cookies: string[];
  csrf: string;
  createdAt: number;
  loginAction?: string;
}

export interface VtopInitResult {
  sessionId: string;
  captchaImage: string;
  expiresAt: number;
}

export interface VtopAuthResult {
  success: boolean;
  authorizedID?: string;
  studentId?: string;
  cookies?: string;
  csrf?: string;
  studentName?: string;
  error?: string;
  message?: string;
}

// In-memory server-side session cache for in-flight VTOP logins
export const sessionMap = new Map<string, VtopSessionState>();

export function _setMockVtopSession(sessionId: string, state: VtopSessionState): void {
  sessionMap.set(sessionId, state);
}

// Periodic cleanup of expired auth attempts (> 10 mins)
setInterval(() => {
  const now = Date.now();
  for (const [id, s] of sessionMap.entries()) {
    if (now - s.createdAt > 10 * 60 * 1000) {
      sessionMap.delete(id);
    }
  }
}, 60 * 1000).unref();

export function makeHttpsRequest(
  urlPath: string,
  options: {
    method?: string;
    headers?: Record<string, string>;
    timeoutMs?: number;
  } = {},
  postData: string | Buffer | null = null
): Promise<{
  statusCode: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
  rawBody: Buffer;
}> {
  return new Promise((resolve, reject) => {
    const targetUrl = new URL(urlPath, `https://${VTOP_HOST}/`);
    // Upstream redirects must never send university credentials or cookies to another host.
    if (targetUrl.protocol !== 'https:' || targetUrl.hostname !== VTOP_HOST || targetUrl.port || targetUrl.username || targetUrl.password) {
      reject(new Error('VTOP_REDIRECT_REJECTED'));
      return;
    }

    const headers: Record<string, string> = {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
      ...options.headers,
    };

    if (postData) {
      headers['Content-Length'] = String(Buffer.byteLength(postData));
    }

    const reqOptions: https.RequestOptions = {
      hostname: targetUrl.hostname,
      port: 443,
      path: targetUrl.pathname + targetUrl.search,
      method: options.method || 'GET',
      headers,
      agent: vtopHttpsAgent,
      rejectUnauthorized: true,
      timeout: options.timeoutMs || 10000,
    };

    const req = https.request(reqOptions, (res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > 4 * 1024 * 1024) req.destroy(new Error('UPSTREAM_RESPONSE_TOO_LARGE'));
        else chunks.push(chunk);
      });
      res.on('error', reject);
      res.on('aborted', () => reject(new Error('UPSTREAM_RESPONSE_ABORTED')));
      res.on('end', () => {
        clearTimeout(deadline);
        const rawBody = Buffer.concat(chunks);
        resolve({
          statusCode: res.statusCode || 200,
          headers: res.headers,
          body: rawBody.toString('utf-8'),
          rawBody,
        });
      });
    });

    const timeout = () => req.destroy(Object.assign(new Error('VTOP request timed out'), {code:'ETIMEDOUT'}));
    const deadline = setTimeout(timeout, options.timeoutMs || 10000);
    deadline.unref();
    req.on('timeout', timeout);
    req.once('close', () => clearTimeout(deadline));
    req.once('error', () => clearTimeout(deadline));

    req.on('error', (err) => reject(err));

    if (postData) {
      req.write(postData);
    }
    req.end();
  });
}

export function mergeCookies(existing: string[], setCookieHeader: string | string[] | undefined): string[] {
  if (!setCookieHeader) return existing;
  const headers = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader];
  const jar = [...existing];
  for (const h of headers) {
    const cookiePart = h.split(';')[0]?.trim();
    if (!cookiePart) continue;
    const name = cookiePart.split('=')[0]?.trim();
    if (!name) continue;
    const existingIdx = jar.findIndex((c) => c.startsWith(`${name}=`));
    const expires = h.match(/;\s*expires=([^;]+)/i)?.[1];
    const maxAge = h.match(/;\s*max-age=(-?\d+)\s*(?:;|$)/i)?.[1];
    if (maxAge !== undefined ? Number(maxAge) <= 0 : expires !== undefined && Date.parse(expires) <= Date.now()) {
      if (existingIdx >= 0) jar.splice(existingIdx, 1);
      continue;
    }
    if (existingIdx >= 0) {
      jar[existingIdx] = cookiePart;
    } else {
      jar.push(cookiePart);
    }
  }
  return jar;
}

export function inputValue(html: string, names: string[]): string | null {
  const allowed = new Set(names.map((n) => n.toLowerCase()));
  for (const tag of html.match(/<input\b[^>]*>/gi) || []) {
    const attributes = new Map<string, string>();
    for (const match of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
      attributes.set(match[1]!.toLowerCase(), match[2] ?? match[3] ?? match[4] ?? '');
    }
    if (names.some(n => [attributes.get('name'), attributes.get('id')].some(a => a?.toLowerCase() === n.toLowerCase()))) {
      return (attributes.get('value') || '').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"') || null;
    }
  }
  return null;
}

function extractCsrf(html: string): string | null {
  return inputValue(html, ['_csrf']);
}

function visibleMarkup(html:string) {
  return html.replace(/<!--[\s\S]*?-->|<(script|style|template)\b[^>]*>[\s\S]*?<\/\1>/gi,' ');
}

function studentLoginForm(html:string) {
  return (visibleMarkup(html).match(/<form\b[^>]*>[\s\S]*?<\/form>/gi) || []).find(form =>
    /<input\b[^>]*(?:name|id)\s*=\s*["']username["']/i.test(form) &&
    /<input\b[^>]*(?:name|id)\s*=\s*["']password["']/i.test(form));
}

/** Detect a real login page, not JavaScript or hidden error templates. */
export function isVtopLoginMarkup(html:string):boolean {
  const markup=visibleMarkup(html);
  if (extractAuthorizedIDX(markup) && extractCsrf(markup)) return false;
  const hasLoginForm = !!studentLoginForm(markup);
  if (!hasLoginForm && !/session\s*(?:has\s*)?expired/i.test(markup)) return false;
  const visible = visibleVtopResponse(markup);
  return (hasLoginForm && !!studentLoginForm(visible.html)) || /session\s*(?:has\s*)?expired/i.test(visible.text);
}

export function visibleVtopResponse(markup:string) {
  const window=new Window({settings:{disableJavaScriptEvaluation:true,disableJavaScriptFileLoading:true,disableCSSFileLoading:true,disableIframePageLoading:true,disableComputedStyleRendering:true}});
  try {
    const doc=new window.DOMParser().parseFromString(markup,'text/html');
    doc.querySelectorAll('[hidden], [aria-hidden="true"], .d-none, .modal:not(.show):not(.in), dialog:not([open])').forEach(element=>element.remove());
    doc.querySelectorAll('[style]').forEach(element=>{
      if (/display\s*:\s*none|visibility\s*:\s*hidden/i.test(element.getAttribute('style')||'')) element.remove();
    });
    return {html:doc.documentElement.outerHTML,text:doc.body.textContent};
  } finally {void window.happyDOM.close();}
}

function interactiveLoginForm(form:string) {
  return /\bg-recaptcha\b|\bname\s*=\s*["']gResponse["']/i.test(form) &&
    !/<input\b[^>]*(?:name|id)\s*=\s*["']captchaStr["']/i.test(form);
}

function vtopLoginFailure(html:string): VtopAuthResult | undefined {
  const form=studentLoginForm(html);
  if (form && interactiveLoginForm(form)) {
    return {success:false,error:'VTOP_INTERACTIVE_CHALLENGE',message:'VTOP requires an extra security check.'};
  }
  // Ignore hidden templates, closed modals, and status messages; they are not the response shown to the student.
  const text = (visibleVtopResponse(visibleMarkup(html)).text || '').replace(/\s+/g, ' ');
  if (/invalid\s*captcha|captcha\s*(?:is\s*)?(?:incorrect|invalid)/i.test(text)) {
    return {success:false,error:'INVALID_CAPTCHA',message:'VTOP rejected the CAPTCHA. Enter the characters from the new image.'};
  }
  if (/password\s*(?:(?:has|is)\s*)?expired/i.test(text)) {
    return {success:false,error:'PASSWORD_EXPIRED',message:'Your VTOP password expired. Change it on the official portal.'};
  }
  if (/invalid\s*(?:user\s*name|login\s*id|user\s*id|password|credentials|registration\s*(?:number|no\.?))|user\s*does\s*not\s*exist/i.test(text)) {
    return {success:false,error:'INVALID_CREDENTIALS',message:'VTOP rejected the username or password.'};
  }
}

/** The upstream supplies authorizedID/authorizedIDX; neither is the student's input. */
export function extractAuthorizedIDX(html: string): string | null {
  const studentAuthorizedId = inputValue(html, ['authorizedID', 'authorizedid']);
  if (studentAuthorizedId) return studentAuthorizedId;
  const idx = inputValue(html, ['authorizedIDX']);
  // authorizedIDX may be a boolean login marker rather than the identifier.
  if (!idx || /^(?:yes|no|true|false|0|1)$/i.test(idx)) return null;
  return idx;
}

/**
 * Step A: Initializes VTOP session, requests live CAPTCHA image, and caches ephemeral session.
 */
export class VtopLoginRateLimit extends Error {
  constructor(readonly retryAt:number) { super('VTOP_RATE_LIMITED'); }
}

function checkLoginAccess(response:Awaited<ReturnType<typeof makeHttpsRequest>>) {
  if (response.statusCode === 429) throw new VtopLoginRateLimit(retryAfterAt(response.headers['retry-after']));
  if (response.statusCode === 401 || response.statusCode === 403) throw new Error('VTOP_ACCESS_RESTRICTED');
}

type CaptchaStore = (id:string,state:VtopSessionState,expiresAt:number)=>Promise<void>;
export async function initVtopSession(store?: CaptchaStore): Promise<VtopInitResult> {
  return initVtopSessionAttempt(1, store);
}

async function makeHttpsGetWithRetry(
  urlPath: string,
  options: { headers?: Record<string, string>; timeoutMs?: number } = {}
) {
  const timeoutMs = options.timeoutMs || 10000;
  const deadline = Date.now() + timeoutMs;
  try {
    const res = await makeHttpsRequest(urlPath, options);
    if (!isTransientHttpStatus(res.statusCode) || deadline - Date.now() <= 350) return res;
  } catch (err) {
    if (!isTransientNetError(err) || deadline - Date.now() <= 350) throw err;
  }
  await new Promise((r) => setTimeout(r, 300));
  const remaining = deadline - Date.now();
  if (remaining <= 0) throw Object.assign(new Error('VTOP request timed out'), { code: 'ETIMEDOUT' });
  return makeHttpsRequest(urlPath, { ...options, timeoutMs: remaining });
}

async function initVtopSessionAttempt(attempt: number, store?: CaptchaStore): Promise<VtopInitResult> {
  let cookies: string[] = [];

  // Establish the university's ordinary login session before posting prelogin.
  // Preserve cookies on same-origin redirects; do not bypass access restrictions.
  let initialUrl = new URL('/vtop/login', `https://${VTOP_HOST}`);
  let r1 = await makeHttpsGetWithRetry(initialUrl.href);
  cookies = mergeCookies(cookies, r1.headers['set-cookie']);
  for (let redirects = 0; r1.statusCode >= 300 && r1.statusCode < 400 && r1.headers.location && redirects < 5; redirects++) {
    initialUrl = new URL(String(r1.headers.location), initialUrl);
    r1 = await makeHttpsGetWithRetry(initialUrl.href, {headers:{Cookie:cookies.join('; ')}});
    cookies = mergeCookies(cookies, r1.headers['set-cookie']);
  }
  checkLoginAccess(r1);
  if (r1.statusCode !== 200) throw new Error('VTOP_INITIAL_LOGIN_REJECTED');

  const csrf = extractCsrf(r1.body);
  if (!csrf) {
    if (attempt < 2) {
      await new Promise((r) => setTimeout(r, 400));
      return initVtopSessionAttempt(attempt + 1, store);
    }
    throw new Error('VTOP_INITIAL_CSRF_MISSING');
  }

  // 2. POST /vtop/prelogin/setup with _csrf & flag=VTOP
  const postData = new URLSearchParams({ _csrf: csrf, flag: 'VTOP' }).toString();
  const r2 = await makeHttpsRequest(
    '/vtop/prelogin/setup',
    {
      method: 'POST',
      headers: {
        Cookie: cookies.join('; '),
        'Content-Type': 'application/x-www-form-urlencoded',
        Referer: `https://${VTOP_HOST}/vtop/login`,
      },
    },
    postData
  );
  checkLoginAccess(r2);
  cookies = mergeCookies(cookies, r2.headers['set-cookie']);

  // 3. Follow redirect loop (302 -> /vtop/init/page -> 302 -> /vtop/login)
  let pageWithCaptcha = r2;
  // UniCC explicitly loads the login page after prelogin setup.
  if (r2.statusCode === 200 && !studentLoginForm(r2.body)) {
    pageWithCaptcha = await makeHttpsGetWithRetry('/vtop/login', {headers:{Cookie:cookies.join('; ')}});
    cookies = mergeCookies(cookies, pageWithCaptcha.headers['set-cookie']);
  }
  let redirectCount = 0;
  let currentUrl = new URL(pageWithCaptcha === r2 ? '/vtop/prelogin/setup' : '/vtop/login', `https://${VTOP_HOST}`);
  let nextUrl = pageWithCaptcha.headers.location ? String(pageWithCaptcha.headers.location) : undefined;

  while (nextUrl && redirectCount < 5) {
    redirectCount++;
    currentUrl = new URL(nextUrl, currentUrl);
    pageWithCaptcha = await makeHttpsGetWithRetry(currentUrl.href, {
      headers: {
        Cookie: cookies.join('; '),
        Referer: `https://${VTOP_HOST}/vtop/login`,
      },
    });
    cookies = mergeCookies(cookies, pageWithCaptcha.headers['set-cookie']);
    nextUrl = pageWithCaptcha.headers.location ? String(pageWithCaptcha.headers.location) : undefined;
  }

  checkLoginAccess(pageWithCaptcha);
  if (nextUrl || pageWithCaptcha.statusCode !== 200) throw new Error('VTOP_LOGIN_PAGE_REJECTED');
  const studentForm = studentLoginForm(pageWithCaptcha.body);
  if (!studentForm) throw new Error('VTOP_STUDENT_FORM_UNRECOGNIZED');
  if (interactiveLoginForm(studentForm)) {
    throw new Error('VTOP_INTERACTIVE_CHALLENGE_UNSUPPORTED: Complete this challenge on the official university portal.');
  }
  const action = studentForm.match(/<form\b[^>]*action=["']([^"']+)["']/i)?.[1] || '/vtop/login';
  const loginUrl = new URL(action, `https://${VTOP_HOST}/vtop/login`);
  if (loginUrl.origin !== `https://${VTOP_HOST}` || loginUrl.pathname !== '/vtop/login') throw new Error('VTOP_STUDENT_FORM_ACTION_REJECTED');

  // 4. Extract live CAPTCHA image and form CSRF token
  const captchaImgMatch =
    studentForm.match(/src=["'](data:image\/[^"']+)["']/i) ||
    pageWithCaptcha.body.match(/<img[^>]+src=["']([^"']+)["'][^>]*id=["']captchaImage["']/i) ||
    pageWithCaptcha.body.match(/<img[^>]+src=["']([^"']+)["'][^>]*button-addon2/i) ||
    pageWithCaptcha.body.match(/id=["']captchaBlock["'][\s\S]*?<img[^>]+src=["']([^"']+)["']/i);

  if (!captchaImgMatch || !captchaImgMatch[1]) {
    if (attempt < 2) {
      await new Promise((r) => setTimeout(r, 400));
      return initVtopSessionAttempt(attempt + 1, store);
    }
    throw new Error('VTOP_CAPTCHA_IMAGE_MISSING');
  }

  let captchaImage = captchaImgMatch[1];
  if (!captchaImage.startsWith('data:image')) {
    const imgUrl = captchaImage.startsWith('http')
      ? captchaImage
      : `https://${VTOP_HOST}${captchaImage.startsWith('/') ? '' : '/vtop/'}${captchaImage}`;

    const imgRes = await makeHttpsGetWithRetry(imgUrl, {
      headers: {
        Cookie: cookies.join('; '),
        Referer: `https://${VTOP_HOST}/vtop/login`,
      },
    });
    if (imgRes.statusCode !== 200) throw new Error('VTOP_CAPTCHA_IMAGE_UNAVAILABLE');
    cookies = mergeCookies(cookies, imgRes.headers['set-cookie']);
    const imageType = imgRes.rawBody.subarray(0,4).equals(Buffer.from([137,80,78,71])) ? 'png' : 'jpeg';
    captchaImage = `data:image/${imageType};base64,${imgRes.rawBody.toString('base64')}`;
  }

  const finalCsrf = extractCsrf(studentForm);
  if (!finalCsrf) throw new Error('VTOP_STUDENT_FORM_CSRF_MISSING');
  const sessionId = crypto.randomUUID();
  const createdAt = Date.now();
  const expiresAt = createdAt + 10 * 60 * 1000;

  const state = {
    cookies,
    csrf: finalCsrf,
    createdAt,
    loginAction: loginUrl.pathname + loginUrl.search,
  };
  if (store) {
    try { await store(sessionId, state, expiresAt); }
    catch { throw new Error('VTOP_CHALLENGE_STORAGE_FAILED'); }
  } else sessionMap.set(sessionId, state);

  return {
    sessionId,
    captchaImage,
    expiresAt,
  };
}

/**
 * Step B: Submits student credentials + user-solved CAPTCHA to VTOP.
 * ZERO password storage: password processed in-memory and discarded immediately.
 */
export async function authenticateVtop(
  sessionId: string,
  username: string,
  password: string,
  captchaStr: string,
  takeAttempt?: (id:string)=>Promise<VtopSessionState | undefined>,
  retryCaptcha?: () => Promise<{sessionId:string; captcha:string}>
): Promise<VtopAuthResult> {
  const cached = takeAttempt ? await takeAttempt(sessionId) : sessionMap.get(sessionId);
  if (!takeAttempt) sessionMap.delete(sessionId);
  if (!cached || Date.now() - cached.createdAt > 10 * 60 * 1000) {
    return {
      success: false,
      error: 'SESSION_EXPIRED',
      message: 'VTOP login session expired. Please refresh the CAPTCHA and try again.',
    };
  }

  let currentCookies = [...cached.cookies];
  const postData = new URLSearchParams({
    _csrf: cached.csrf,
    username: username.trim(),
    password, // Passwords are exact; whitespace may be meaningful.
    captchaStr: captchaStr.trim(),
  }).toString();

  try {
    const loginRes = await makeHttpsRequest(
      cached.loginAction || '/vtop/login',
      {
        method: 'POST',
        headers: {
          Cookie: currentCookies.join('; '),
          'Content-Type': 'application/x-www-form-urlencoded',
          Referer: `https://${VTOP_HOST}/vtop/login`,
        },
      },
      postData
    );
    currentCookies = mergeCookies(currentCookies, loginRes.headers['set-cookie']);

    const visitedHtml: string[] = [loginRes.body];
    let destPage = loginRes;
    let destination = new URL(cached.loginAction || '/vtop/login', `https://${VTOP_HOST}`);
    let visitedLoginAgain = false;
    for (let redirects = 0; redirects < 6; redirects++) {
      if (![301, 302, 303, 307, 308].includes(destPage.statusCode)) break;
      const next = destPage.headers.location;
      if (typeof next !== 'string') break;
      const previousUrl = destination.href;
      destination = new URL(next, previousUrl);
      visitedLoginAgain = /^\/vtop\/login(?:\/|$)/i.test(destination.pathname);
      destPage = await makeHttpsRequest(destination.href, {
        headers: { Cookie: currentCookies.join('; '), Referer: previousUrl },
      });
      currentCookies = mergeCookies(currentCookies, destPage.headers['set-cookie']);
      visitedHtml.push(destPage.body);
    }

    if (destPage.statusCode === 429) {
      return {success:false,error:'VTOP_RATE_LIMITED',message:'VTOP is limiting sign-in requests. Try again later.'};
    }
    const pageHtml = visitedHtml.join('\n');
    const failure = vtopLoginFailure(pageHtml);
    if (failure) {
      // Only one automatic retry after attended sign-in; never retry credentials, denial,
      // rate limits or extra security challenges. The replacement is consumed
      // in this request and never exposed as a second browser login token.
      if (failure.error === 'INVALID_CAPTCHA' && retryCaptcha && destPage.statusCode < 400) {
        try {
          const retry = await retryCaptcha();
          const result = await authenticateVtop(retry.sessionId, username, password, retry.captcha);
          if(process.env.VERCEL==='1')console.info(JSON.stringify({event:'vtop_captcha_retry',outcome:result.success?'verified':'rejected',reason:result.success?undefined:result.error}));
          return result;
        } catch (error) {
          if(process.env.VERCEL==='1')console.info(JSON.stringify({event:'vtop_captcha_retry',outcome:'manual_required',reason:error instanceof VtopLoginRateLimit?'rate_limited':'challenge_not_recognized_or_unavailable'}));
          if (error instanceof VtopLoginRateLimit) return {success:false,error:'VTOP_RATE_LIMITED',message:'VTOP is limiting sign-in requests. Try again later.'};
          return failure;
        }
      }
      return failure;
    }
    if (visitedLoginAgain || destPage.statusCode === 401 || destPage.statusCode === 403) {
      return { success:false,error:'AUTH_FAILED',message:'VTOP did not complete this sign-in. Use the new CAPTCHA and try again.' };
    }
    if (destPage.statusCode >= 500) {
      return { success:false,error:'UPSTREAM_ERROR',message:'VTOP could not process sign-in right now. Try again later.' };
    }
    if (destPage.statusCode >= 300) {
      return { success:false,error:'AUTH_RESPONSE_UNRECOGNIZED',message:'VTOP returned an unexpected sign-in response. Try again.' };
    }

    // The authenticated landing page already contains the session fields in the
    // UniCC flow. Do not repeat a protected-page request when it is conclusive.
    const authenticatedPage = (html: string) => !studentLoginForm(html) &&
      !!extractAuthorizedIDX(html) && !!extractCsrf(html) &&
      /student\s*(?:dashboard|profile)|sign\s*out|log\s*out/i.test(html);
    let verified = destPage;
    if (!authenticatedPage(destPage.body)) {
      verified = await makeHttpsRequest('/vtop/open/page', {
        headers: { Cookie: currentCookies.join('; '), Referer: `https://${VTOP_HOST}/vtop/login` },
      });
      currentCookies = mergeCookies(currentCookies, verified.headers['set-cookie']);
      // A successful HTTP response may be an application shell rather than the
      // authenticated student page. Check the second official page only when
      // the first response is inconclusive, never on a visible sign-in or denial.
      const visible = verified.statusCode === 200 ? visibleVtopResponse(verified.body).text : '';
      const inconclusiveShell = verified.statusCode === 200 &&
        !authenticatedPage(verified.body) &&
        !studentLoginForm(verified.body) &&
        !vtopLoginFailure(verified.body) &&
        !/access\s*(?:is\s*)?denied|not\s*authorized|unauthorized|forbidden|session\s*(?:has\s*)?expired|security\s*check/i.test(visible);
      if ([404,405].includes(verified.statusCode) || inconclusiveShell) {
        verified = await makeHttpsRequest('/vtop/content', {headers:{Cookie:currentCookies.join('; '),Referer:`https://${VTOP_HOST}/vtop/login`}});
        currentCookies = mergeCookies(currentCookies, verified.headers['set-cookie']);
      }
    }
    const location = String(verified.headers.location || '');
    const protectedHtml = verified.body;
    const looksLikeLogin = !!studentLoginForm(protectedHtml);
    const protectedMarker = /authorizedID(?:X)?|student\s*(?:dashboard|profile)|sign\s*out|log\s*out/i.test(protectedHtml);
    if (verified.statusCode !== 200 || /\/vtop\/login/i.test(location) || looksLikeLogin || !protectedMarker) {
      return vtopLoginFailure(protectedHtml) ?? { success:false,error:'PROTECTED_RESOURCE_REJECTED',message:'VTOP did not confirm your session. Use the new CAPTCHA and try again.' };
    }

    // Do not confuse the student registration ID with VTOP's authorized session field.
    // The latter is required for examination POSTs.
    const authorizedID = extractAuthorizedIDX(protectedHtml);
    if (!authorizedID) {
      return { success: false, error: 'AUTH_RESPONSE_UNRECOGNIZED', message: 'VTOP did not confirm the identity for this sign-in.' };
    }
    const newCsrf = extractCsrf(protectedHtml);
    if (!newCsrf) return {success:false,error:'AUTH_RESPONSE_UNRECOGNIZED',message:'VTOP did not confirm this sign-in session.'};

    // Extract student name if present
    let studentName: string | undefined;
    const nameMatch =
      pageHtml.match(/id=["']page-wrapper["'][\s\S]*?<h[1-4][^>]*>([^<]+)<\/h[1-4]>/i) ||
      pageHtml.match(/class=["'][^"']*user-profile[^"']*["'][\s\S]*?<span>([^<]+)<\/span>/i) ||
      pageHtml.match(/Welcome\s+([A-Za-z\s]+)/i);

    if (nameMatch && nameMatch[1]) {
      studentName = nameMatch[1].trim();
    }

    return {
      success: true,
      authorizedID,
      studentId: username.trim().toUpperCase(),
      cookies: currentCookies.join('; '),
      csrf: newCsrf,
      studentName,
    };
  } catch (err: any) {
    const detail = String(err?.code || err?.message || '');
    const category = /VTOP_REDIRECT_REJECTED/i.test(detail) ? 'UPSTREAM_REDIRECT_REJECTED'
      : /CERT|TLS|SSL|UNABLE_TO_VERIFY/i.test(detail) ? 'TLS_VERIFICATION_ERROR'
      : /TIMEOUT|ETIMEDOUT/i.test(detail) ? 'UPSTREAM_TIMEOUT'
      : 'UPSTREAM_ERROR';
    return {
      success: false,
      error: category,
      message: 'VTOP connection failed during authentication. Please retry using the official portal if the problem persists.',
    };
  }
}
