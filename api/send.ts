import type { VercelRequest, VercelResponse } from '@vercel/node';
import { requireAuth } from './_lib/auth';
import { getClient, instinctPeer, sendTelegramError, toChatMessage } from './_lib/telegram';

const MAX_LENGTH = 4000;

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    res.status(405).end();
    return;
  }
  if (!requireAuth(req, res)) {
    return;
  }

  const text = (req.body as { text?: unknown } | undefined)?.text;
  if (typeof text !== 'string' || !text.trim() || text.length > MAX_LENGTH) {
    res.status(400).json({ error: 'invalid_text' });
    return;
  }

  try {
    const client = await getClient();
    const sent = await client.sendMessage(instinctPeer(), { message: text.trim() });
    res.status(200).json({ message: toChatMessage(sent) });
  } catch (error) {
    sendTelegramError(res, error);
  }
}
