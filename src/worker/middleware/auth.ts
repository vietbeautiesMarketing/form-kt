import type { Context, Next } from 'hono';
import type { AuthUser, UserRole } from '../../shared/schema';
import { USER_ROLES } from '../../shared/schema';
import type { AppVariables, Env } from '../types';

const SESSION_COOKIE_NAME = 'miyako_session';
const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 ngày
const GOOGLE_CERTS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const JWKS_TTL_MS = 10 * 60 * 1000;

interface JwkKey extends JsonWebKey {
  kid?: string;
  alg?: string;
}

interface GoogleJwtHeader {
  kid?: string;
  alg?: string;
}

interface GoogleJwtPayload {
  aud?: string;
  iss?: string;
  exp?: number;
  email?: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
}

interface SessionPayload {
  email: string;
  name: string;
  picture?: string;
  exp: number;
}

let cachedGoogleKeys: { keys: JwkKey[]; fetchedAt: number } | null = null;

function base64UrlToBytes(input: string): Uint8Array {
  const padded = input
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(Math.ceil(input.length / 4) * 4, '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeJwtPart<T>(part: string): T {
  const text = new TextDecoder().decode(base64UrlToBytes(part));
  return JSON.parse(text) as T;
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const maxLen = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < maxLen; i++) {
    const ca = i < a.length ? a.charCodeAt(i) : 0;
    const cb = i < b.length ? b.charCodeAt(i) : 0;
    diff |= ca ^ cb;
  }
  return diff === 0;
}

async function getGoogleJwks(forceRefresh = false): Promise<JwkKey[]> {
  const now = Date.now();
  if (!forceRefresh && cachedGoogleKeys && now - cachedGoogleKeys.fetchedAt < JWKS_TTL_MS) {
    return cachedGoogleKeys.keys;
  }

  const res = await fetch(GOOGLE_CERTS_URL);
  if (!res.ok) {
    throw new Error(`Không thể tải chứng chỉ xác thực Google (${res.status})`);
  }
  const data = (await res.json()) as { keys?: JwkKey[] };
  const keys = Array.isArray(data.keys) ? data.keys : [];
  cachedGoogleKeys = { keys, fetchedAt: now };
  return keys;
}

export async function verifyGoogleIdToken(
  idToken: string,
  expectedClientId: string
): Promise<{ email: string; name: string; picture: string }> {
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new Error('Google ID Token không đúng định dạng');
  }

  const [headerPart, payloadPart, signaturePart] = parts;
  const header = decodeJwtPart<GoogleJwtHeader>(headerPart);
  const payload = decodeJwtPart<GoogleJwtPayload>(payloadPart);

  if (header.alg !== 'RS256') {
    throw new Error('Thuật toán token Google không hợp lệ');
  }

  if (payload.aud !== expectedClientId) {
    throw new Error('Google Client ID không khớp');
  }

  if (payload.iss !== 'https://accounts.google.com' && payload.iss !== 'accounts.google.com') {
    throw new Error('Nguồn cấp token Google không hợp lệ');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (!payload.exp || payload.exp < nowSec) {
    throw new Error('Phiên đăng nhập Google đã hết hạn');
  }

  if (!payload.email_verified || !payload.email) {
    throw new Error('Tài khoản Google chưa xác thực email');
  }

  let keys = await getGoogleJwks();
  let jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) {
    keys = await getGoogleJwks(true);
    jwk = keys.find((k) => k.kid === header.kid);
  }
  if (!jwk) {
    throw new Error('Không tìm thấy khóa công khai của Google');
  }

  const cryptoKey = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  );

  const signingInput = new TextEncoder().encode(`${headerPart}.${payloadPart}`);
  const signature = base64UrlToBytes(signaturePart);
  const valid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    signature,
    signingInput
  );

  if (!valid) {
    throw new Error('Chữ ký Google Token không hợp lệ');
  }

  const email = payload.email.trim().toLowerCase();
  return {
    email,
    name: (payload.name || email).trim(),
    picture: (payload.picture || '').trim(),
  };
}

function getSessionSecret(env: Env): string {
  const s = (env.SESSION_SECRET ?? '').trim();
  if (s) return s;
  const fallback = (env.TELEGRAM_BOT_TOKEN ?? '').trim() || (env.GOOGLE_CLIENT_ID ?? '').trim();
  if (fallback) return fallback;
  if (env.ENVIRONMENT === 'development') return 'miyako-dev-secret';
  throw new Error('Chưa cấu hình SESSION_SECRET');
}

async function signHmac(data: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data));
  return bytesToBase64Url(new Uint8Array(sig));
}

function parseCookies(headerValue: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!headerValue) return result;
  for (const part of headerValue.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) result[key] = val;
  }
  return result;
}

