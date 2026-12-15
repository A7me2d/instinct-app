import type { VercelRequest, VercelResponse } from '@vercel/node';
import { isAuthenticated } from './_lib/auth';

export default function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({ authenticated: isAuthenticated(req) });
}
