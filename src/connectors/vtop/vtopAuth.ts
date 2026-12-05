import https from 'node:https';
import tls from 'node:tls';
import crypto from 'node:crypto';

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

    const timeoutMs = Number.isFinite(options.timeoutMs) && (options.timeoutMs as number) > 0
      ? (options.timeoutMs as number)
      : 10000;

    const reqOptions: https.RequestOptions = {
      hostname: targetUrl.hostname,
      port: 443,
      path: targetUrl.pathname + targetUrl.search,
      method: options.method || 'GET',
      headers,
      ca: VTOP_CA_BUNDLE,
      rejectUnauthorized: true,
      timeout: timeoutMs,
    };

    let settled = false;
    let deadlineTimer: ReturnType<typeof setTimeout> | undefined;
    const finishResolve = (value: {
      statusCode: number;
      headers: Record<string, string | string[] | undefined>;
      body: string;
      rawBody: Buffer;
    }) => {
      if (settled) return;
      settled = true;
      if (deadlineTimer) clearTimeout(deadlineTimer);
      resolve(value);
    };
    const finishReject = (err: Error) => {
      if (settled) return;
      settled = true;
      if (deadlineTimer) clearTimeout(deadlineTimer);
      reject(err);
    };

    const req = https.request(reqOptions, (res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > 4 * 1024 * 1024) {
          const err = new Error('UPSTREAM_RESPONSE_TOO_LARGE');
          req.destroy(err);
          finishReject(err);
        } else {
          chunks.push(chunk);
        }
      });
      res.on('error', (err) => finishReject(err instanceof Error ? err : new Error(String(err))));
      res.on('aborted', () => finishReject(new Error('UPSTREAM_RESPONSE_ABORTED')));
      res.on('end', () => {
        const rawBody = Buffer.concat(chunks);
        finishResolve({
          statusCode: res.statusCode || 200,
          headers: res.headers,
          body: rawBody.toString('utf-8'),
          rawBody,
        });
      });
    });

    deadlineTimer = setTimeout(() => {
      const err = new Error(`Upstream request to ${targetUrl.hostname} timed out after ${timeoutMs}ms`);
      req.destroy(err);
      finishReject(err);
    }, timeoutMs);

    req.on('timeout', () => {
      const err = new Error(`Upstream request to ${targetUrl.hostname} timed out after ${timeoutMs}ms`);
      req.destroy(err);
      finishReject(err);
    });

    req.on('error', (err) => finishReject(err instanceof Error ? err : new Error(String(err))));

    if (postData) {
      req.write(postData);
    }
    req.end();
  });
}

