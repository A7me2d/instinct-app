import {
  ChangeDetectionStrategy,
  Component,
  DOCUMENT,
  ElementRef,
  OnDestroy,
  OnInit,
  afterRenderEffect,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { ChatMessage } from '../../models/chat-message.model';
import { AuthService } from '../../services/auth.service';
import { ChatService } from '../../services/chat.service';
import { PushService } from '../../services/push.service';
import { CallService } from '../../services/call.service';
import { VoiceError, VoiceService } from '../../services/voice.service';
import { CallScreen } from '../call-screen/call-screen';
import { buildChatView } from '../../utils/chat-view.util';
import { ChatComposer, ComposerDraft, VOICE_MESSAGES } from '../chat-composer/chat-composer';
import { MediaViewer } from '../media-viewer/media-viewer';
import { MediaView } from '../message-media/message-media';
import { ChatPlaceholder } from '../chat-placeholder/chat-placeholder';
import { MessageBubble } from '../message-bubble/message-bubble';

/** Closer than this to the end of the list counts as "at the bottom". */
const NEAR_BOTTOM_PX = 120;
const TOAST_MS = 1500;
const LONG_TOAST_MS = 5000;

const PUSH_MESSAGES: Record<string, string> = {
  on: 'هيوصلك إشعار لما Instinct يرد',
  off: 'الإشعارات اتقفلت',
  install:
    'على الآيفون: اضغط مشاركة ثم «إضافة إلى الشاشة الرئيسية»، وافتح Instinct من هناك علشان الإشعارات تشتغل',
  blocked: 'الإشعارات مقفولة للتطبيق، افتحها من إعدادات الجهاز',
  unsupported: 'المتصفح ده مش بيدعم الإشعارات',
  error: 'ماعرفناش نشغّل الإشعارات، جرّب تاني',
};

@Component({
  selector: 'app-chat',
  imports: [CallScreen, ChatComposer, ChatPlaceholder, MediaViewer, MessageBubble],
  templateUrl: './chat.html',
  styleUrl: './chat.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Chat implements OnInit, OnDestroy {
  protected readonly chat = inject(ChatService);
  protected readonly push = inject(PushService);
  protected readonly call = inject(CallService);
  protected readonly voice = inject(VoiceService);
  /** Opened from a "Instinct is calling" notification: ring once the chat has loaded. */
  private ringWhenLoaded = false;

  private readonly onWorkerMessage = (event: MessageEvent) => {
    if ((event.data as { type?: string } | null)?.type === 'instinct-incoming-call') {
      this.call.ring();
    }
  };
  private readonly auth = inject(AuthService);
  private readonly window = inject(DOCUMENT).defaultView;

  /** Date separators and grouped bubbles, rebuilt whenever the messages change. */
  protected readonly items = computed(() => buildChatView(this.chat.messages()));
  protected readonly nearBottom = signal(true);
  /** Incoming messages that arrived while the user was reading older ones. */
  protected readonly unread = signal(0);
  protected readonly toast = signal<string | null>(null);
  protected readonly viewing = signal<MediaView | null>(null);
  protected readonly dragging = signal(false);
  private readonly composer = viewChild.required(ChatComposer);
  private dragDepth = 0;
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
    effect(() => {
      const error = this.call.error();
      if (error) {
        this.showToast(VOICE_MESSAGES[error as VoiceError] ?? VOICE_MESSAGES.failed, 5000);
        this.call.error.set(null);
      }
    });
    effect(() => {
      if (this.chat.loaded() && this.ringWhenLoaded) {
        this.ringWhenLoaded = false;
        untracked(() => this.call.ring());
      }
    });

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
    const url = new URL(this.window?.location.href ?? 'http://x/');
    if (url.searchParams.get('call') === 'incoming') {
      this.ringWhenLoaded = true;
      url.searchParams.delete('call');
      this.window?.history.replaceState(null, '', url.pathname + url.search + url.hash);
    }
    this.window?.navigator.serviceWorker?.addEventListener('message', this.onWorkerMessage);
    this.chat.start();
    this.window?.visualViewport?.addEventListener('resize', this.onViewportChange);
    this.window?.visualViewport?.addEventListener('scroll', this.onViewportChange);
  }

  ngOnDestroy(): void {
    this.call.hangUp();
    this.window?.navigator.serviceWorker?.removeEventListener('message', this.onWorkerMessage);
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

  protected send(draft: ComposerDraft): void {
    if (draft.files.length) {
      this.forceScroll = true;
      void this.chat.sendFiles(draft.files, draft.text);
    } else {
      this.sendText(draft.text);
    }
  }

  protected sendText(text: string): void {
    if (!text.trim()) {
      return;
    }
    this.forceScroll = true;
    void this.chat.send(text);
  }

  protected async togglePush(): Promise<void> {
    const result = await this.push.toggle();
    this.showToast(PUSH_MESSAGES[result], LONG_TOAST_MS);
  }

  protected onDragEnter(event: DragEvent): void {
    if (event.dataTransfer?.types.includes('Files')) {
      event.preventDefault();
      this.dragDepth++;
      this.dragging.set(true);
    }
  }

  protected onDragOver(event: DragEvent): void {
    if (event.dataTransfer?.types.includes('Files')) {
      event.preventDefault();
    }
  }

  protected onDragLeave(): void {
    this.dragDepth = Math.max(0, this.dragDepth - 1);
    if (this.dragDepth === 0) {
      this.dragging.set(false);
    }
  }

  protected onDrop(event: DragEvent): void {
    event.preventDefault();
    this.dragDepth = 0;
    this.dragging.set(false);
    this.composer().addFiles(Array.from(event.dataTransfer?.files ?? []));
  }

  protected showToast(text: string, duration = TOAST_MS): void {
    this.toast.set(text);
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.toast.set(null), duration);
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
      () => this.showToast('اتنسخ'),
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
