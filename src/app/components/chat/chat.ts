import {
  ChangeDetectionStrategy,
  Component,
  DOCUMENT,
  ElementRef,
  OnDestroy,
  OnInit,
  afterRenderEffect,
  computed,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { ChatMessage } from '../../models/chat-message.model';
import { AuthService } from '../../services/auth.service';
import { ChatService } from '../../services/chat.service';
import { buildChatView } from '../../utils/chat-view.util';
import { ChatComposer } from '../chat-composer/chat-composer';
import { ChatPlaceholder } from '../chat-placeholder/chat-placeholder';
import { MessageBubble } from '../message-bubble/message-bubble';

/** Closer than this to the end of the list counts as "at the bottom". */
const NEAR_BOTTOM_PX = 120;
const TOAST_MS = 1500;

@Component({
  selector: 'app-chat',
  imports: [ChatComposer, ChatPlaceholder, MessageBubble],
  templateUrl: './chat.html',
  styleUrl: './chat.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Chat implements OnInit, OnDestroy {
  protected readonly chat = inject(ChatService);
  private readonly auth = inject(AuthService);
  private readonly window = inject(DOCUMENT).defaultView;

  /** Date separators and grouped bubbles, rebuilt whenever the messages change. */
  protected readonly items = computed(() => buildChatView(this.chat.messages()));
  protected readonly nearBottom = signal(true);
  /** Incoming messages that arrived while the user was reading older ones. */
  protected readonly unread = signal(0);
  protected readonly toast = signal(false);
  /** Visible height while the on-screen keyboard is open; null means use 100dvh. */
  protected readonly viewportHeight = signal<number | null>(null);

  private readonly list = viewChild.required<ElementRef<HTMLElement>>('list');

  private seenIncoming = 0;
  private initialScrolled = false;
  private forceScroll = false;
  private toastTimer: ReturnType<typeof setTimeout> | undefined;

  private readonly onViewportChange = () => {
    const viewport = this.window?.visualViewport;
    if (!viewport) {
      return;
    }
    this.viewportHeight.set(Math.round(viewport.height));
    // iOS scrolls the page up when the keyboard opens; keep the layout pinned instead.
    this.window?.scrollTo(0, 0);
    if (this.nearBottom()) {
      requestAnimationFrame(() => this.scrollToBottom(false));
    }
  };

  constructor() {
    // Follow new messages only when the user is already at the bottom or just sent something.
    afterRenderEffect(() => {
      const messages = this.chat.messages();
      this.chat.awaitingReply();
      const loaded = this.chat.loaded();

      untracked(() => {
        const incoming = messages.reduce((count, m) => count + (m.out ? 0 : 1), 0);
        const fresh = Math.max(0, incoming - this.seenIncoming);
        this.seenIncoming = incoming;

        const first = loaded && !this.initialScrolled;
        if (first || this.forceScroll || this.nearBottom()) {
          this.scrollToBottom(!first);
          this.forceScroll = false;
          this.initialScrolled ||= loaded;
          this.unread.set(0);
        } else if (fresh > 0) {
          this.unread.update((count) => count + fresh);
        }
      });
    });
  }

  ngOnInit(): void {
    this.chat.start();
    this.window?.visualViewport?.addEventListener('resize', this.onViewportChange);
    this.window?.visualViewport?.addEventListener('scroll', this.onViewportChange);
  }

  ngOnDestroy(): void {
    this.chat.stop();
    this.window?.visualViewport?.removeEventListener('resize', this.onViewportChange);
    this.window?.visualViewport?.removeEventListener('scroll', this.onViewportChange);
    clearTimeout(this.toastTimer);
  }

  protected onScroll(): void {
    const element = this.list().nativeElement;
    const distance = element.scrollHeight - element.scrollTop - element.clientHeight;
    const near = distance < NEAR_BOTTOM_PX;
    this.nearBottom.set(near);
    if (near) {
      this.unread.set(0);
    }
  }

  protected jumpToBottom(): void {
    this.scrollToBottom(true);
    this.unread.set(0);
  }

  protected send(text: string): void {
    if (!text.trim()) {
      return;
    }
    this.forceScroll = true;
    void this.chat.send(text);
  }

  protected retry(message: ChatMessage): void {
    this.forceScroll = true;
    void this.chat.retry(message);
  }

  protected logout(): void {
    if (confirm('تسجيل الخروج؟')) {
      void this.auth.logout();
    }
  }

  protected copy(text: string): void {
    navigator.clipboard?.writeText(text).then(
      () => {
        this.toast.set(true);
        clearTimeout(this.toastTimer);
        this.toastTimer = setTimeout(() => this.toast.set(false), TOAST_MS);
      },
      () => undefined,
    );
  }

  private scrollToBottom(smooth: boolean): void {
    const element = this.list().nativeElement;
    const reduced = this.window?.matchMedia('(prefers-reduced-motion: reduce)').matches;
    element.scrollTo({
      top: element.scrollHeight,
      behavior: smooth && !reduced ? 'smooth' : 'auto',
    });
  }
}
