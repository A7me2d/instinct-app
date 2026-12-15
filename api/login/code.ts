import type { VercelRequest, VercelResponse } from '@vercel/node';
import { Api } from 'telegram';
import { clearPendingLogin, readPendingLogin, setPendingLogin, setUserSession } from '../_lib/auth';
import {
  errorMessageOf,
  finishLogin,
  sendTelegramError,
  sessionString,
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
  const code = (req.body as { code?: unknown } | undefined)?.code;
  const phoneCode = typeof code === 'string' ? code.replace(/\s/g, '') : '';
  if (!phoneCode) {
    res.status(400).json({ error: 'invalid_code' });
    return;
  }

  try {
    const outcome = await withTemporaryClient(pending.session, async (client) => {
      try {
        const result = await client.invoke(
          new Api.auth.SignIn({
            phoneNumber: pending.phone,
            phoneCodeHash: pending.phoneCodeHash,
            phoneCode,
          }),
        );
        if (result instanceof Api.auth.AuthorizationSignUpRequired) {
          return { kind: 'not_registered' as const };
        }
        return { kind: 'done' as const, ...(await finishLogin(client)) };
      } catch (error) {
        if (errorMessageOf(error) === 'SESSION_PASSWORD_NEEDED') {
          return { kind: 'password' as const, session: sessionString(client) };
        }
        throw error;
      }
    });

    if (outcome.kind === 'not_registered') {
      clearPendingLogin(res);
      res.status(400).json({ error: 'not_registered' });
    } else if (outcome.kind === 'password') {
      setPendingLogin(res, { ...pending, session: outcome.session });
      res.status(200).json({ step: 'password' });
    } else {
      setUserSession(res, {
        session: outcome.session,
        botId: outcome.botId,
        botAccessHash: outcome.botAccessHash,
      });
      clearPendingLogin(res);
      res.status(200).json({ step: 'done' });
    }
  } catch (error) {
    const message = errorMessageOf(error);
    if (message === 'PHONE_CODE_INVALID' || message === 'PHONE_CODE_EMPTY') {
      res.status(400).json({ error: 'invalid_code' });
    } else if (message === 'PHONE_CODE_EXPIRED') {
      clearPendingLogin(res);
      res.status(400).json({ error: 'code_expired' });
    } else {
      sendTelegramError(res, error);
    }
  }
}
