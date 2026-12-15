import type { VercelRequest, VercelResponse } from '@vercel/node';
import { requireAuth } from './_lib/auth';
import { getClient, instinctPeer, sendTelegramError, toChatMessage } from './_lib/telegram';

const HISTORY_LIMIT = 50;

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') {
    res.status(405).end();
    return;
  }
  if (!requireAuth(req, res)) {
    return;
  }

  const after = Number(req.query['after'] ?? 0);
  try {
    const client = await getClient();
    const messages = await client.getMessages(instinctPeer(), {
      limit: HISTORY_LIMIT,
      ...(Number.isInteger(after) && after > 0 ? { minId: after } : {}),
    });
    // Telegram returns newest first; the chat shows oldest first.
    res.status(200).json({ messages: [...messages].reverse().map(toChatMessage) });
  } catch (error) {
    sendTelegramError(res, error);
  }
}
