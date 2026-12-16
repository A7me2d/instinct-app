import { ChangeDetectionStrategy, Component, OnDestroy, input, output } from '@angular/core';
import { ChatMessage } from '../../models/chat-message.model';
import { MessageItem } from '../../utils/chat-view.util';
import { MediaView, MessageMedia } from '../message-media/message-media';

const LONG_PRESS_MS = 500;
const LONG_PRESS_MOVE_PX = 10;

/** One chat bubble, or the typing bubble when no item is given. */
@Component({
  selector: 'app-message-bubble',
  imports: [MessageMedia],
  templateUrl: './message-bubble.html',
  styleUrl: './message-bubble.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MessageBubble implements OnDestroy {
  readonly item = input<MessageItem | null>(null);
  readonly retry = output<ChatMessage>();
  /** Asked for by a long press or a right click. */
  readonly copyText = output<string>();
  /** A photo or video was opened. */
  readonly view = output<MediaView>();

  private pressTimer: ReturnType<typeof setTimeout> | undefined;
  private pressOrigin = { x: 0, y: 0 };

  ngOnDestroy(): void {
    clearTimeout(this.pressTimer);
  }

  protected pressStart(event: PointerEvent, text: string): void {
    if (event.pointerType === 'mouse' || !text) {
      return;
    }
    this.pressOrigin = { x: event.clientX, y: event.clientY };
    clearTimeout(this.pressTimer);
    this.pressTimer = setTimeout(() => this.copyText.emit(text), LONG_PRESS_MS);
  }

  protected pressMove(event: PointerEvent): void {
    const moved = Math.hypot(
      event.clientX - this.pressOrigin.x,
      event.clientY - this.pressOrigin.y,
    );
    if (moved > LONG_PRESS_MOVE_PX) {
      this.pressEnd();
    }
  }

  protected pressEnd(): void {
    clearTimeout(this.pressTimer);
  }

  protected contextCopy(event: MouseEvent, text: string): void {
    // Keep the browser's own menu for links.
    if (!text || (event.target as HTMLElement).closest('a')) {
      return;
    }
    event.preventDefault();
    this.copyText.emit(text);
  }
}
