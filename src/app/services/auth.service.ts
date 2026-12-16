import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { MediaService } from './media.service';
import { PushService } from './push.service';
import { VoiceService } from './voice.service';
import {
  LoginErrorKey,
  LoginFailure,
  StartLoginResult,
  SubmitCodeResult,
  SubmitPasswordResult,
} from '../models/login.model';

export type AuthStatus = 'checking' | 'loggedIn' | 'loggedOut';

const KNOWN_ERRORS: readonly LoginErrorKey[] = [
  'wrong_access_code',
  'invalid_phone',
  'telegram_error',
  'not_configured',
  'no_pending_login',
  'invalid_code',
  'code_expired',
  'not_registered',
  'wrong_password',
];
const DEFAULT_RETRY_AFTER = 60;

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly push = inject(PushService);
  private readonly media = inject(MediaService);
  private readonly voice = inject(VoiceService);
  private pushKey: string | null = null;

  readonly status = signal<AuthStatus>('checking');
  readonly accessCodeRequired = signal(false);

  async check(): Promise<void> {
    try {
      const session = await firstValueFrom(
        this.http.get<{
          authenticated: boolean;
          accessCodeRequired: boolean;
          pushKey?: string | null;
          voice?: { stt?: unknown; tts?: unknown };
        }>('/api/session'),
      );
      this.accessCodeRequired.set(session.accessCodeRequired === true);
      this.pushKey = typeof session.pushKey === 'string' ? session.pushKey : null;
      this.voice.configure(session.voice);
      this.status.set(session.authenticated ? 'loggedIn' : 'loggedOut');
      if (session.authenticated) {
        void this.push.configure(this.pushKey);
      }
    } catch {
      this.status.set('loggedOut');
    }
  }

  async startLogin(phone: string, accessCode?: string): Promise<StartLoginResult> {
    const body = accessCode ? { phone, accessCode } : { phone };
    const result = await this.post<{ step: string }>('/api/login/start', body);
    if (!result.ok) {
      return result;
    }
    return result.body.step === 'code' ? { ok: true, next: 'code' } : this.unexpected();
  }

  async submitCode(code: string): Promise<SubmitCodeResult> {
    const result = await this.post<{ step: string }>('/api/login/code', { code });
    if (!result.ok) {
      return result;
    }
    if (result.body.step === 'password') {
      return { ok: true, next: 'password' };
    }
    return this.finish(result.body.step);
  }

  async submitPassword(password: string): Promise<SubmitPasswordResult> {
    const result = await this.post<{ step: string }>('/api/login/password', { password });
    if (!result.ok) {
      return result;
    }
    return this.finish(result.body.step);
  }

  async logout(): Promise<void> {
    try {
      await firstValueFrom(this.http.post('/api/logout', {}));
    } finally {
      await this.push.reset();
      this.media.clear();
      this.status.set('loggedOut');
    }
  }

  /** Called when the API answers 401, for example after the login cookie expired. */
  markLoggedOut(): void {
    this.push.state.set('hidden');
    this.media.clear();
    this.status.set('loggedOut');
  }

  private finish(step: string): { ok: true; next: 'done' } | LoginFailure {
    if (step !== 'done') {
      return this.unexpected();
    }
    this.status.set('loggedIn');
    void this.push.configure(this.pushKey);
    return { ok: true, next: 'done' };
  }

  private unexpected(): LoginFailure {
    return { ok: false, error: 'error' };
  }

  private async post<T>(url: string, body: object): Promise<{ ok: true; body: T } | LoginFailure> {
    try {
      return { ok: true, body: await firstValueFrom(this.http.post<T>(url, body)) };
    } catch (error) {
      return this.toFailure(error);
    }
  }

  private toFailure(error: unknown): LoginFailure {
    if (!(error instanceof HttpErrorResponse)) {
      return { ok: false, error: 'error' };
    }
    const payload: { error?: unknown; retryAfter?: unknown } | null =
      typeof error.error === 'object' ? error.error : null;
    const key = payload?.error;
    if (key === 'rate_limited') {
      const retryAfter =
        typeof payload?.retryAfter === 'number' && payload.retryAfter > 0
          ? payload.retryAfter
          : DEFAULT_RETRY_AFTER;
      return { ok: false, error: 'rate_limited', retryAfter };
    }
    const known = KNOWN_ERRORS.find((candidate) => candidate === key);
    return { ok: false, error: known ?? 'error' };
  }
}
