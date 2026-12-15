import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';

const COOKIE_NAME = 'instinct_auth';
const MAX_AGE_SECONDS = 30 * 24 * 60 * 60;
const FAILED_LOGIN_DELAY_MS = 1000;

function authSecret(): string {
  const secret = process.env['AUTH_SECRET'];
  if (!secret || secret.length < 32) {
    throw new Error('AUTH_SECRET must be set to at least 32 characters');
  }
  return secret;
}

function signature(expiresAt: number): string {
  return createHmac('sha256', authSecret()).update(String(expiresAt)).digest('base64url');
}

function safeEqual(a: string, b: string): boolean {
  const hashA = createHash('sha256').update(a).digest();
  const hashB = createHash('sha256').update(b).digest();
  return timingSafeEqual(hashA, hashB);
}

function readCookie(req: VercelRequest, name: string): string | undefined {
  const header = req.headers.cookie ?? '';
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) {
      return rest.join('=');
    }
  }
  return undefined;
}

export function passwordMatches(input: unknown): boolean {
  const expected = process.env['APP_PASSWORD'];
  if (!expected || typeof input !== 'string') {
    return false;
  }
  return safeEqual(input, expected);
}

export function delayFailedLogin(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, FAILED_LOGIN_DELAY_MS));
}

export function setAuthCookie(res: VercelResponse): void {
  const expiresAt = Math.floor(Date.now() / 1000) + MAX_AGE_SECONDS;
  const value = `${expiresAt}.${signature(expiresAt)}`;
  res.setHeader(
    'Set-Cookie',
    `${COOKIE_NAME}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${MAX_AGE_SECONDS}`,
  );
}

export function clearAuthCookie(res: VercelResponse): void {
  res.setHeader(
    'Set-Cookie',
    `${COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`,
  );
}

export function isAuthenticated(req: VercelRequest): boolean {
  const value = readCookie(req, COOKIE_NAME);
  if (!value) {
    return false;
  }
  const [expiresAtText, sig] = value.split('.');
  const expiresAt = Number(expiresAtText);
  if (!Number.isInteger(expiresAt) || !sig || expiresAt < Date.now() / 1000) {
    return false;
  }
  return safeEqual(sig, signature(expiresAt));
}

/** Answers 401 and returns false when the request has no valid login cookie. */
export function requireAuth(req: VercelRequest, res: VercelResponse): boolean {
  if (isAuthenticated(req)) {
    return true;
  }
  res.status(401).json({ error: 'unauthorized' });
  return false;
}
