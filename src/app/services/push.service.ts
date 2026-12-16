import { HttpClient } from '@angular/common/http';
import { DOCUMENT, Injectable, inject, signal } from '@angular/core';
import { SwPush } from '@angular/service-worker';
import { firstValueFrom } from 'rxjs';

/**
 * - hidden: the server has no notifications set up, so nothing is shown
 * - install: iPhone/iPad in Safari; notifications need the app added to the Home Screen first
 * - unsupported: this browser can't receive them
 * - blocked: the user said no; only the device settings can change that
 */
export type PushState = 'hidden' | 'install' | 'unsupported' | 'blocked' | 'off' | 'on' | 'busy';

export type PushResult = 'on' | 'off' | 'install' | 'unsupported' | 'blocked' | 'error';

@Injectable({ providedIn: 'root' })
export class PushService {
  private readonly http = inject(HttpClient);
  private readonly swPush = inject(SwPush);
  private readonly window = inject(DOCUMENT).defaultView;

  readonly state = signal<PushState>('hidden');
  private key: string | null = null;
  private lastSeen = 0;

  /** Called once the session is known, with the server's VAPID key (null when not set up). */
  async configure(key: string | null): Promise<void> {
    this.key = key;
    if (!key) {
      this.state.set('hidden');
      return;
    }
    if (!this.supported()) {
      this.state.set(isIos() && !isStandalone() ? 'install' : 'unsupported');
      return;
    }
    if (Notification.permission === 'denied') {
      this.state.set('blocked');
      return;
    }
    const subscription = await firstValueFrom(this.swPush.subscription).catch(() => null);
    if (subscription && Notification.permission === 'granted') {
      this.state.set('on');
      // Keep the server's copy current: the browser may have rotated the subscription.
      void this.register(subscription).catch(() => undefined);
    } else {
      this.state.set('off');
    }
  }

  /** Must run straight from a tap: iOS only asks for permission inside a user gesture. */
  async toggle(): Promise<PushResult> {
    switch (this.state()) {
      case 'on':
        return this.disable();
      case 'off':
        return this.enable();
      case 'install':
        return 'install';
      case 'blocked':
        return 'blocked';
      default:
        return 'unsupported';
    }
  }

  /** Tells the server the user has seen messages up to `id`, so they aren't announced. */
  markSeen(id: number): void {
    if (this.state() !== 'on' || id <= this.lastSeen) {
      return;
    }
    this.lastSeen = id;
    const body = JSON.stringify({ id });
    const sent = navigator.sendBeacon?.('/api/push/seen', new Blob([body], { type: 'application/json' }));
    if (!sent) {
      void firstValueFrom(this.http.post('/api/push/seen', { id })).catch(() => undefined);
    }
  }

  /** Clears notifications already on screen and the app icon's badge. */
  clearDelivered(): void {
    const nav = this.window?.navigator as (Navigator & { clearAppBadge?: () => Promise<void> }) | undefined;
    void nav?.clearAppBadge?.().catch(() => undefined);
    void nav?.serviceWorker
      ?.getRegistration()
      .then((registration) => registration?.getNotifications())
      .then((list) => list?.forEach((n) => n.close()))
      .catch(() => undefined);
  }

  /** On logout: the server forgets the subscription there; forget it here too. */
  async reset(): Promise<void> {
    this.lastSeen = 0;
    if (this.swPush.isEnabled) {
      await this.swPush.unsubscribe().catch(() => undefined);
    }
    this.state.set('hidden');
  }

  private async enable(): Promise<PushResult> {
    this.state.set('busy');
    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        this.state.set(permission === 'denied' ? 'blocked' : 'off');
        return permission === 'denied' ? 'blocked' : 'off';
      }
      const subscription = await this.swPush.requestSubscription({ serverPublicKey: this.key! });
      await this.register(subscription);
      this.state.set('on');
      return 'on';
    } catch {
      this.state.set('off');
      return 'error';
    }
  }

  private async disable(): Promise<PushResult> {
    this.state.set('busy');
    try {
      await firstValueFrom(this.http.post('/api/push/unsubscribe', {}));
      await this.swPush.unsubscribe().catch(() => undefined);
      this.state.set('off');
      return 'off';
    } catch {
      this.state.set('on');
      return 'error';
    }
  }

  private async register(subscription: PushSubscription): Promise<void> {
    await firstValueFrom(
      this.http.post('/api/push/subscribe', { subscription: subscription.toJSON() }),
    );
  }

  private supported(): boolean {
    const w = this.window;
    return Boolean(
      this.swPush.isEnabled && w && 'Notification' in w && 'PushManager' in w,
    );
  }
}

function isIos(): boolean {
  return (
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.userAgent.includes('Macintosh') && navigator.maxTouchPoints > 1)
  );
}

function isStandalone(): boolean {
  return (
    matchMedia('(display-mode: standalone)').matches ||
    (navigator as { standalone?: boolean }).standalone === true
  );
}
