import type { VercelRequest, VercelResponse } from '@vercel/node';
import { accessCodeMatches, delayFailed, setPendingLogin } from '../_lib/auth';
import {
  apiCredentials,
  errorMessageOf,
  sendTelegramError,
  sessionString,
  sendIfNotConfigured,
  sendIfRateLimited,
  withTemporaryClient,
} from '../_lib/telegram';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.status(405).end();
    return;
  }
  if (sendIfNotConfigured(res)) {
    return;
  }
  const body = (req.body ?? {}) as { phone?: unknown; accessCode?: unknown };

  if (!accessCodeMatches(body.accessCode)) {
    await delayFailed();
    res.status(401).json({ error: 'wrong_access_code' });
    return;
  }

  const phone = typeof body.phone === 'string' ? body.phone.replace(/[\s-]/g, '') : '';
  if (!/^\+\d{7,15}$/.test(phone)) {
    res.status(400).json({ error: 'invalid_phone' });
    return;
  }

  try {
    const { session, phoneCodeHash } = await withTemporaryClient('', async (client) => {
      const sent = await client.sendCode(apiCredentials(), phone);
      // Saved after sendCode: the account may have migrated to another data centre.
      return { session: sessionString(client), phoneCodeHash: sent.phoneCodeHash };
    });
    setPendingLogin(res, { session, phone, phoneCodeHash });
    res.status(200).json({ step: 'code' });
  } catch (error) {
    const message = errorMessageOf(error);
    if (message === 'PHONE_NUMBER_INVALID' || message === 'PHONE_NUMBER_BANNED') {
      res.status(400).json({ error: 'invalid_phone' });
      return;
    }
    if (!sendIfRateLimited(res, error)) {
      sendTelegramError(res, error);
    }
  }
}