export function mergeCookies(existing: string[], setCookieHeader: string | string[] | undefined): string[] {
  const jar = existing.map((c) => c.trim()).filter(Boolean);
  if (!setCookieHeader) return jar;
  const headers = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader];
  for (const h of headers) {
    const parts = h.split(';');
    const cookiePart = parts[0]?.trim();
    if (!cookiePart) continue;
    const eqIdx = cookiePart.indexOf('=');
    const name = (eqIdx >= 0 ? cookiePart.slice(0, eqIdx) : cookiePart).trim();
    if (!name) continue;
    const existingIdx = jar.findIndex((c) => {
      const idx = c.indexOf('=');
      return (idx >= 0 ? c.slice(0, idx) : c).trim() === name;
    });
    let shouldDelete = false;
    let hasMaxAge = false;
    let hasExpiredExpires = false;
    for (const attr of parts.slice(1)) {
      const trimmedAttr = attr.trim();
      const maxAgeMatch = trimmedAttr.match(/^max-age\s*=\s*(.+)$/i);
      if (maxAgeMatch) {
        const val = maxAgeMatch[1]!.trim().replace(/^["']|["']$/g, '');
        if (/^[+-]?\d+(?:\.\d+)?$/.test(val)) {
          hasMaxAge = true;
          if (Number(val) <= 0) shouldDelete = true;
        }
      }
      const expiresMatch = trimmedAttr.match(/^expires\s*=\s*(.+)$/i);
      if (expiresMatch) {
        const exp = Date.parse(expiresMatch[1]!.trim());
        if (Number.isFinite(exp) && exp <= Date.now()) hasExpiredExpires = true;
      }
    }
    if (!hasMaxAge && hasExpiredExpires) shouldDelete = true;
    if (shouldDelete) {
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

export function visibleMarkup(html: string): string {
  return html.replace(/<!--[\s\S]*?-->|<(script|style|template)\b(?:"[^"]*"|'[^']*'|[^>"'])*>[\s\S]*?<\/\1\s*>/gi, ' ');
}

function decodeHtmlEntities(value: string): string {
  return value.replace(/&(amp|lt|gt|quot|apos|#x[0-9a-f]+|#\d+);/gi, (full, entity: string) => {
    if (entity.startsWith('#')) {
      const code = entity[1]?.toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
      return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full;
    }
    return ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" } as Record<string, string>)[entity.toLowerCase()] ?? full;
  });
}

export function inputValue(html: string, names: string[]): string | null {
  const cleanHtml = visibleMarkup(html);
  const targetNames = names.map((n) => n.toLowerCase());
  for (const tag of cleanHtml.match(/<input\b(?:"[^"]*"|'[^']*'|[^>"'])*>/gi) || []) {
    const attributes = new Map<string, string>();
    for (const match of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+))/g)) {
      attributes.set(match[1]!.toLowerCase(), match[2] ?? match[3] ?? match[4] ?? '');
    }
    if (targetNames.some((n) => [attributes.get('name'), attributes.get('id')].some((a) => a?.toLowerCase() === n))) {
      const rawValue = attributes.get('value');
      if (rawValue !== undefined) {
        const decoded = decodeHtmlEntities(rawValue);
        if (decoded) return decoded;
      }
    }
  }
  return null;
}

function extractCsrf(html: string): string | null {
  return inputValue(html, ['_csrf']);
}

function studentLoginForm(html:string) {
  return (visibleMarkup(html).match(/<form\b(?:"[^"]*"|'[^']*'|[^>"'])*>[\s\S]*?<\/form\s*>/gi) || []).find(form =>
    /<input\b(?:"[^"]*"|'[^']*'|[^>"'])*\b(?:name|id)\s*=\s*["']username["']/i.test(form) &&
    /<input\b(?:"[^"]*"|'[^']*'|[^>"'])*\b(?:name|id)\s*=\s*["']password["']/i.test(form));
}

function interactiveLoginForm(form:string) {
  const clean = visibleMarkup(form);
  if (/\b(?:g-recaptcha(?:-response)?|h-captcha(?:-response)?|cf-turnstile(?:-response)?)\b/i.test(clean)) {
    return true;
  }
  if (/\b(?:name|id)\s*=\s*["'](?:gResponse|g-recaptcha-response|h-captcha-response|cf-turnstile-response)["']/i.test(clean)) {
    return true;
  }
  if (/<input\b(?:"[^"]*"|'[^']*'|[^>"'])*\b(?:(?:name|id)\s*=\s*["'][^"']*\bt?otp[^"']*["']|autocomplete\s*=\s*["']one-time-code["'])/i.test(clean)) {
    return true;
  }
  return false;
}

function vtopLoginFailure(html:string): VtopAuthResult | undefined {
  const form=studentLoginForm(html);
  if (form && interactiveLoginForm(form)) {
    return {success:false,error:'VTOP_INTERACTIVE_CHALLENGE',message:'VTOP requires an extra security check.'};
  }
  const text=visibleMarkup(html).replace(/<[^>]*>|&nbsp;|&#160;/gi,' ').replace(/\s+/g,' ');
  if (/invalid\s*captcha|captcha\s*(?:is\s*)?(?:incorrect|invalid)/i.test(text)) {
    return {success:false,error:'INVALID_CAPTCHA',message:'VTOP rejected the CAPTCHA. Enter the characters from the new image.'};
  }
  if (/password\s*(?:(?:has|is)\s*)?expired/i.test(text)) {
    return {success:false,error:'PASSWORD_EXPIRED',message:'Your VTOP password expired. Change it on the official portal.'};
  }
  if (/invalid\s*(?:user\s*name|login\s*id|user\s*id|password|credentials|registration\s*(?:number|no\.?))|user\s*does\s*not\s*exist/i.test(text)) {
    return {success:false,error:'INVALID_CREDENTIALS',message:'VTOP rejected the username or password.'};
  }
  if (/\bpassword\b[^.!?\n]{0,120}\bmonths?\b|\b\d+\s*months?\b[^.!?\n]{0,120}\bpassword\b/i.test(text)) {
    return {success:false,error:'PASSWORD_EXPIRED',message:'Your VTOP password expired. Change it on the official portal.'};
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
type CaptchaStore = (id:string,state:VtopSessionState,expiresAt:number)=>Promise<void>;
export async function initVtopSession(store?: CaptchaStore): Promise<VtopInitResult> {
  return initVtopSessionAttempt(1, store);
}

async function initVtopSessionAttempt(attempt: number, store?: CaptchaStore): Promise<VtopInitResult> {
  let cookies: string[] = [];

  // 1. GET /vtop/login to obtain initial session cookies and initial CSRF
  const r1 = await makeHttpsRequest('/vtop/login');
  cookies = mergeCookies(cookies, r1.headers['set-cookie']);

  const csrf = extractCsrf(r1.body);
  if (!csrf) {
    if (attempt < 2) {
      await new Promise((r) => setTimeout(r, 400));
      return initVtopSessionAttempt(attempt + 1, store);
    }
    throw new Error('Unable to extract initial CSRF token from /vtop/login');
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
  cookies = mergeCookies(cookies, r2.headers['set-cookie']);

  // 3. Follow redirect loop (302 -> /vtop/init/page -> 302 -> /vtop/login)
  let currentUrl = new URL('/vtop/prelogin/setup', `https://${VTOP_HOST}/`);
  let pageWithCaptcha = r2;
  let redirectCount = 0;

  while ([301, 302, 303, 307, 308].includes(pageWithCaptcha.statusCode) && redirectCount < 5) {
    const loc = pageWithCaptcha.headers.location;
    if (typeof loc !== 'string' || !loc.trim()) break;
    redirectCount++;
    const previousUrl = currentUrl.href;
    currentUrl = new URL(loc, previousUrl);
    pageWithCaptcha = await makeHttpsRequest(currentUrl.href, {
      headers: {
        Cookie: cookies.join('; '),
        Referer: previousUrl,
      },
    });
    cookies = mergeCookies(cookies, pageWithCaptcha.headers['set-cookie']);
  }

  if ([301, 302, 303, 307, 308].includes(pageWithCaptcha.statusCode) || pageWithCaptcha.statusCode !== 200) {
    throw new Error('VTOP_LOGIN_PAGE_REJECTED');
  }
  const studentForm = studentLoginForm(pageWithCaptcha.body);
  if (!studentForm) throw new Error('VTOP_STUDENT_FORM_UNRECOGNIZED');
  if (interactiveLoginForm(studentForm)) {
    throw new Error('VTOP_INTERACTIVE_CHALLENGE_UNSUPPORTED: Complete this challenge on the official university portal.');
  }
  const action = studentForm.match(/<form\b(?:"[^"]*"|'[^']*'|[^>"'])*\baction\s*=\s*["']([^"']+)["']/i)?.[1] || '/vtop/login';
  const loginUrl = new URL(decodeHtmlEntities(action), currentUrl.href);
  if (loginUrl.origin !== `https://${VTOP_HOST}` || loginUrl.pathname !== '/vtop/login') throw new Error('VTOP_STUDENT_FORM_ACTION_REJECTED');

  // 4. Extract live CAPTCHA image and form CSRF token
  const visiblePage = visibleMarkup(pageWithCaptcha.body);
  const captchaImgMatch =
    studentForm.match(/src=["'](data:image\/[^"']+)["']/i) ||
    visiblePage.match(/<img\b(?:"[^"]*"|'[^']*'|[^>"'])*\bsrc=["']([^"']+)["'](?:"[^"]*"|'[^']*'|[^>"'])*\bid=["']captchaImage["']/i) ||
    visiblePage.match(/<img\b(?:"[^"]*"|'[^']*'|[^>"'])*\bid=["']captchaImage["'](?:"[^"]*"|'[^']*'|[^>"'])*\bsrc=["']([^"']+)["']/i) ||
    visiblePage.match(/<img\b(?:"[^"]*"|'[^']*'|[^>"'])*\bsrc=["']([^"']+)["'](?:"[^"]*"|'[^']*'|[^>"'])*button-addon2/i) ||
    visiblePage.match(/id=["']captchaBlock["'][\s\S]*?<img\b(?:"[^"]*"|'[^']*'|[^>"'])*\bsrc=["']([^"']+)["']/i);

  if (!captchaImgMatch || !captchaImgMatch[1]) {
    if (attempt < 2) {
      await new Promise((r) => setTimeout(r, 400));
      return initVtopSessionAttempt(attempt + 1, store);
    }
    throw new Error('VTOP CAPTCHA image element not found in login response');
  }

  let captchaImage = decodeHtmlEntities(captchaImgMatch[1].trim());
  if (!captchaImage.startsWith('data:image')) {
    const imgUrl = new URL(captchaImage, currentUrl.href).href;

    const imgRes = await makeHttpsRequest(imgUrl, {
      headers: {
        Cookie: cookies.join('; '),
        Referer: currentUrl.href,
      },
    });
    cookies = mergeCookies(cookies, imgRes.headers['set-cookie']);
    const rawContentType = imgRes.headers['content-type'] ?? imgRes.headers['Content-Type'];
    const contentTypeStr = Array.isArray(rawContentType) ? rawContentType[0] : rawContentType;
    const mimeType = typeof contentTypeStr === 'string' ? contentTypeStr.split(';')[0]!.trim().toLowerCase() : '';
    if (
      imgRes.statusCode !== 200 ||
      !mimeType.startsWith('image/') ||
      !/^image\/[a-z0-9.+-]+$/i.test(mimeType) ||
      mimeType === 'image/svg+xml' ||
      imgRes.rawBody.length === 0
    ) {
      throw new Error('VTOP_CAPTCHA_IMAGE_INVALID');
    }
    captchaImage = `data:${mimeType};base64,${imgRes.rawBody.toString('base64')}`;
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
  if (store) await store(sessionId, state, expiresAt);
  else sessionMap.set(sessionId, state);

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
  takeAttempt?: (id:string)=>Promise<VtopSessionState | undefined>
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
      if (redirects === 0 && (destPage.statusCode === 307 || destPage.statusCode === 308)) {
        return {
          success: false,
          error: 'AUTH_RESPONSE_UNRECOGNIZED',
          message: 'VTOP requested an unsupported login redirect. Try again.',
        };
      }
      const next = destPage.headers.location;
      if (typeof next !== 'string' || !next.trim()) break;
      const previousUrl = destination.href;
      destination = new URL(next, previousUrl);
      if (/^\/vtop\/login(?:\/|$)/i.test(destination.pathname)) {
        visitedLoginAgain = true;
      }
      destPage = await makeHttpsRequest(destination.href, {
        headers: { Cookie: currentCookies.join('; '), Referer: previousUrl },
      });
      currentCookies = mergeCookies(currentCookies, destPage.headers['set-cookie']);
      visitedHtml.push(destPage.body);
    }

    const pageHtml = visitedHtml.join('\n');
    const failure = vtopLoginFailure(pageHtml);
    if (failure) return failure;
    if (visitedLoginAgain || destPage.statusCode === 401 || destPage.statusCode === 403) {
      return { success:false,error:'AUTH_FAILED',message:'VTOP did not complete this sign-in. Use the new CAPTCHA and try again.' };
    }
    if (destPage.statusCode === 429 || destPage.statusCode >= 500) {
      return { success:false,error:'UPSTREAM_ERROR',message:'VTOP could not process sign-in right now. Try again later.' };
    }
    if (destPage.statusCode >= 300) {
      return { success:false,error:'AUTH_RESPONSE_UNRECOGNIZED',message:'VTOP returned an unexpected sign-in response. Try again.' };
    }

    // Require independent confirmation from a protected VTOP resource.
    // Redirects or public login HTML must not count as successful authentication.
    const verified = await makeHttpsRequest('/vtop/content', {
      headers: { Cookie: currentCookies.join('; '), Referer: `https://${VTOP_HOST}/vtop/login` },
    });
    currentCookies = mergeCookies(currentCookies, verified.headers['set-cookie']);
    const location = String(verified.headers.location || '');
    const protectedHtml = verified.body;
    const cleanProtected = visibleMarkup(protectedHtml);
    const looksLikeLogin = !!studentLoginForm(protectedHtml);
    const protectedMarker = /authorizedID(?:X)?|student\s*(?:dashboard|profile)|sign\s*out|log\s*out/i.test(cleanProtected);
    if (verified.statusCode !== 200 || /\/vtop\/login/i.test(location) || looksLikeLogin || !protectedMarker) {
      return vtopLoginFailure(protectedHtml) ?? { success:false,error:'PROTECTED_RESOURCE_REJECTED',message:'VTOP did not confirm your session. Use the new CAPTCHA and try again.' };
    }

    // Do not confuse the student registration ID with VTOP's authorized session field.
    // The latter is required for examination POSTs.
    const authorizedID = extractAuthorizedIDX(protectedHtml);
    if (!authorizedID) {
      return { success: false, error: 'AUTH_RESPONSE_UNRECOGNIZED', message: 'VTOP authenticated page did not contain an authorizedID form value.' };
    }
    const newCsrf = extractCsrf(protectedHtml);
    if (!newCsrf) return {success:false,error:'AUTH_RESPONSE_UNRECOGNIZED',message:'VTOP protected response did not supply a CSRF token.'};

    // Extract student name if present from verified protectedHtml only
    let studentName: string | undefined;
    const nameMatch =
      cleanProtected.match(/id=["']page-wrapper["'][\s\S]*?<h[1-4][^>]*>([^<]+)<\/h[1-4]>/i) ||
      cleanProtected.match(/class=["'][^"']*user-profile[^"']*["'][\s\S]*?<span>([^<]+)<\/span>/i) ||
      cleanProtected.match(/Welcome\s+([A-Za-z][A-Za-z\s.'-]{0,80})/i);

    if (nameMatch && nameMatch[1]) {
      const parsedName = decodeHtmlEntities(nameMatch[1]).trim();
      if (parsedName) studentName = parsedName;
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
      : /TIMEOUT|ETIMEDOUT|timed\s*out/i.test(detail) ? 'UPSTREAM_TIMEOUT'
      : 'UPSTREAM_ERROR';
    return {
      success: false,
      error: category,
      message: 'VTOP connection failed during authentication. Please retry using the official portal if the problem persists.',
    };
  }
}
