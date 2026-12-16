import bigInt from 'big-integer';
import { randomBytes } from 'node:crypto';
import { Api, type TelegramClient } from 'telegram';

export type MediaKind =
  | 'photo'
  | 'image'
  | 'video'
  | 'animation'
  | 'voice'
  | 'audio'
  | 'sticker'
  | 'file'
  | 'location'
  | 'contact'
  | 'poll'
  | 'unsupported';

export interface MediaInfo {
  kind: MediaKind;
  name?: string;
  mime?: string;
  /** Bytes of the main file. */
  size?: number;
  width?: number;
  height?: number;
  /** Seconds, for video and audio. */
  duration?: number;
  /** True when a thumbnail can be fetched with `variant=thumb`. */
  thumb?: boolean;
  /** Short text that stands in for the media: a sticker's emoji, a contact's name. */
  label?: string;
}

/** Telegram's upload part size; every part but the last must be exactly this long. */
export const UPLOAD_PART_SIZE = 512 * 1024;
/** Files above this go up as "big" files (saveBigFilePart / InputFileBig). */
export const BIG_FILE_THRESHOLD = 10 * 1024 * 1024;
/** 2000 MB, Telegram's limit for accounts without Premium. */
export const MAX_UPLOAD_PARTS = 4000;
/** One download chunk the app asks for; two Telegram requests of 512 KB. */
export const DOWNLOAD_CHUNK_SIZE = 1024 * 1024;
const TELEGRAM_REQUEST_SIZE = 512 * 1024;
/** Stays under Vercel's 4.5 MB response limit. */
export const MAX_WHOLE_DOWNLOAD = 4 * 1024 * 1024;

function photoDimensions(sizes: Api.TypePhotoSize[]): {
  width?: number;
  height?: number;
  size?: number;
} {
  let best: { width?: number; height?: number; size?: number } = {};
  for (const size of sizes) {
    if (size instanceof Api.PhotoSize) {
      best = { width: size.w, height: size.h, size: size.size };
    } else if (size instanceof Api.PhotoSizeProgressive) {
      best = { width: size.w, height: size.h, size: Math.max(...size.sizes) };
    }
  }
  return best;
}

/** What the app needs to show a message's attachment; null for none or a link preview. */
export function describeMedia(media: Api.TypeMessageMedia | undefined): MediaInfo | null {
  if (
    !media ||
    media instanceof Api.MessageMediaEmpty ||
    media instanceof Api.MessageMediaWebPage
  ) {
    return null;
  }
  if (media instanceof Api.MessageMediaPhoto) {
    if (!(media.photo instanceof Api.Photo)) {
      return { kind: 'unsupported' };
    }
    return { kind: 'photo', mime: 'image/jpeg', ...photoDimensions(media.photo.sizes) };
  }
  if (media instanceof Api.MessageMediaDocument) {
    return describeDocument(media.document);
  }
  if (
    media instanceof Api.MessageMediaGeo ||
    media instanceof Api.MessageMediaGeoLive ||
    media instanceof Api.MessageMediaVenue
  ) {
    return {
      kind: 'location',
      label: media instanceof Api.MessageMediaVenue ? media.title : undefined,
    };
  }
  if (media instanceof Api.MessageMediaContact) {
    return { kind: 'contact', label: [media.firstName, media.lastName].filter(Boolean).join(' ') };
  }
  if (media instanceof Api.MessageMediaPoll) {
    const question: unknown = media.poll.question;
    const label =
      typeof question === 'string' ? question : (question as { text?: string } | null)?.text;
    return { kind: 'poll', label };
  }
  if (media instanceof Api.MessageMediaDice) {
    return { kind: 'sticker', label: media.emoticon };
  }
  return { kind: 'unsupported' };
}

