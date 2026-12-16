import { MediaInfo, MediaKind } from '../models/chat-message.model';

/** Telegram's upload part size; every part but the last is exactly this long. */
export const UPLOAD_PART_SIZE = 512 * 1024;
/** 2000 MB, Telegram's limit without Premium. */
export const MAX_FILE_SIZE = 4000 * UPLOAD_PART_SIZE;
/** Telegram compresses images up to this size into photos. */
const MAX_PHOTO_SIZE = 10 * 1024 * 1024;
/** Files the server sends back in one piece; bigger ones come in 1 MB chunks. */
export const MAX_WHOLE_DOWNLOAD = 4 * 1024 * 1024;
export const DOWNLOAD_CHUNK_SIZE = 1024 * 1024;

const PHOTO_TYPES = /^image\/(jpeg|png|webp)$/;

/** Whether an image goes out compressed, as a photo, the way Telegram sends picked pictures. */
export function sendsAsPhoto(file: File): boolean {
  return PHOTO_TYPES.test(file.type) && file.size <= MAX_PHOTO_SIZE;
}

export function kindOfFile(file: File): MediaKind {
  if (sendsAsPhoto(file)) {
    return 'photo';
  }
  if (file.type.startsWith('image/')) {
    return 'image';
  }
  if (file.type.startsWith('video/')) {
    return 'video';
  }
  if (file.type.startsWith('audio/')) {
    return 'audio';
  }
  return 'file';
}

/** A random positive 63-bit number as a decimal string, for Telegram's file id. */
export function randomFileId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  bytes[0] &= 0x7f;
  let value = 0n;
  for (const byte of bytes) {
    value = (value << 8n) | BigInt(byte);
  }
  return (value === 0n ? 1n : value).toString();
}

export interface PlaybackInfo {
  duration: number;
  width: number;
  height: number;
}

/** Reads a video's or audio file's length and size from the browser, or undefined if it can't. */
export function readPlaybackInfo(file: File): Promise<PlaybackInfo | undefined> {
  const tag = file.type.startsWith('video/') ? 'video' : file.type.startsWith('audio/') ? 'audio' : '';
  if (!tag) {
    return Promise.resolve(undefined);
  }
  return new Promise((resolve) => {
    const element = document.createElement(tag) as HTMLVideoElement;
    const url = URL.createObjectURL(file);
    const done = (info: PlaybackInfo | undefined) => {
      clearTimeout(timer);
      URL.revokeObjectURL(url);
      element.removeAttribute('src');
      resolve(info);
    };
    const timer = setTimeout(() => done(undefined), 4000);
    element.preload = 'metadata';
    element.muted = true;
    element.onloadedmetadata = () =>
      done({
        duration: Number.isFinite(element.duration) ? element.duration : 0,
        width: element.videoWidth ?? 0,
        height: element.videoHeight ?? 0,
      });
    element.onerror = () => done(undefined);
    element.src = url;
  });
}

/** What an image is, for laying it out before it loads. */
export function readImageSize(file: File): Promise<{ width: number; height: number } | undefined> {
  if (!file.type.startsWith('image/')) {
    return Promise.resolve(undefined);
  }
  return createImageBitmap(file).then(
    (bitmap) => {
      const size = { width: bitmap.width, height: bitmap.height };
      bitmap.close();
      return size;
    },
    () => undefined,
  );
}

export function describeLocalFile(file: File, size?: { width: number; height: number }): MediaInfo {
  return {
    kind: kindOfFile(file),
    name: file.name,
    mime: file.type || 'application/octet-stream',
    size: file.size,
    width: size?.width,
    height: size?.height,
  };
}

const units = ['B', 'KB', 'MB', 'GB'];

export function formatBytes(bytes: number | undefined): string {
  if (!bytes || bytes < 0) {
    return '';
  }
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value >= 10 || unit === 0 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

export function formatDuration(seconds: number | undefined): string {
  const total = Math.max(0, Math.round(seconds ?? 0));
  const s = String(total % 60).padStart(2, '0');
  const m = Math.floor(total / 60);
  return m >= 60 ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/** The file's extension in capitals, for a file icon; empty when it has none. */
export function extensionOf(name: string | undefined): string {
  const match = /\.([a-z0-9]{1,5})$/i.exec(name ?? '');
  return match ? match[1].toUpperCase() : '';
}
