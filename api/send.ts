import type { VercelRequest, VercelResponse } from '@vercel/node';
import { requireSession } from './_lib/auth';
import { inputMediaFor, parseUploadedFile, sendMedia } from './_lib/media';
import { getUserClient, instinctPeer, sendSessionError, toChatMessage } from './_lib/telegram';

const MAX_LENGTH = 4000;
/** Telegram's caption limit without Premium. */
const MAX_CAPTION = 1024;

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    res.status(405).end();
    return;
  }
  const user = requireSession(req, res);
  if (!user) {
    return;
  }

  const body = (req.body ?? {}) as { text?: unknown; file?: unknown };
  const text = typeof body.text === 'string' ? body.text.trim() : '';
  const file = body.file === undefined ? undefined : parseUploadedFile(body.file);
  if (body.file !== undefined && !file) {
    res.status(400).json({ error: 'invalid_file' });
    return;
  }
  if (file ? text.length > MAX_CAPTION : !text || text.length > MAX_LENGTH) {
    res.status(400).json({ error: 'invalid_text' });
    return;
  }

  try {
    const client = await getUserClient(user.session);
    const peer = instinctPeer(user);
    const sent = file
      ? await sendMedia(client, peer, inputMediaFor(file), text)
      : await client.sendMessage(peer, { message: text });
    res.status(200).json({ message: toChatMessage(sent) });
  } catch (error) {
    sendSessionError(res, error);
  }
}
