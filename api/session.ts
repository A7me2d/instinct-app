import type { VercelRequest, VercelResponse } from '@vercel/node';
import { isAccessCodeRequired, readUserSession } from './_lib/auth';
import { publicKey, pushConfigured } from './_lib/push';
import { sttConfigured, ttsConfigured } from './_lib/voice';

export default function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') {
    res.status(405).end();
    return;
  }
  res.status(200).json({
    authenticated: Boolean(readUserSession(req)),
    accessCodeRequired: isAccessCodeRequired(),
    // The VAPID public key when notifications are set up on the server, otherwise null.
    pushKey: pushConfigured() ? publicKey() : null,
    // Whether the server turns speech into text and text into speech (otherwise the browser does).
    voice: { stt: sttConfigured(), tts: ttsConfigured() },
  });
}
