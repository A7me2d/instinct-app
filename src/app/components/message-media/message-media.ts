import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { ChatMessage } from '../../models/chat-message.model';
import { MediaService, mediaUrl } from '../../services/media.service';
import {
  MAX_WHOLE_DOWNLOAD,
  extensionOf,
  formatBytes,
  formatDuration,
} from '../../utils/files.util';

export interface MediaView {
  kind: 'image' | 'video';
  url: string;
  message: ChatMessage;
}

type Layout = 'picture' | 'video' | 'audio' | 'file' | 'note';

const NOTE_LABELS: Record<string, string> = {
  location: 'موقع',
  contact: 'جهة اتصال',
  poll: 'استطلاع',
  sticker: 'ستيكر',
  unsupported: 'نوع رسالة مش مدعوم هنا، افتحها في تليجرام',
};

/** The attachment part of a bubble: a picture, a video, a voice note or a file card. */
@Component({
  selector: 'app-message-media',
  templateUrl: './message-media.html',
  styleUrl: './message-media.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MessageMedia {
  private readonly media = inject(MediaService);

  readonly message = input.required<ChatMessage>();
  readonly view = output<MediaView>();

  protected readonly audioUrl = signal<string | null>(null);
  protected readonly failed = signal(false);

  protected readonly info = computed(() => this.message().media!);

  protected readonly layout = computed<Layout>(() => {
    const { kind, size = 0, mime = '', thumb } = this.info();
    switch (kind) {
      case 'photo':
        return 'picture';
      case 'image':
        return size <= MAX_WHOLE_DOWNLOAD || thumb || this.message().localUrl ? 'picture' : 'file';
      case 'sticker':
        return mime.startsWith('image/') && size <= MAX_WHOLE_DOWNLOAD ? 'picture' : 'note';
      case 'video':
      case 'animation':
        return 'video';
      case 'voice':
      case 'audio':
        return 'audio';
      case 'file':
        return 'file';
      default:
        return 'note';
    }
  });

  /** What the picture or video preview shows. */
  protected readonly previewUrl = computed(() => {
    const message = this.message();
    const { kind, size = 0, thumb } = this.info();
    if (message.localUrl) {
      return message.localUrl;
    }
    if (message.id <= 0) {
      return null;
    }
    if (kind === 'photo' || ((kind === 'image' || kind === 'sticker') && size <= MAX_WHOLE_DOWNLOAD)) {
      return mediaUrl(message.id, 'full');
    }
    return thumb ? mediaUrl(message.id, 'thumb') : null;
  });

  protected readonly ratio = computed(() => {
    const { width, height } = this.info();
    return width && height ? `${width} / ${height}` : null;
  });

  /** Upload or download progress from 0 to 1, or null when nothing is moving. */
  protected readonly progress = computed(() => {
    const message = this.message();
    if (message.status === 'sending') {
      return message.progress ?? 0;
    }
    return this.media.progress().get(message.id) ?? null;
  });

  protected readonly percent = computed(() => Math.round((this.progress() ?? 0) * 100));
  protected readonly sizeText = computed(() => formatBytes(this.info().size));
  protected readonly durationText = computed(() =>
    this.info().duration ? formatDuration(this.info().duration) : '',
  );
  protected readonly extension = computed(() => extensionOf(this.info().name) || 'FILE');
  protected readonly fileName = computed(() => this.info().name || this.info().label || 'ملف');
  protected readonly noteText = computed(() => {
    const { kind, label } = this.info();
    const base = NOTE_LABELS[kind] ?? NOTE_LABELS['unsupported'];
    return label ? `${kind === 'sticker' ? '' : base + ': '}${label}` : base;
  });

  protected async openPicture(): Promise<void> {
    await this.open('image');
  }

  protected async openVideo(): Promise<void> {
    await this.open('video');
  }

  protected async playAudio(): Promise<void> {
    if (this.progress() !== null || this.audioUrl()) {
      return;
    }
    this.failed.set(false);
    try {
      this.audioUrl.set(await this.media.objectUrl(this.message()));
    } catch {
      this.failed.set(true);
    }
  }

  protected async saveFile(): Promise<void> {
    const message = this.message();
    if (message.id <= 0 || this.progress() !== null) {
      return;
    }
    this.failed.set(false);
    try {
      await this.media.save(message);
    } catch {
      this.failed.set(true);
    }
  }

  private async open(kind: MediaView['kind']): Promise<void> {
    const message = this.message();
    if (this.progress() !== null || (message.id <= 0 && !message.localUrl)) {
      return;
    }
    this.failed.set(false);
    try {
      this.view.emit({ kind, url: await this.media.objectUrl(message), message });
    } catch {
      this.failed.set(true);
    }
  }
}
