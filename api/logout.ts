import type { VercelRequest, VercelResponse } from '@vercel/node';
import { clearPendingLogin, clearUserSession, readUserSession } from './_lib/auth';
import { Api } from 'telegram';
import { withTemporaryClient } from './_lib/telegram';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    res.status(405).end();
    return;
  }
  const user = readUserSession(req);
  if (user) {
    try {
      await withTemporaryClient(user.session, (client) => client.invoke(new Api.auth.LogOut()));
    } catch {
      // Best effort: the cookies are cleared either way.
    }
  }
  clearUserSession(res);
  clearPendingLogin(res);
  res.status(204).end();
}