export async function createSessionCookie(
  env: Env,
  user: { email: string; name: string; picture?: string },
  isHttps: boolean
): Promise<string> {
  const secret = getSessionSecret(env);
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS;
  const payloadObj: SessionPayload = {
    email: user.email.toLowerCase(),
    name: user.name,
    picture: user.picture || '',
    exp,
  };
  const payloadB64 = bytesToBase64Url(new TextEncoder().encode(JSON.stringify(payloadObj)));
  const sig = await signHmac(payloadB64, secret);
  const attrs = [
    `${SESSION_COOKIE_NAME}=${payloadB64}.${sig}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${SESSION_TTL_SECONDS}`,
  ];
  if (isHttps) attrs.push('Secure');
  return attrs.join('; ');
}

export function clearSessionCookie(isHttps: boolean): string {
  const attrs = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
  ];
  if (isHttps) attrs.push('Secure');
  return attrs.join('; ');
}

export function getSuperAdminEmails(env: Env): string[] {
  return (env.ADMIN_EMAILS ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export async function resolveUserRole(
  env: Env,
  email: string
): Promise<{ role: UserRole; department: string; isSuperAdmin: boolean } | null> {
  const normalized = email.trim().toLowerCase();
  const superAdmins = getSuperAdminEmails(env);
  if (superAdmins.includes(normalized)) {
    return { role: 'admin', department: '', isSuperAdmin: true };
  }

  const row = await env.DB.prepare('SELECT role, department FROM user_roles WHERE email = ?')
    .bind(normalized)
    .first<{ role: string; department: string }>();

  if (row && (USER_ROLES as readonly string[]).includes(row.role)) {
    return {
      role: row.role as UserRole,
      department: row.department || '',
      isSuperAdmin: false,
    };
  }

  return null;
}

export async function requireAuth(
  c: Context<{ Bindings: Env; Variables: AppVariables }>,
  next: Next
): Promise<Response | void> {
  const googleClientId = (c.env.GOOGLE_CLIENT_ID ?? '').trim();
  const isDev = c.env.ENVIRONMENT === 'development';

  const cookies = parseCookies(c.req.header('Cookie'));
  const token = cookies[SESSION_COOKIE_NAME];

  if (!token) {
    if (isDev && !googleClientId) {
      c.set('user', {
        email: 'local-dev@miyakohome.local',
        name: 'Local Dev Admin',
        role: 'admin',
        department: '',
        isSuperAdmin: true,
      });
      await next();
      return;
    }
    return c.json(
      { error: 'Vui lòng đăng nhập bằng tài khoản Google', requiresAuth: true },
      401
    );
  }

  const dotIdx = token.indexOf('.');
  if (dotIdx === -1) {
    return c.json({ error: 'Phiên đăng nhập không hợp lệ', requiresAuth: true }, 401);
  }

  const payloadB64 = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);

  try {
    const secret = getSessionSecret(c.env);
    const expectedSig = await signHmac(payloadB64, secret);
    if (!timingSafeEqualStr(sig, expectedSig)) {
      return c.json({ error: 'Phiên đăng nhập không hợp lệ', requiresAuth: true }, 401);
    }

    const payload = JSON.parse(
      new TextDecoder().decode(base64UrlToBytes(payloadB64))
    ) as SessionPayload;

    const nowSec = Math.floor(Date.now() / 1000);
    if (!payload.exp || payload.exp < nowSec || !payload.email) {
      return c.json({ error: 'Phiên đăng nhập đã hết hạn', requiresAuth: true }, 401);
    }

    const resolved = await resolveUserRole(c.env, payload.email);
    if (!resolved) {
      const isHttps = c.req.url.startsWith('https://');
      c.header('Set-Cookie', clearSessionCookie(isHttps));
      return c.json(
        {
          error:
            'Tài khoản chưa được cấp quyền truy cập. Vui lòng liên hệ Admin hoặc Trưởng phòng.',
          requiresAuth: true,
        },
        401
      );
    }

    const user: AuthUser = {
      email: payload.email.toLowerCase(),
      name: payload.name || payload.email,
      picture: payload.picture,
      role: resolved.role,
      department: resolved.department,
      isSuperAdmin: resolved.isSuperAdmin,
    };

    c.set('user', user);
    await next();
  } catch {
    return c.json({ error: 'Phiên đăng nhập không hợp lệ', requiresAuth: true }, 401);
  }
}

export async function requireAdminRole(
  c: Context<{ Bindings: Env; Variables: AppVariables }>,
  next: Next
): Promise<Response | void> {
  const user = c.get('user');
  if (!user || user.role !== 'admin') {
    return c.json({ error: 'Chỉ tài khoản Admin mới có quyền thực hiện thao tác này' }, 403);
  }
  await next();
}

export async function requireCanUpdateOrders(
  c: Context<{ Bindings: Env; Variables: AppVariables }>,
  next: Next
): Promise<Response | void> {
  const user = c.get('user');
  if (!user || (user.role !== 'admin' && user.role !== 'warehouse')) {
    return c.json(
      { error: 'Chỉ tài khoản Admin hoặc Kho mới có quyền cập nhật đơn hàng' },
      403
    );
  }
  await next();
}
