import type { VercelRequest, VercelResponse } from '@vercel/node';
import { isAccessCodeRequired, readUserSession } from './_lib/auth';

export default function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') {
    res.status(405).end();
    return;
  }
  res.status(200).json({
    authenticated: Boolean(readUserSession(req)),
    accessCodeRequired: isAccessCodeRequired(),
  });
}
