import { HttpClient } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ChatMessage } from '../models/chat-message.model';
import { DOWNLOAD_CHUNK_SIZE, MAX_WHOLE_DOWNLOAD } from '../utils/files.util';

const PARALLEL_CHUNKS = 3;

export function mediaUrl(id: number, variant: 'thumb' | 'full'): string {
  return `/api/media?id=${id}&variant=${variant}`;
}

/** Downloads attachments, keeps them for the session, and saves them to the device. */
@Injectable({ providedIn: 'root' })
export class MediaService {
  private readonly http = inject(HttpClient);

  /** Download progress from 0 to 1, by message id, while a download runs. */
  readonly progress = signal<ReadonlyMap<number, number>>(new Map());
  private readonly blobs = new Map<number, Promise<Blob>>();
  private readonly urls = new Map<number, string>();

  /** An object URL for the message's whole file, downloading it first if needed. */
  async objectUrl(message: ChatMessage): Promise<string> {
    if (message.localUrl) {
      return message.localUrl;
    }
    const known = this.urls.get(message.id);
    if (known) {
      return known;
    }
    const url = URL.createObjectURL(await this.blob(message));
    this.urls.set(message.id, url);
    return url;
  }

  isDownloaded(id: number): boolean {
    return this.urls.has(id);
  }

  blob(message: ChatMessage): Promise<Blob> {
    let pending = this.blobs.get(message.id);
    if (!pending) {
      pending = this.download(message).finally(() => this.setProgress(message.id, undefined));
      pending.catch(() => this.blobs.delete(message.id));
      this.blobs.set(message.id, pending);
    }
    return pending;
  }

  /** Shares the file on phones (so it can go to Files or Photos), downloads it elsewhere. */
  async save(message: ChatMessage): Promise<void> {
    const blob = await this.blob(message);
    const name = message.media?.name || defaultName(message);
    const file = new File([blob], name, { type: blob.type || message.media?.mime || '' });
    const touch = matchMedia('(pointer: coarse)').matches;
    const activation = (navigator as { userActivation?: { isActive: boolean } }).userActivation;
    if (touch && navigator.canShare?.({ files: [file] }) && activation?.isActive !== false) {
      try {
        await navigator.share({ files: [file] });
        return;
      } catch (error) {
        if ((error as DOMException)?.name === 'AbortError') {
          return;
        }
      }
    }
    const url = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  /** Forgets everything downloaded, on logout. */
  clear(): void {
    this.urls.forEach((url) => URL.revokeObjectURL(url));
    this.urls.clear();
    this.blobs.clear();
    this.progress.set(new Map());
  }

  private async download(message: ChatMessage): Promise<Blob> {
    const size = message.media?.size ?? 0;
    const type = message.media?.mime || 'application/octet-stream';
    if (message.media?.kind === 'photo' || size <= MAX_WHOLE_DOWNLOAD) {
      this.setProgress(message.id, 0);
      const blob = await firstValueFrom(
        this.http.get(mediaUrl(message.id, 'full'), { responseType: 'blob' }),
      );
      return blob.type ? blob : new Blob([blob], { type });
    }

    const count = Math.ceil(size / DOWNLOAD_CHUNK_SIZE);
    const chunks: ArrayBuffer[] = new Array(count);
    let done = 0;
    let next = 0;
    this.setProgress(message.id, 0);
    const worker = async () => {
      while (next < count) {
        const index = next++;
        chunks[index] = await this.fetchChunk(message.id, index);
        done++;
        this.setProgress(message.id, done / count);
      }
    };
    await Promise.all(Array.from({ length: Math.min(PARALLEL_CHUNKS, count) }, worker));
    return new Blob(chunks, { type });
  }

  private async fetchChunk(id: number, chunk: number, attempt = 0): Promise<ArrayBuffer> {
    try {
      return await firstValueFrom(
        this.http.get('/api/media', {
          params: { id, chunk },
          responseType: 'arraybuffer',
        }),
      );
    } catch (error) {
      if (attempt >= 2) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 800 * (attempt + 1)));
      return this.fetchChunk(id, chunk, attempt + 1);
    }
  }

  private setProgress(id: number, value: number | undefined): void {
    this.progress.update((current) => {
      const copy = new Map(current);
      if (value === undefined) {
        copy.delete(id);
      } else {
        copy.set(id, value);
      }
      return copy;
    });
  }
}

function defaultName(message: ChatMessage): string {
  const mime = message.media?.mime ?? '';
  const ext = mime.split('/')[1]?.replace(/[^a-z0-9]/gi, '').slice(0, 5) || 'bin';
  const kind = message.media?.kind === 'photo' ? 'photo' : 'file';
  return `instinct-${kind}-${message.id}.${ext === 'jpeg' ? 'jpg' : ext}`;
}
