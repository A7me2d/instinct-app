import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

/** What the chat shows instead of messages: skeleton bubbles while loading, a welcome when empty. */
@Component({
  selector: 'app-chat-placeholder',
  templateUrl: './chat-placeholder.html',
  styleUrl: './chat-placeholder.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChatPlaceholder {
  readonly loading = input(false);
  /** Text to send when a suggestion or the start button is tapped. */
  readonly pick = output<string>();

  protected readonly suggestions = [
    'لخّصلي إيميلات النهارده',
    'إيه مواعيدي بكرة؟',
    'فكّرني بحاجة بعد ساعة',
    'ساعدني أكتب رسالة',
  ];
  protected readonly skeletons = [
    { out: false, width: '62%' },
    { out: true, width: '44%' },
    { out: false, width: '74%' },
    { out: true, width: '52%' },
  ];
}
