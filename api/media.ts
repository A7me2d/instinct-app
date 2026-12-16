import type { VercelRequest, VercelResponse } from '@vercel/node';
import { Api } from 'telegram';
import { requireSession } from './_lib/auth';
import {
  DOWNLOAD_CHUNK_SIZE,
  MAX_WHOLE_DOWNLOAD,
  describeMedia,
  documentOf,
  downloadDocumentChunk,
  largestThumbIndex,
} from './_lib/media';
import { getUserClient, instinctPeer, sendSessionError } from './_lib/telegram';

/** Media of a sent message never changes; edits get a new file reference but the same bytes here. */
const CACHE = 'private, max-age=604800, immutable';

function intParam(value: unknown): number {
  const n = Number(Array.isArray(value) ? value[0] : value);
  return Number.isInteger(n) ? n : -1;
}

/**
 * The attachment of one message in the Instinct chat.
 * - `?id=N&variant=thumb`  its thumbnail (JPEG)
 * - `?id=N&variant=full`   the whole file, for photos and files up to 4 MB
 * - `?id=N&chunk=K`        bytes [K MB, K+1 MB) of a document, for bigger files
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET') {
    res.status(405).end();
    return;
  }
  const user = requireSession(req, res);
  if (!user) {
    return;
  }
  const id = intParam(req.query['id']);
  const chunk = req.query['chunk'] === undefined ? undefined : intParam(req.query['chunk']);
  const variant = req.query['variant'];
  if (id <= 0 || (chunk !== undefined && chunk < 0) || (chunk === undefined && variant !== 'thumb' && variant !== 'full')) {
    res.status(400).json({ error: 'invalid_request' });
    return;
  }

  try {
    const client = await getUserClient(user.session);
    // Looking the message up in this chat is what keeps other chats' files out of reach.
    const [message] = await client.getMessages(instinctPeer(user), { ids: [id] });
    const info = message instanceof Api.Message ? describeMedia(message.media) : null;
    if (!(message instanceof Api.Message) || !info) {
      res.status(404).json({ error: 'not_found' });
      return;
    }
    const doc = documentOf(message);

    if (chunk !== undefined) {
      const size = doc?.size.toJSNumber() ?? 0;
      if (!doc || chunk * DOWNLOAD_CHUNK_SIZE >= size) {
        res.status(404).json({ error: 'not_found' });
        return;
      }
      const bytes = await downloadDocumentChunk(client, doc, chunk);
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Cache-Control', CACHE);
      res.status(200).send(bytes);
      return;
    }

    let bytes: Buffer | string | undefined;
    let type = 'image/jpeg';
    if (variant === 'thumb') {
      const thumb = doc ? largestThumbIndex(doc) : undefined;
      if (doc && thumb === undefined) {
        res.status(404).json({ error: 'not_found' });
        return;
      }
      // A photo is its own thumbnail: its largest size is well under a megabyte.
      bytes = await client.downloadMedia(message, doc ? { thumb } : {});
    } else {
      if (doc && doc.size.toJSNumber() > MAX_WHOLE_DOWNLOAD) {
        res.status(413).json({ error: 'too_large' });
        return;
      }
      bytes = await client.downloadMedia(message, {});
      const mime = doc?.mimeType || info.mime || '';
      // Only media types are served as themselves; anything else (HTML, SVG, scripts) as bytes.
      type = /^(image\/(jpeg|png|gif|webp)|video\/|audio\/)/.test(mime) ? mime : 'application/octet-stream';
    }
    if (!Buffer.isBuffer(bytes) || bytes.length === 0) {
      res.status(404).json({ error: 'not_found' });
      return;
    }
    res.setHeader('Content-Type', type);
    res.setHeader('Cache-Control', CACHE);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.status(200).send(bytes);
  } catch (error) {
    sendSessionError(res, error);
  }
}
