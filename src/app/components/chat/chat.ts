import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  OnInit,
  afterRenderEffect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { ChatMessage } from '../../models/chat-message.model';
import { AuthService } from '../../services/auth.service';
import { ChatService } from '../../services/chat.service';

const MAX_LENGTH = 4000;

@Component({
  selector: 'app-chat',
  imports: [DatePipe],
  templateUrl: './chat.html',
  styleUrl: './chat.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Chat implements OnInit, OnDestroy {
  protected readonly chat = inject(ChatService);
  private readonly auth = inject(AuthService);

  protected readonly draft = signal('');
  protected readonly maxLength = MAX_LENGTH;

  private readonly list = viewChild.required<ElementRef<HTMLElement>>('list');
  private readonly input = viewChild.required<ElementRef<HTMLTextAreaElement>>('input');

  constructor() {
    // Keep the newest message in view.
    afterRenderEffect(() => {
      this.chat.messages();
      this.chat.awaitingReply();
      const element = this.list().nativeElement;
      element.scrollTop = element.scrollHeight;
    });
  }

  ngOnInit(): void {
    this.chat.start();
  }

  ngOnDestroy(): void {
    this.chat.stop();
  }

  protected onInput(event: Event): void {
    const textarea = event.target as HTMLTextAreaElement;
    this.draft.set(textarea.value);
    this.resize(textarea);
  }

  protected onKeydown(event: KeyboardEvent): void {
    // Enter sends on a hardware keyboard; Shift+Enter adds a line. The phone keyboard keeps Enter as a new line.
    const touch = matchMedia('(pointer: coarse)').matches;
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && !touch) {
      event.preventDefault();
      this.send();
    }
  }

  protected send(text = this.draft()): void {
    if (!text.trim()) {
      return;
    }
    void this.chat.send(text);
    if (text === this.draft()) {
      this.draft.set('');
      const textarea = this.input().nativeElement;
      textarea.value = '';
      this.resize(textarea);
      textarea.focus();
    }
  }

  protected retry(message: ChatMessage): void {
    void this.chat.retry(message);
  }

  protected logout(): void {
    void this.auth.logout();
  }

  private resize(textarea: HTMLTextAreaElement): void {
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(textarea.scrollHeight, 140)}px`;
  }
}
