import bigInt from 'big-integer';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { Api } from 'telegram';
import { requireSession } from './_lib/auth';
import { BIG_FILE_THRESHOLD, MAX_UPLOAD_PARTS, UPLOAD_PART_SIZE } from './_lib/media';
import { getUserClient, sendSessionError } from './_lib/telegram';

const FILE_ID = /^[1-9]\d{0,18}$/;

function intParam(value: unknown): number {
  const n = Number(Array.isArray(value) ? value[0] : value);
  return Number.isInteger(n) ? n : -1;
}

/**
 * Saves one 512 KB part of a file the app is uploading to Telegram.
 * Query: id (the app's random 64-bit id), part (0-based), parts (total), size (bytes of the whole file).
 * Body: the part's bytes as application/octet-stream.
 */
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

  const id = String(req.query['id'] ?? '');
  const part = intParam(req.query['part']);
  const parts = intParam(req.query['parts']);
  const size = intParam(req.query['size']);
  const body: unknown = req.body;
  const bytes = Buffer.isBuffer(body) ? body : undefined;
  const last = part === parts - 1;
  if (
    !FILE_ID.test(id) ||
    size <= 0 ||
    parts !== Math.ceil(size / UPLOAD_PART_SIZE) ||
    parts > MAX_UPLOAD_PARTS ||
    part < 0 ||
    part >= parts ||
    !bytes ||
    bytes.length !== (last ? size - part * UPLOAD_PART_SIZE : UPLOAD_PART_SIZE)
  ) {
    res.status(400).json({ error: 'invalid_part' });
    return;
  }

  try {
    const client = await getUserClient(user.session);
    const fileId = bigInt(id);
    const ok = await client.invoke(
      size > BIG_FILE_THRESHOLD
        ? new Api.upload.SaveBigFilePart({ fileId, filePart: part, fileTotalParts: parts, bytes })
        : new Api.upload.SaveFilePart({ fileId, filePart: part, bytes }),
    );
    if (!ok) {
      res.status(502).json({ error: 'telegram_error', detail: 'part_not_saved' });
      return;
    }
    res.status(204).end();
  } catch (error) {
    sendSessionError(res, error);
  }
}