function describeDocument(doc: Api.TypeDocument | undefined): MediaInfo {
  if (!(doc instanceof Api.Document)) {
    return { kind: 'unsupported' };
  }
  const info: MediaInfo = {
    kind: 'file',
    mime: doc.mimeType,
    size: doc.size.toJSNumber(),
    thumb: (doc.thumbs ?? []).some((t) => !(t instanceof Api.PhotoPathSize)),
  };
  let sticker = false;
  let animated = false;
  for (const attr of doc.attributes) {
    if (attr instanceof Api.DocumentAttributeFilename) {
      info.name = attr.fileName;
    } else if (attr instanceof Api.DocumentAttributeSticker) {
      sticker = true;
      info.label = attr.alt;
    } else if (attr instanceof Api.DocumentAttributeAnimated) {
      animated = true;
    } else if (attr instanceof Api.DocumentAttributeVideo) {
      info.kind = 'video';
      info.width = attr.w;
      info.height = attr.h;
      info.duration = Math.round(attr.duration);
    } else if (attr instanceof Api.DocumentAttributeAudio) {
      info.kind = attr.voice ? 'voice' : 'audio';
      info.duration = attr.duration;
      if (!attr.voice && (attr.title || attr.performer)) {
        info.label = [attr.performer, attr.title].filter(Boolean).join(' – ');
      }
    } else if (attr instanceof Api.DocumentAttributeImageSize) {
      info.width ??= attr.w;
      info.height ??= attr.h;
    }
  }
  if (sticker) {
    info.kind = 'sticker';
  } else if (animated) {
    info.kind = 'animation';
  } else if (info.kind === 'file' && doc.mimeType.startsWith('image/')) {
    info.kind = 'image';
  }
  return info;
}

/** The document inside a message, if it has one. */
export function documentOf(message: Api.Message): Api.Document | undefined {
  const media = message.media;
  return media instanceof Api.MessageMediaDocument && media.document instanceof Api.Document
    ? media.document
    : undefined;
}

/** Index of the largest usable thumbnail, as GramJS's `downloadMedia({ thumb })` counts them. */
export function largestThumbIndex(doc: Api.Document): number | undefined {
  const usable = (doc.thumbs ?? []).filter((t) => !(t instanceof Api.PhotoPathSize));
  return usable.length ? usable.length - 1 : undefined;
}

/** Bytes [chunk * 1 MB, (chunk + 1) * 1 MB) of a document, read on the DC that stores it. */
export async function downloadDocumentChunk(
  client: TelegramClient,
  doc: Api.Document,
  chunk: number,
): Promise<Buffer> {
  const location = new Api.InputDocumentFileLocation({
    id: doc.id,
    accessHash: doc.accessHash,
    fileReference: doc.fileReference,
    thumbSize: '',
  });
  const start = chunk * DOWNLOAD_CHUNK_SIZE;
  const size = doc.size.toJSNumber();
  const offsets: number[] = [];
  for (
    let offset = start;
    offset < Math.min(start + DOWNLOAD_CHUNK_SIZE, size);
    offset += TELEGRAM_REQUEST_SIZE
  ) {
    offsets.push(offset);
  }
  const sender = await client.getSender(doc.dcId);
  const parts = await Promise.all(
    offsets.map(async (offset) => {
      const result = await client.invokeWithSender(
        new Api.upload.GetFile({
          location,
          offset: bigInt(offset),
          limit: TELEGRAM_REQUEST_SIZE,
          precise: false,
        }),
        sender,
      );
      if (!(result instanceof Api.upload.File)) {
        throw new Error('CDN downloads are not supported');
      }
      return result.bytes;
    }),
  );
  return Buffer.concat(parts);
}

export interface UploadedFile {
  /** Decimal string of the 64-bit id the app chose for the upload. */
  id: string;
  parts: number;
  name: string;
  mime: string;
  size: number;
  /** Send an image as a compressed photo rather than a file. */
  asPhoto: boolean;
  /** For videos, read by the app from the file. */
  video?: { duration: number; width: number; height: number };
  /** For audio, read by the app from the file. */
  audio?: { duration: number; voice: boolean };
}

