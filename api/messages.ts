import type { VercelRequest, VercelResponse } from '@vercel/node';
import { requireSession } from './_lib/auth';
import { getUserClient, instinctPeer, sendSessionError, toChatMessage } from './_lib/telegram';

const HISTORY_LIMIT = 50;

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') {
    res.status(405).end();
    return;
  }
  const user = requireSession(req, res);
  if (!user) {
    return;
  }

  const after = Number(req.query['after'] ?? 0);
  try {
    const client = await getUserClient(user.session);
    const messages = await client.getMessages(instinctPeer(user), {
      limit: HISTORY_LIMIT,
      ...(Number.isInteger(after) && after > 0 ? { minId: after } : {}),
    });
    // Telegram returns newest first; the chat shows oldest first.
    res.status(200).json({ messages: [...messages].reverse().map(toChatMessage) });
  } catch (error) {
    sendSessionError(res, error);
  }
}
