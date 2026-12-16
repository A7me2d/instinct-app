import { createHash } from 'node:crypto';
import webpush, { type PushSubscription } from 'web-push';
import type { UserSession } from './auth';
import { open, seal } from './crypto';
import { redis, storeConfigured } from './store';

const ALL_KEY = 'push:all';
const keyOf = (session: string): string =>
  `push:${createHash('sha256').update(session).digest('hex')}`;

/** What the notifier needs to read one user's chat while the app is closed. Stored encrypted. */
interface PushRecord {
  session: string;
  botId: string;
  botAccessHash: string;
  subscription: PushSubscription;
}

export interface StoredPush {
  key: string;
  record: PushRecord;
  /** Newest message id the user has already seen or been told about. */
  last: number;
}

/** Push services browsers use; anything else is refused so the server never posts elsewhere. */
const PUSH_HOSTS = [
  /\.push\.apple\.com$/,
  /^fcm\.googleapis\.com$/,
  /^android\.googleapis\.com$/,
  /\.notify\.windows\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /\.push\.services\.mozilla\.com$/,
];

export function publicKey(): string | undefined {
  return process.env['VAPID_PUBLIC_KEY'] || undefined;
}

function vapidSubject(): string | undefined {
  const subject = process.env['VAPID_SUBJECT'];
  if (subject) {
    return subject;
  }
  const host = process.env['VERCEL_PROJECT_PRODUCTION_URL'];
  return host ? `https://${host}` : undefined;
}

export function pushConfigured(): boolean {
  return Boolean(
    publicKey() && process.env['VAPID_PRIVATE_KEY'] && vapidSubject() && storeConfigured(),
  );
}

export function parseSubscription(raw: unknown): PushSubscription | undefined {
  const sub = raw as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | null;
  if (
    !sub ||
    typeof sub.endpoint !== 'string' ||
    sub.endpoint.length > 1024 ||
    typeof sub.keys?.p256dh !== 'string' ||
    typeof sub.keys.auth !== 'string'
  ) {
    return undefined;
  }
  let url: URL;
  try {
    url = new URL(sub.endpoint);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'https:' || !PUSH_HOSTS.some((host) => host.test(url.hostname))) {
    return undefined;
  }
  return { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } };
}

/** Saves (or refreshes) the user's subscription. `last` is only set the first time. */
export async function savePush(
  user: UserSession,
  subscription: PushSubscription,
  last: number,
): Promise<void> {
  const key = keyOf(user.session);
  const record: PushRecord = {
    session: user.session,
    botId: user.botId,
    botAccessHash: user.botAccessHash,
    subscription,
  };
  // Notifications end when the login does.
  const ttl = Math.max(60, user.exp - Math.floor(Date.now() / 1000));
  await redis([
    ['HSET', key, 'data', seal(record)],
    ['HSETNX', key, 'last', last],
    ['EXPIRE', key, ttl],
    ['SADD', ALL_KEY, key],
  ]);
}

export async function removePush(session: string): Promise<void> {
  const key = keyOf(session);
  await redis([
    ['DEL', key],
    ['SREM', ALL_KEY, key],
  ]);
}

export async function removePushByKey(key: string): Promise<void> {
  await redis([
    ['DEL', key],
    ['SREM', ALL_KEY, key],
  ]);
}

/** Raises `last` to `id` if it is higher. True when it moved, so one run notifies only once. */
const RAISE_LAST = `
if redis.call('EXISTS', KEYS[1]) == 0 then return 0 end
local current = tonumber(redis.call('HGET', KEYS[1], 'last') or '0')
if tonumber(ARGV[1]) > current then
  redis.call('HSET', KEYS[1], 'last', ARGV[1])
  return 1
end
return 0`;

export async function raiseLast(key: string, id: number): Promise<boolean> {
  const [moved] = await redis([['EVAL', RAISE_LAST, 1, key, id]]);
  return Number(moved) === 1;
}

/** The app saw messages up to `id`; don't notify about them. */
export async function markSeen(session: string, id: number): Promise<void> {
  await raiseLast(keyOf(session), id);
}

/** Every saved subscription; ones that expired or no longer decrypt are dropped. */
export async function listPushes(): Promise<StoredPush[]> {
  const [members] = await redis([['SMEMBERS', ALL_KEY]]);
  const keys = Array.isArray(members) ? members.map(String) : [];
  if (keys.length === 0) {
    return [];
  }
  const rows = await redis(keys.map((key) => ['HGETALL', key]));
  const found: StoredPush[] = [];
  await Promise.all(
    keys.map(async (key, index) => {
      const row = rows[index];
      const fields = Array.isArray(row) ? row.map(String) : [];
      const map = new Map<string, string>();
      for (let i = 0; i + 1 < fields.length; i += 2) {
        map.set(fields[i], fields[i + 1]);
      }
      const data = map.get('data');
      const record = data ? open<PushRecord>(data) : undefined;
      if (!record) {
        await removePushByKey(key);
        return;
      }
      found.push({ key, record, last: Number(map.get('last') ?? 0) || 0 });
    }),
  );
  return found;
}

export interface NotificationPayload {
  title: string;
  body: string;
  /** Newest message id, so the app can tell what it covers. */
  id: number;
  count: number;
  /** Instinct wrote on its own rather than replying: the app shows it as an incoming call. */
  call: boolean;
}

/** Sends one notification. Returns false when the subscription is gone and should be dropped. */
export async function sendPush(
  subscription: PushSubscription,
  payload: NotificationPayload,
): Promise<boolean> {
  webpush.setVapidDetails(vapidSubject()!, publicKey()!, process.env['VAPID_PRIVATE_KEY']!);
  try {
    await webpush.sendNotification(subscription, JSON.stringify(payload), {
      TTL: 6 * 60 * 60,
      urgency: 'high',
      topic: 'instinct',
    });
    return true;
  } catch (error) {
    const status = (error as { statusCode?: number } | null)?.statusCode;
    if (status === 404 || status === 410) {
      return false;
    }
    throw error;
  }
}
