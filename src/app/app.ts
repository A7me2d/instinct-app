import {
  ChangeDetectionStrategy,
  Component,
  DOCUMENT,
  afterNextRender,
  inject,
} from '@angular/core';

interface LaunchLink {
  title: string;
  description: string;
  url: string;
  icon: string;
}

const BOT_USERNAME = 'instinct_telegram_bot';
/** Opens the chat straight in the Telegram app. */
const TELEGRAM_APP_URL = `tg://resolve?domain=${BOT_USERNAME}`;
/** Used when the Telegram app is not installed: the page offers to open or install it. */
const TELEGRAM_WEB_URL = `https://t.me/${BOT_USERNAME}`;
/** How long to wait for Telegram to take over before falling back to the web link. */
const FALLBACK_DELAY_MS = 1500;

@Component({
  selector: 'app-root',
  templateUrl: './app.html',
  styleUrl: './app.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App {
  private readonly document = inject(DOCUMENT);

  protected readonly chatUrl = TELEGRAM_WEB_URL;

  protected readonly links: readonly LaunchLink[] = [
    {
      title: 'موقع Instinct',
      description: 'app.instinct.com',
      url: 'https://app.instinct.com',
      icon: '🌐',
    },
    {
      title: 'الخدمات المربوطة',
      description: 'إدارة الإيميل والكاليندر وباقي الحسابات',
      url: 'https://app.instinct.com/workspace',
      icon: '⚙️',
    },
  ];

  constructor() {
    afterNextRender(() => this.openChat());
  }

  protected openChat(event?: Event): void {
    event?.preventDefault();
    const view = this.document.defaultView;
    if (!view) {
      return;
    }

    view.location.href = TELEGRAM_APP_URL;

    // If Telegram opened, the page is hidden by now; otherwise fall back to the web link.
    view.setTimeout(() => {
      if (this.document.visibilityState === 'visible') {
        view.location.href = TELEGRAM_WEB_URL;
      }
    }, FALLBACK_DELAY_MS);
  }
}
