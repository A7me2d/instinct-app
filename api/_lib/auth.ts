import { createHash, timingSafeEqual } from 'node:crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { open, seal } from './crypto';

const LOGIN_COOKIE = 'instinct_login';
const SESSION_COOKIE = 'instinct_session';
const LOGIN_MAX_AGE = 10 * 60;
const SESSION_MAX_AGE = 30 * 24 * 60 * 60;
const FAILED_DELAY_MS = 1000;

export interface PendingLogin {
  session: string;
  phone: string;
  phoneCodeHash: string;
  exp: number;
}

export interface UserSession {
  session: string;
  botId: string;
  botAccessHash: string;
  exp: number;
}

const now = (): number => Math.floor(Date.now() / 1000);

function readCookie(req: VercelRequest, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) {
      return rest.join('=');
    }
  }
  return undefined;
}

function readSealed<T extends { exp: number }>(req: VercelRequest, name: string): T | undefined {
  const value = readCookie(req, name);
  const payload = value ? open<T>(value) : undefined;
  return payload && typeof payload.exp === 'number' && payload.exp > now() ? payload : undefined;
}

function cookie(name: string, value: string, maxAge: number): string {
  return `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;
}

/** Sets the given cookies in one response, keeping any Set-Cookie already queued. */
function addCookies(res: VercelResponse, cookies: string[]): void {
  const existing = res.getHeader('Set-Cookie');
  const previous = Array.isArray(existing) ? existing : existing ? [String(existing)] : [];
  res.setHeader('Set-Cookie', [...previous, ...cookies]);
}

export function readPendingLogin(req: VercelRequest): PendingLogin | undefined {
  return readSealed<PendingLogin>(req, LOGIN_COOKIE);
}

export function readUserSession(req: VercelRequest): UserSession | undefined {
  return readSealed<UserSession>(req, SESSION_COOKIE);
}

export function setPendingLogin(res: VercelResponse, login: Omit<PendingLogin, 'exp'>): void {
  const payload: PendingLogin = { ...login, exp: now() + LOGIN_MAX_AGE };
  addCookies(res, [cookie(LOGIN_COOKIE, seal(payload), LOGIN_MAX_AGE)]);
}

export function clearPendingLogin(res: VercelResponse): void {
  addCookies(res, [cookie(LOGIN_COOKIE, '', 0)]);
}

export function setUserSession(res: VercelResponse, session: Omit<UserSession, 'exp'>): void {
  const payload: UserSession = { ...session, exp: now() + SESSION_MAX_AGE };
  addCookies(res, [cookie(SESSION_COOKIE, seal(payload), SESSION_MAX_AGE)]);
}

export function clearUserSession(res: VercelResponse): void {
  addCookies(res, [cookie(SESSION_COOKIE, '', 0)]);
}

export function isAccessCodeRequired(): boolean {
  return Boolean(process.env['ACCESS_CODE']);
}

function safeEqual(a: string, b: string): boolean {
  return timingSafeEqual(
    createHash('sha256').update(a).digest(),
    createHash('sha256').update(b).digest(),
  );
}

/** True when no ACCESS_CODE is configured, or the input matches it. */
export function accessCodeMatches(input: unknown): boolean {
  const expected = process.env['ACCESS_CODE'];
  if (!expected) {
    return true;
  }
  return typeof input === 'string' && safeEqual(input, expected);
}

export function delayFailed(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, FAILED_DELAY_MS));
}

/** Returns the user's session, or answers 401 and returns undefined. */
export function requireSession(req: VercelRequest, res: VercelResponse): UserSession | undefined {
  const session = readUserSession(req);
  if (!session) {
    res.status(401).json({ error: 'unauthorized' });
  }
  return session;
}
