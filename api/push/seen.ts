import type { VercelRequest, VercelResponse } from '@vercel/node';
import { readUserSession } from '../_lib/auth';
import { markSeen, pushConfigured } from '../_lib/push';

/** The app showed messages up to `id`; no notification is needed for them. */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    res.status(405).end();
    return;
  }
  const user = readUserSession(req);
  const id = Number((req.body as { id?: unknown } | undefined)?.id);
  if (user && pushConfigured() && Number.isInteger(id) && id > 0) {
    try {
      await markSeen(user.session, id);
    } catch (error) {
      console.error('push seen failed:', error instanceof Error ? error.message : 'unknown');
    }
  }
  res.status(204).end();
}
