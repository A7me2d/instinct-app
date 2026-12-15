import type { VercelRequest, VercelResponse } from '@vercel/node';
import { Api } from 'telegram';
import { computeCheck } from 'telegram/Password';
import { clearPendingLogin, readPendingLogin, setUserSession } from '../_lib/auth';
import {
  errorMessageOf,
  finishLogin,
  sendTelegramError,
  withTemporaryClient,
} from '../_lib/telegram';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.status(405).end();
    return;
  }
  const pending = readPendingLogin(req);
  if (!pending) {
    res.status(400).json({ error: 'no_pending_login' });
    return;
  }
  const password = (req.body as { password?: unknown } | undefined)?.password;
  if (typeof password !== 'string' || !password) {
    res.status(400).json({ error: 'wrong_password' });
    return;
  }

  try {
    const result = await withTemporaryClient(pending.session, async (client) => {
      const pwd = await client.invoke(new Api.account.GetPassword());
      const check = await computeCheck(pwd, password);
      await client.invoke(new Api.auth.CheckPassword({ password: check }));
      return finishLogin(client);
    });
    setUserSession(res, result);
    clearPendingLogin(res);
    res.status(200).json({ step: 'done' });
  } catch (error) {
    if (errorMessageOf(error) === 'PASSWORD_HASH_INVALID') {
      res.status(400).json({ error: 'wrong_password' });
    } else {
      sendTelegramError(res, error);
    }
  }
}
