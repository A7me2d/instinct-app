import { timingSafeEqual, createHash } from 'node:crypto';
import bigInt from 'big-integer';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { Api } from 'telegram';
import { describeMedia, type MediaInfo } from '../_lib/media';
import {
  listPushes,
  pushConfigured,
  raiseLast,
  removePushByKey,
  sendPush,
  type StoredPush,
} from '../_lib/push';
import { getUserClient, isDeadSession } from '../_lib/telegram';

const BODY_MAX = 180;
/** An incoming message this long after the user last wrote is Instinct reaching out: it rings. */
const PROACTIVE_AFTER_SECONDS = 3 * 60;

const MEDIA_LABELS: Record<MediaInfo['kind'], string> = {
  photo: '📷 صورة',
  image: '📷 صورة',
  video: '🎬 فيديو',
  animation: '🎬 GIF',
  voice: '🎤 رسالة صوتية',
  audio: '🎵 ملف صوتي',
  sticker: 'ستيكر',
  file: '📎 ملف',
  location: '📍 موقع',
  contact: '👤 جهة اتصال',
  poll: '📊 استطلاع',
  unsupported: 'رسالة جديدة',
};

function authorized(req: VercelRequest): boolean {
  const secret = process.env['CRON_SECRET'];
  const header = req.headers.authorization ?? '';
  if (!secret || secret.length < 16) {
    return false;
  }
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(header), digest(`Bearer ${secret}`));
}

function preview(message: Api.Message): string {
  const text = (message.message ?? '').replace(/\s+/g, ' ').trim();
  const media = describeMedia(message.media);
  const label = media ? (media.kind === 'sticker' && media.label) || MEDIA_LABELS[media.kind] : '';
  const body = [label, text].filter(Boolean).join(' · ') || 'رسالة جديدة';
  return body.length > BODY_MAX ? `${body.slice(0, BODY_MAX - 1)}…` : body;
}

/** Looks for new incoming messages for one user and notifies them. True if a notification went out. */
async function checkOne(push: StoredPush): Promise<boolean> {
  const { record } = push;
  try {
    const client = await getUserClient(record.session);
    const peer = new Api.InputPeerUser({
      userId: bigInt(record.botId),
      accessHash: bigInt(record.botAccessHash),
    });
    // The newest messages, so the user's last message before the new ones is usually among them.
    const messages = await client.getMessages(peer, { limit: 30 });
    const newest = messages.reduce((max, m) => Math.max(max, m.id), push.last);
    if (newest <= push.last) {
      return false;
    }
    const incoming = messages.filter((m) => !m.out && m.id > push.last).sort((a, b) => a.id - b.id);
    // Moving `last` first means a run that overlaps this one won't notify the same messages.
    if (!(await raiseLast(push.key, newest)) || incoming.length === 0) {
      return false;
    }
    const lastOut = messages
      .filter((m) => m.out && m.id < incoming[0].id)
      .reduce((latest, m) => Math.max(latest, m.date), 0);
    const call = incoming[0].date - lastOut > PROACTIVE_AFTER_SECONDS;
    const alive = await sendPush(record.subscription, {
      call,
      title: incoming.length > 1 ? `Instinct (${incoming.length})` : 'Instinct',
      body: preview(incoming[incoming.length - 1]),
      id: newest,
      count: incoming.length,
    });
    if (!alive) {
      await removePushByKey(push.key);
    }
    return alive;
  } catch (error) {
    if (isDeadSession(error)) {
      await removePushByKey(push.key);
      return false;
    }
    throw error;
  }
}

/**
 * Run every minute by a scheduler with `Authorization: Bearer <CRON_SECRET>`.
 * Vercel Cron sends that header on its own; other schedulers must be told to.
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.status(405).end();
    return;
  }
  if (!authorized(req)) {
    res.status(401).json({ error: 'unauthorized' });
    return;
  }
  if (!pushConfigured()) {
    res.status(503).json({ error: 'push_not_configured' });
    return;
  }

  const pushes = await listPushes();
  const results = await Promise.allSettled(pushes.map(checkOne));
  const failed = results.filter((r) => r.status === 'rejected');
  for (const failure of failed) {
    const reason = (failure as PromiseRejectedResult).reason as { errorMessage?: string; name?: string } | undefined;
    console.error('push check failed:', reason?.errorMessage || reason?.name || 'unknown');
  }
  res.status(200).json({
    checked: pushes.length,
    notified: results.filter((r) => r.status === 'fulfilled' && r.value).length,
    failed: failed.length,
  });
}
