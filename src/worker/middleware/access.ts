import type { Context, Next } from 'hono';
import type { AppVariables, Env } from '../types';

interface JwkKey extends JsonWebKey {
  kid?: string;
  alg?: string;
}

interface JwksResponse {
  keys: JwkKey[];
}

interface JwtHeader {
  kid?: string;
  alg?: string;
}

interface JwtPayload {
  aud?: string | string[];
  exp?: number;
  email?: string;
  sub?: string;
}

const jwksCache = new Map<string, { keys: JwkKey[]; fetchedAt: number }>();
const JWKS_TTL_MS = 10 * 60 * 1000;

function base64UrlToUint8Array(input: string): Uint8Array {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(input.length / 4) * 4, '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function decodeJwtPart<T>(part: string): T {
  const bytes = base64UrlToUint8Array(part);
  const text = new TextDecoder().decode(bytes);
  return JSON.parse(text) as T;
}

async function getJwks(teamDomain: string, forceRefresh = false): Promise<JwkKey[]> {
  const cleanDomain = teamDomain.replace(/^https?:\/\//, '').replace(/\/+$/, '');
  const now = Date.now();
  const cached = jwksCache.get(cleanDomain);
  if (!forceRefresh && cached && now - cached.fetchedAt < JWKS_TTL_MS) {
    return cached.keys;
  }

  const res = await fetch(`https://${cleanDomain}/cdn-cgi/access/certs`);
  if (!res.ok) {
    throw new Error(`Không thể tải Cloudflare Access certs (${res.status})`);
  }
  const data = (await res.json()) as JwksResponse;
  const keys = Array.isArray(data.keys) ? data.keys : [];
  jwksCache.set(cleanDomain, { keys, fetchedAt: now });
  return keys;
}

async function verifyAccessJwt(
  token: string,
  teamDomain: string,
  expectedAud: string
): Promise<JwtPayload> {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Token không đúng định dạng JWT');
  }

  const [headerPart, payloadPart, signaturePart] = parts;
  const header = decodeJwtPart<JwtHeader>(headerPart);
  const payload = decodeJwtPart<JwtPayload>(payloadPart);

  if (header.alg !== 'RS256') {
    throw new Error('Thuật toán JWT không được hỗ trợ');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (!payload.exp || payload.exp < nowSec) {
    throw new Error('Phiên đăng nhập Cloudflare Access đã hết hạn');
  }

  const audList = Array.isArray(payload.aud) ? payload.aud : payload.aud ? [payload.aud] : [];
  if (!audList.includes(expectedAud)) {
    throw new Error('Audience JWT không khớp');
  }

  let keys = await getJwks(teamDomain);
  let jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) {
    keys = await getJwks(teamDomain, true);
    jwk = keys.find((k) => k.kid === header.kid);
  }
  if (!jwk) {
    throw new Error('Không tìm thấy khóa xác thực phù hợp');
  }

  const cryptoKey = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  );

  const signingInput = new TextEncoder().encode(`${headerPart}.${payloadPart}`);
  const signature = base64UrlToUint8Array(signaturePart);

  const valid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    signature,
    signingInput
  );

  if (!valid) {
    throw new Error('Chữ ký Cloudflare Access JWT không hợp lệ');
  }

  return payload;
}

export async function requireCloudflareAccess(
  c: Context<{ Bindings: Env; Variables: AppVariables }>,
  next: Next
): Promise<Response | void> {
  const isDev = c.env.ENVIRONMENT === 'development';
  const teamDomain = (c.env.CF_ACCESS_TEAM_DOMAIN ?? '').trim();
  const aud = (c.env.CF_ACCESS_AUD ?? '').trim();

  if (isDev && (!teamDomain || !aud)) {
    c.set(
      'adminEmail',
      c.req.header('Cf-Access-Authenticated-User-Email') || 'local-dev@miyakohome.local'
    );
    await next();
    return;
  }

  if (!teamDomain || !aud) {
    return c.json(
      { error: 'Chưa cấu hình CF_ACCESS_TEAM_DOMAIN / CF_ACCESS_AUD cho môi trường production' },
      500
    );
  }

  const token = c.req.header('Cf-Access-Jwt-Assertion');
  if (!token) {
    return c.json({ error: 'Yêu cầu đăng nhập qua Cloudflare Access' }, 401);
  }

  try {
    const payload = await verifyAccessJwt(token, teamDomain, aud);
    const email =
      payload.email ||
      c.req.header('Cf-Access-Authenticated-User-Email') ||
      payload.sub ||
      'admin@miyakohome.vn';
    c.set('adminEmail', email);
    await next();
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Xác thực thất bại';
    return c.json({ error: message }, 401);
  }
}
