import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { DOCUMENT, Injectable, inject, signal } from '@angular/core';
import { Subject, firstValueFrom } from 'rxjs';
import { ChatMessage } from '../models/chat-message.model';
import {
  UPLOAD_PART_SIZE,
  describeLocalFile,
  randomFileId,
  readImageSize,
  readPlaybackInfo,
  sendsAsPhoto,
} from '../utils/files.util';
import { AuthService } from './auth.service';
import { PushService } from './push.service';

/** Poll fast while Instinct is answering, slowly otherwise. */
const FAST_POLL_MS = 2000;
const SLOW_POLL_MS = 8000;
/** During a call, replies should be heard as soon as they arrive. */
const LIVE_POLL_MS = 1000;
/** A message this long after the user last wrote is Instinct reaching out on its own. */
export const PROACTIVE_AFTER_SECONDS = 3 * 60;
/** Stop showing "typing" if no answer came in this long. */
const REPLY_TIMEOUT_MS = 2 * 60 * 1000;
const PARALLEL_PARTS = 4;
const PART_RETRIES = 3;

export type ChatError = 'connection' | 'rate_limited' | null;

/** What a message still being sent needs to be sent again. */
interface Outgoing {
  text: string;
  file?: File;
}

@Injectable({ providedIn: 'root' })
export class ChatService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly push = inject(PushService);
  private readonly document = inject(DOCUMENT);

  readonly messages = signal<ChatMessage[]>([]);
  readonly loaded = signal(false);
  readonly awaitingReply = signal(false);
  readonly error = signal<ChatError>(null);
  /** Messages Instinct sent on its own (not replies) while the app was open: it rings for these. */
  readonly proactive = new Subject<ChatMessage[]>();
  private live = false;

  private running = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private awaitingSince = 0;
  private polling = false;
  private readonly outgoing = new Map<number, Outgoing>();
  private lastTempId = 0;

  private readonly onVisibilityChange = () => {
    if (this.document.visibilityState === 'visible') {
      this.push.clearDelivered();
      void this.poll();
    } else {
      this.push.markSeen(this.lastConfirmedId());
    }
  };

  start(): void {
    if (this.running) {
      return;
    }
    this.running = true;
    this.document.addEventListener('visibilitychange', this.onVisibilityChange);
    this.push.clearDelivered();
    void this.poll();
  }

  stop(): void {
    this.running = false;
    this.live = false;
    clearTimeout(this.timer);
    this.document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.messages().forEach((m) => m.localUrl && URL.revokeObjectURL(m.localUrl));
    this.messages.set([]);
    this.outgoing.clear();
    this.loaded.set(false);
    this.awaitingReply.set(false);
    this.error.set(null);
  }

  /** Resolves to whether the message reached Telegram. */
  async send(text: string): Promise<boolean> {
    const trimmed = text.trim();
    if (!trimmed) {
      return false;
    }
    const tempId = this.addPending({ text: trimmed, media: null });
    this.outgoing.set(tempId, { text: trimmed });
    return this.deliver(tempId);
  }

  /** Polls every second while a call is on. */
  setLive(live: boolean): void {
    this.live = live;
    if (live) {
      void this.poll();
    }
  }

  /** Sends each file as its own message; the caption goes with the first one. */
  async sendFiles(files: File[], caption: string): Promise<void> {
    const text = caption.trim();
    const pending = await Promise.all(
      files.map(async (file, index) => {
        const size = await readImageSize(file);
        const showsLocally = file.type.startsWith('image/') || file.type.startsWith('video/');
        const tempId = this.addPending({
          text: index === 0 ? text : '',
          media: describeLocalFile(file, size),
          progress: 0,
          localUrl: showsLocally ? URL.createObjectURL(file) : undefined,
        });
        this.outgoing.set(tempId, { text: index === 0 ? text : '', file });
        return tempId;
      }),
    );
    // One at a time, so they arrive in the order they were picked.
    for (const tempId of pending) {
      await this.deliver(tempId);
    }
  }

  async retry(message: ChatMessage): Promise<void> {
    this.patch(message.id, { status: 'sending', progress: message.media ? 0 : undefined });
    await this.deliver(message.id);
  }

  private addPending(fields: Pick<ChatMessage, 'text' | 'media' | 'progress' | 'localUrl'>): number {
    // Unique even when several files are added in the same millisecond.
    this.lastTempId = Math.min(this.lastTempId - 1, -Date.now());
    const tempId = this.lastTempId;
    this.messages.update((list) => [
      ...list,
      { id: tempId, out: true, date: Math.floor(Date.now() / 1000), status: 'sending', ...fields },
    ]);
    return tempId;
  }

  private patch(id: number, fields: Partial<ChatMessage>): void {
    this.messages.update((list) => list.map((m) => (m.id === id ? { ...m, ...fields } : m)));
  }

  private async deliver(tempId: number): Promise<boolean> {
    const outgoing = this.outgoing.get(tempId);
    if (!outgoing) {
      return false;
    }
    try {
      const body = outgoing.file
        ? { text: outgoing.text, file: await this.upload(tempId, outgoing.file) }
        : { text: outgoing.text };
      const { message } = await firstValueFrom(
        this.http.post<{ message: ChatMessage }>('/api/send', body),
      );
      this.outgoing.delete(tempId);
      this.messages.update((list) => {
        const temp = list.find((m) => m.id === tempId);
        const withoutTemp = list.filter((m) => m.id !== tempId);
        // Keep showing the local copy so the picture doesn't flash while it loads from the server.
        const confirmed = { ...message, localUrl: temp?.localUrl };
        return withoutTemp.some((m) => m.id === message.id)
          ? withoutTemp
          : sortMessages([...withoutTemp, confirmed]);
      });
      this.awaitingReply.set(true);
      this.awaitingSince = Date.now();
      this.error.set(null);
      this.schedule(this.live ? LIVE_POLL_MS : FAST_POLL_MS);
      return true;
    } catch (error) {
      this.patch(tempId, { status: 'failed' });
      this.handleError(error);
      return false;
    }
  }

  /** Uploads the file to Telegram in 512 KB parts and returns what /api/send needs. */
  private async upload(tempId: number, file: File): Promise<object> {
    const id = randomFileId();
    const parts = Math.ceil(file.size / UPLOAD_PART_SIZE);
    const playback = await readPlaybackInfo(file);
    let next = 0;
    let done = 0;
    const worker = async () => {
      while (next < parts) {
        const part = next++;
        const blob = file.slice(
          part * UPLOAD_PART_SIZE,
          (part + 1) * UPLOAD_PART_SIZE,
          'application/octet-stream',
        );
        await this.uploadPart(blob, { id, part, parts, size: file.size });
        done++;
        this.patch(tempId, { progress: done / parts });
      }
    };
    await Promise.all(Array.from({ length: Math.min(PARALLEL_PARTS, parts) }, worker));
    return {
      id,
      parts,
      name: file.name || 'file',
      mime: file.type || 'application/octet-stream',
      size: file.size,
      asPhoto: sendsAsPhoto(file),
      video: file.type.startsWith('video/') && playback ? playback : undefined,
      audio:
        file.type.startsWith('audio/') && playback
          ? { duration: playback.duration, voice: false }
          : undefined,
    };
  }

  private async uploadPart(
    blob: Blob,
    params: { id: string; part: number; parts: number; size: number },
    attempt = 0,
  ): Promise<void> {
    try {
      await firstValueFrom(
        this.http.post('/api/upload', blob, {
          params,
          headers: { 'Content-Type': 'application/octet-stream' },
        }),
      );
    } catch (error) {
      const status = error instanceof HttpErrorResponse ? error.status : 0;
      if (attempt + 1 >= PART_RETRIES || status === 400 || status === 401) {
        throw error;
      }
      const wait = status === 429 ? 3000 : 700 * (attempt + 1);
      await new Promise((resolve) => setTimeout(resolve, wait));
      await this.uploadPart(blob, params, attempt + 1);
    }
  }

  private async poll(): Promise<void> {
    clearTimeout(this.timer);
    if (!this.running || this.polling || this.document.visibilityState !== 'visible') {
      return;
    }
    this.polling = true;
    try {
      const after = this.lastConfirmedId();
      const { messages } = await firstValueFrom(
        this.http.get<{ messages: ChatMessage[] }>('/api/messages', {
          params: after > 0 ? { after } : {},
        }),
      );
      this.merge(messages);
      this.loaded.set(true);
      this.error.set(null);
    } catch (error) {
      this.handleError(error);
    } finally {
      this.polling = false;
    }

    if (this.awaitingReply() && Date.now() - this.awaitingSince > REPLY_TIMEOUT_MS) {
      this.awaitingReply.set(false);
    }
    this.schedule(this.live ? LIVE_POLL_MS : this.awaitingReply() ? FAST_POLL_MS : SLOW_POLL_MS);
  }

  private schedule(delay: number): void {
    clearTimeout(this.timer);
    if (this.running) {
      this.timer = setTimeout(() => void this.poll(), delay);
    }
  }

  private merge(incoming: ChatMessage[]): void {
    if (incoming.length === 0) {
      return;
    }
    const wasAwaiting = this.awaitingReply();
    const initial = !this.loaded();
    if (incoming.some((m) => !m.out)) {
      this.awaitingReply.set(false);
    }
    const known = new Set(this.messages().map((m) => m.id));
    const fresh = incoming.filter((m) => !known.has(m.id));
    if (fresh.length) {
      this.messages.update((list) => sortMessages([...list, ...fresh]));
    }
    const freshIncoming = fresh.filter((m) => !m.out);
    if (!initial && !wasAwaiting && freshIncoming.length) {
      const first = freshIncoming[0];
      const lastOut = this.messages()
        .filter((m) => m.out && m.id > 0 && m.id < first.id)
        .reduce((latest, m) => Math.max(latest, m.date), 0);
      if (first.date - lastOut > PROACTIVE_AFTER_SECONDS) {
        this.proactive.next(freshIncoming);
      }
    }
    // The user is looking at these, so no notification should announce them.
    if (this.document.visibilityState === 'visible') {
      this.push.markSeen(this.lastConfirmedId());
    }
  }

  private lastConfirmedId(): number {
    return this.messages().reduce((max, m) => (m.id > max ? m.id : max), 0);
  }

  private handleError(error: unknown): void {
    if (error instanceof HttpErrorResponse) {
      if (error.status === 401) {
        this.auth.markLoggedOut();
        return;
      }
      if (error.status === 429) {
        this.error.set('rate_limited');
        return;
      }
    }
    this.error.set('connection');
  }
}

/** Confirmed messages by id, then the ones still being sent, in the order they were written. */
function sortMessages(list: ChatMessage[]): ChatMessage[] {
  const confirmed = list.filter((m) => m.id > 0).sort((a, b) => a.id - b.id);
  const pending = list.filter((m) => m.id <= 0).sort((a, b) => b.id - a.id);
  return [...confirmed, ...pending];
}