const FILE_ID = /^[1-9]\d{0,18}$/;
const MAX_NAME = 255;

/** Validates the `file` field of a send request, or returns undefined. */
export function parseUploadedFile(raw: unknown): UploadedFile | undefined {
  if (!raw || typeof raw !== 'object') {
    return undefined;
  }
  const f = raw as Record<string, unknown>;
  const size = f['size'];
  const parts = f['parts'];
  if (
    typeof f['id'] !== 'string' ||
    !FILE_ID.test(f['id']) ||
    typeof size !== 'number' ||
    !Number.isInteger(size) ||
    size <= 0 ||
    typeof parts !== 'number' ||
    parts !== Math.ceil(size / UPLOAD_PART_SIZE) ||
    parts > MAX_UPLOAD_PARTS
  ) {
    return undefined;
  }
  const name =
    typeof f['name'] === 'string' && f['name'].trim()
      ? f['name'].trim().slice(0, MAX_NAME)
      : 'file';
  const mime =
    typeof f['mime'] === 'string' && /^[\w.+-]+\/[\w.+-]+$/.test(f['mime'])
      ? f['mime']
      : 'application/octet-stream';
  const num = (value: unknown): number =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;
  const video = f['video'] as Record<string, unknown> | undefined;
  const audio = f['audio'] as Record<string, unknown> | undefined;
  return {
    id: f['id'],
    parts,
    name,
    mime,
    size,
    asPhoto: f['asPhoto'] === true && size <= BIG_FILE_THRESHOLD,
    video:
      video && typeof video === 'object'
        ? {
            duration: num(video['duration']),
            width: Math.round(num(video['width'])),
            height: Math.round(num(video['height'])),
          }
        : undefined,
    audio:
      audio && typeof audio === 'object'
        ? { duration: Math.round(num(audio['duration'])), voice: audio['voice'] === true }
        : undefined,
  };
}

/** The media to send for a file whose parts were all saved with /api/upload. */
export function inputMediaFor(file: UploadedFile): Api.TypeInputMedia {
  const big = file.size > BIG_FILE_THRESHOLD;
  const input = big
    ? new Api.InputFileBig({ id: bigInt(file.id), parts: file.parts, name: file.name })
    : new Api.InputFile({ id: bigInt(file.id), parts: file.parts, name: file.name, md5Checksum: '' });

  if (file.asPhoto) {
    return new Api.InputMediaUploadedPhoto({ file: input });
  }
  const attributes: Api.TypeDocumentAttribute[] = [
    new Api.DocumentAttributeFilename({ fileName: file.name }),
  ];
  if (file.video && file.mime.startsWith('video/')) {
    attributes.push(
      new Api.DocumentAttributeVideo({
        duration: file.video.duration,
        w: file.video.width,
        h: file.video.height,
        supportsStreaming: true,
      }),
    );
  } else if (file.audio && file.mime.startsWith('audio/')) {
    attributes.push(
      new Api.DocumentAttributeAudio({
        duration: file.audio.duration,
        voice: file.audio.voice,
      }),
    );
  }
  return new Api.InputMediaUploadedDocument({
    file: input,
    mimeType: file.mime,
    attributes,
    // Keep images the user chose to send uncompressed as files, as Telegram does.
    forceFile: file.mime.startsWith('image/'),
  });
}

/** Sends the media with an optional caption and returns the message Telegram created. */
export async function sendMedia(
  client: TelegramClient,
  peer: Api.TypeInputPeer,
  media: Api.TypeInputMedia,
  caption: string,
): Promise<Api.Message> {
  const request = new Api.messages.SendMedia({
    peer,
    media,
    message: caption,
    randomId: bigInt(randomBytes(8).readBigInt64BE().toString()),
  });
  const result = await client.invoke(request);
  const message = client._getResponseMessage(request, result, peer);
  if (!(message instanceof Api.Message)) {
    throw new Error('Telegram did not return the sent message');
  }
  return message;
}
