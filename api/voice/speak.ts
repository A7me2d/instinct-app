import type { VercelRequest, VercelResponse } from '@vercel/node';
import { requireSession } from '../_lib/auth';
import { VoiceApiError, speak, ttsConfigured } from '../_lib/voice';

/** OpenAI's input limit for speech. */
const MAX_TEXT = 4096;

/** Reads text aloud. Body: { text }. Answers audio/mpeg. */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    res.status(405).end();
    return;
  }
  const user = requireSession(req, res);
  if (!user) {
    return;
  }
  if (!ttsConfigured()) {
    res.status(503).json({ error: 'voice_not_configured' });
    return;
  }
  const text = (req.body as { text?: unknown } | undefined)?.text;
  if (typeof text !== 'string' || !text.trim() || text.length > MAX_TEXT) {
    res.status(400).json({ error: 'invalid_text' });
    return;
  }
  try {
    const audio = await speak(text.trim());
    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.status(200).send(audio);
  } catch (error) {
    const status = error instanceof VoiceApiError ? error.status : 0;
    console.error('speak failed:', status || (error instanceof Error ? error.name : 'unknown'));
    res.status(status === 429 ? 429 : 502).json({ error: 'voice_error', status });
  }
}
