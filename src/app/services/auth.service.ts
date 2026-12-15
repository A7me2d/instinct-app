import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';

export type AuthStatus = 'checking' | 'loggedIn' | 'loggedOut';
export type LoginResult = 'ok' | 'wrong' | 'error';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);

  readonly status = signal<AuthStatus>('checking');

  async check(): Promise<void> {
    try {
      const session = await firstValueFrom(
        this.http.get<{ authenticated: boolean }>('/api/session'),
      );
      this.status.set(session.authenticated ? 'loggedIn' : 'loggedOut');
    } catch {
      this.status.set('loggedOut');
    }
  }

  async login(password: string): Promise<LoginResult> {
    try {
      await firstValueFrom(this.http.post('/api/login', { password }));
      this.status.set('loggedIn');
      return 'ok';
    } catch (error) {
      return error instanceof HttpErrorResponse && error.status === 401 ? 'wrong' : 'error';
    }
  }

  async logout(): Promise<void> {
    try {
      await firstValueFrom(this.http.post('/api/logout', {}));
    } finally {
      this.status.set('loggedOut');
    }
  }

  /** Called when the API answers 401, for example after the login cookie expired. */
  markLoggedOut(): void {
    this.status.set('loggedOut');
  }
}
