import type { VercelRequest, VercelResponse } from '@vercel/node';
import { requireSession } from '../_lib/auth';
import { parseSubscription, pushConfigured, savePush } from '../_lib/push';
import { getUserClient, instinctPeer, sendSessionError } from '../_lib/telegram';

/** Turns notifications on for this login. Body: { subscription } from PushManager.subscribe(). */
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
  if (!pushConfigured()) {
    res.status(503).json({ error: 'push_not_configured' });
    return;
  }
  const subscription = parseSubscription((req.body as { subscription?: unknown } | undefined)?.subscription);
  if (!subscription) {
    res.status(400).json({ error: 'invalid_subscription' });
    return;
  }

  try {
    // Start after the newest message, so turning notifications on doesn't announce old ones.
    const client = await getUserClient(user.session);
    const [newest] = await client.getMessages(instinctPeer(user), { limit: 1 });
    await savePush(user, subscription, newest?.id ?? 0);
    res.status(204).end();
  } catch (error) {
    sendSessionError(res, error);
  }
}
