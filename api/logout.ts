import type { VercelRequest, VercelResponse } from '@vercel/node';
import { clearAuthCookie } from './_lib/auth';

export default function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    res.status(405).end();
    return;
  }
  clearAuthCookie(res);
  res.status(204).end();
}
