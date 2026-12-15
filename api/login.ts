import type { VercelRequest, VercelResponse } from '@vercel/node';
import { delayFailedLogin, passwordMatches, setAuthCookie } from './_lib/auth';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    res.status(405).end();
    return;
  }
  const password = (req.body as { password?: unknown } | undefined)?.password;
  if (!passwordMatches(password)) {
    await delayFailedLogin();
    res.status(401).json({ error: 'wrong_password' });
    return;
  }
  setAuthCookie(res);
  res.status(204).end();
}
