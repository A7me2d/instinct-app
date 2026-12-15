import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { DOCUMENT, Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ChatMessage } from '../models/chat-message.model';
import { AuthService } from './auth.service';

/** Poll fast while Instinct is answering, slowly otherwise. */
const FAST_POLL_MS = 2000;
const SLOW_POLL_MS = 8000;
/** Stop showing "typing" if no answer came in this long. */
const REPLY_TIMEOUT_MS = 2 * 60 * 1000;

export type ChatError = 'connection' | 'rate_limited' | null;

@Injectable({ providedIn: 'root' })
export class ChatService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly document = inject(DOCUMENT);

  readonly messages = signal<ChatMessage[]>([]);
  readonly loaded = signal(false);
  readonly awaitingReply = signal(false);
  readonly error = signal<ChatError>(null);

  private running = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private awaitingSince = 0;
  private polling = false;

  private readonly onVisibilityChange = () => {
    if (this.document.visibilityState === 'visible') {
      void this.poll();
    }
  };

  start(): void {
    if (this.running) {
      return;
    }
    this.running = true;
    this.document.addEventListener('visibilitychange', this.onVisibilityChange);
    void this.poll();
  }

  stop(): void {
    this.running = false;
    clearTimeout(this.timer);
    this.document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.messages.set([]);
    this.loaded.set(false);
    this.awaitingReply.set(false);
    this.error.set(null);
  }

  async send(text: string): Promise<void> {
    const trimmed = text.trim();
    if (!trimmed) {
      return;
    }
    const tempId = -Date.now();
    this.messages.update((list) => [
      ...list,
      {
        id: tempId,
        out: true,
        text: trimmed,
        date: Math.floor(Date.now() / 1000),
        hasMedia: false,
        status: 'sending',
      },
    ]);
    await this.deliver(tempId, trimmed);
  }

  async retry(message: ChatMessage): Promise<void> {
    this.messages.update((list) =>
      list.map((m) => (m.id === message.id ? { ...m, status: 'sending' } : m)),
    );
    await this.deliver(message.id, message.text);
  }

  private async deliver(tempId: number, text: string): Promise<void> {
    try {
      const { message } = await firstValueFrom(
        this.http.post<{ message: ChatMessage }>('/api/send', { text }),
      );
      this.messages.update((list) => {
        const withoutTemp = list.filter((m) => m.id !== tempId);
        return withoutTemp.some((m) => m.id === message.id)
          ? withoutTemp
          : sortMessages([...withoutTemp, message]);
      });
      this.awaitingReply.set(true);
      this.awaitingSince = Date.now();
      this.error.set(null);
      this.schedule(FAST_POLL_MS);
    } catch (error) {
      this.messages.update((list) =>
        list.map((m) => (m.id === tempId ? { ...m, status: 'failed' } : m)),
      );
      this.handleError(error);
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
    this.schedule(this.awaitingReply() ? FAST_POLL_MS : SLOW_POLL_MS);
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
    if (incoming.some((m) => !m.out)) {
      this.awaitingReply.set(false);
    }
    this.messages.update((list) => {
      const known = new Set(list.map((m) => m.id));
      const fresh = incoming.filter((m) => !known.has(m.id));
      return fresh.length ? sortMessages([...list, ...fresh]) : list;
    });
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
  const pending = list.filter((m) => m.id <= 0);
  return [...confirmed, ...pending];
}
