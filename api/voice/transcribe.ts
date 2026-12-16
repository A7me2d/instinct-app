import type { VercelRequest, VercelResponse } from '@vercel/node';
import { requireSession } from '../_lib/auth';
import { VoiceApiError, sttConfigured, transcribe } from '../_lib/voice';

/** About four minutes of compressed speech; also under Vercel's 4.5 MB request limit. */
const MAX_AUDIO = 4 * 1024 * 1024;

/** Turns a recording into text. Body: the audio as application/octet-stream; ?type= its MIME type. */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.status(405).end();
    return;
  }
  const user = requireSession(req, res);
  if (!user) {
    return;
  }
  if (!sttConfigured()) {
    res.status(503).json({ error: 'voice_not_configured' });
    return;
  }
  const body: unknown = req.body;
  const audio = Buffer.isBuffer(body) ? body : undefined;
  const type = String(req.query['type'] ?? '');
  if (!audio || audio.length < 100 || audio.length > MAX_AUDIO || !/^audio\/[\w.+-]+/.test(type)) {
    res.status(400).json({ error: 'invalid_audio' });
    return;
  }
  try {
    res.status(200).json({ text: await transcribe(audio, type) });
  } catch (error) {
    const status = error instanceof VoiceApiError ? error.status : 0;
    console.error('transcribe failed:', status || (error instanceof Error ? error.name : 'unknown'));
    res.status(status === 429 ? 429 : 502).json({ error: 'voice_error', status });
  }
}
