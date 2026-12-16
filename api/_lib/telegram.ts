import { createHash } from 'node:crypto';
import bigInt from 'big-integer';
import type { VercelResponse } from '@vercel/node';
import { Api, TelegramClient } from 'telegram';
import { LogLevel } from 'telegram/extensions/Logger';
import { StringSession } from 'telegram/sessions';
import { clearUserSession, type UserSession } from './auth';
import { describeMedia, type MediaInfo } from './media';

export const BOT_USERNAME = 'instinct_telegram_bot';

export interface ChatMessage {
  id: number;
  out: boolean;
  text: string;
  date: number;
  media: MediaInfo | null;
}

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is not set`);
  }
  return value;
}

/** Names of required settings that are missing or malformed. Names only, never values. */
export function missingConfig(): string[] {
  const missing: string[] = [];
  if (!/^\d+$/.test(process.env['TG_API_ID'] ?? '')) {
    missing.push('TG_API_ID');
  }
  if (!process.env['TG_API_HASH']) {
    missing.push('TG_API_HASH');
  }
  if ((process.env['AUTH_SECRET'] ?? '').length < 32) {
    missing.push('AUTH_SECRET');
  }
  return missing;
}

/** Answers 500 naming the missing settings and returns true; otherwise does nothing. */
export function sendIfNotConfigured(res: VercelResponse): boolean {
  const missing = missingConfig();
  if (missing.length === 0) {
    return false;
  }
  res.status(500).json({ error: 'not_configured', missing });
  return true;
}

export function apiCredentials(): { apiId: number; apiHash: string } {
  return { apiId: Number(requiredEnv('TG_API_ID')), apiHash: requiredEnv('TG_API_HASH') };
}

export function createClient(session: string): TelegramClient {
  const { apiId, apiHash } = apiCredentials();
  const client = new TelegramClient(new StringSession(session), apiId, apiHash, {
    connectionRetries: 3,
  });
  client.setLogLevel(LogLevel.ERROR);
  return client;
}

export function sessionString(client: TelegramClient): string {
  return (client.session as StringSession).save();
}

/** Connects a throwaway client, runs `fn`, and always tears the client down. */
export async function withTemporaryClient<T>(
  session: string,
  fn: (client: TelegramClient) => Promise<T>,
): Promise<T> {
  const client = createClient(session);
  try {
    await client.connect();
    return await fn(client);
  } finally {
    await client.destroy().catch(() => undefined);
  }
}

// Warm-lambda cache of connected clients, keyed by a hash of the session string.
const MAX_CACHED_CLIENTS = 20;
const cache = new Map<string, Promise<TelegramClient>>();

export async function getUserClient(session: string): Promise<TelegramClient> {
  const key = createHash('sha256').update(session).digest('hex');
  let entry = cache.get(key);
  if (!entry) {
    while (cache.size >= MAX_CACHED_CLIENTS) {
      const oldest = cache.keys().next().value as string;
      const evicted = cache.get(oldest);
      cache.delete(oldest);
      void evicted?.then((c) => c.destroy()).catch(() => undefined);
    }
    const client = createClient(session);
    entry = client.connect().then(
      () => client,
      (error: unknown) => {
        cache.delete(key);
        throw error;
      },
    );
    cache.set(key, entry);
  }
  const client = await entry;
  if (!client.connected) {
    await client.connect();
  }
  return client;
}

/** The Instinct bot for this user, by id and access hash saved at login. */
export function instinctPeer(user: UserSession): Api.InputPeerUser {
  return new Api.InputPeerUser({
    userId: bigInt(user.botId),
    accessHash: bigInt(user.botAccessHash),
  });
}

export function toChatMessage(message: Api.Message): ChatMessage {
  return {
    id: message.id,
    out: Boolean(message.out),
    text: message.message ?? '',
    date: message.date,
    media: describeMedia(message.media),
  };
}

export function errorMessageOf(error: unknown): string {
  const message = (error as { errorMessage?: unknown } | null)?.errorMessage;
  return typeof message === 'string' ? message : '';
}

const DEAD_SESSION_ERRORS = new Set([
  'AUTH_KEY_UNREGISTERED',
  'SESSION_REVOKED',
  'SESSION_EXPIRED',
  'USER_DEACTIVATED',
  'AUTH_KEY_DUPLICATED',
]);

export function isDeadSession(error: unknown): boolean {
  return DEAD_SESSION_ERRORS.has(errorMessageOf(error));
}

/** Answers 429 for FloodWait and returns true; otherwise does nothing. */
export function sendIfRateLimited(res: VercelResponse, error: unknown): boolean {
  const seconds = (error as { seconds?: unknown } | null)?.seconds;
  if (typeof seconds === 'number') {
    res.status(429).json({ error: 'rate_limited', retryAfter: seconds });
    return true;
  }
  return false;
}

export function sendTelegramError(res: VercelResponse, error: unknown): void {
  if (sendIfRateLimited(res, error)) {
    return;
  }
  // Telegram's error code (e.g. API_ID_INVALID) or the error class; never the message, which may hold user data.
  const detail = errorMessageOf(error) || (error instanceof Error ? error.name : 'unknown');
  console.error('telegram request failed:', detail);
  res.status(502).json({ error: 'telegram_error', detail });
}

/** Error handler for authenticated calls: a dead session clears the cookie and answers 401. */
export function sendSessionError(res: VercelResponse, error: unknown): void {
  if (isDeadSession(error)) {
    clearUserSession(res);
    res.status(401).json({ error: 'unauthorized' });
    return;
  }
  sendTelegramError(res, error);
}

/** Resolves the bot once for this account and returns what the session cookie needs. */
export async function finishLogin(client: TelegramClient): Promise<Omit<UserSession, 'exp'>> {
  const peer = await client.getInputEntity(BOT_USERNAME);
  if (!(peer instanceof Api.InputPeerUser)) {
    throw new Error('Instinct bot did not resolve to a user');
  }
  return {
    session: sessionString(client),
    botId: peer.userId.toString(),
    botAccessHash: peer.accessHash.toString(),
  };
}
