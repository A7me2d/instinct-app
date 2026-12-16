import type { VercelRequest, VercelResponse } from '@vercel/node';
import { requireSession } from '../_lib/auth';
import { pushConfigured, removePush } from '../_lib/push';

/** Turns notifications off for this login and deletes what was stored for them. */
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
  if (pushConfigured()) {
    await removePush(user.session);
  }
  res.status(204).end();
}
