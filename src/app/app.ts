import { ChangeDetectionStrategy, Component } from '@angular/core';

interface LaunchLink {
  title: string;
  description: string;
  url: string;
  icon: string;
  primary?: boolean;
}

@Component({
  selector: 'app-root',
  templateUrl: './app.html',
  styleUrl: './app.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App {
  protected readonly links: readonly LaunchLink[] = [
    {
      title: 'كلّم Instinct على تليجرام',
      description: 'بيفتح تطبيق تليجرام مباشرة على البوت الرسمي',
      url: 'https://t.me/instinct_telegram_bot',
      icon: '✈️',
      primary: true,
    },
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
}
