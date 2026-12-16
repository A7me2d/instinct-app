import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  computed,
  inject,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { VoiceError, VoiceService } from '../../services/voice.service';
import { MAX_FILE_SIZE, formatBytes, formatDuration } from '../../utils/files.util';
import { Recorder, openMicrophone, stopStream } from '../../utils/recorder.util';
import { BrowserRecognition } from '../../utils/speech-recognition.util';

const MAX_LENGTH = 4000;
/** Telegram's caption limit without Premium. */
const MAX_CAPTION = 1024;
const MAX_ATTACHMENTS = 10;
/** About five lines of text. */
const MAX_INPUT_HEIGHT = 128;
/** Dictation stops on its own after this long. */
const MAX_DICTATION_MS = 3 * 60 * 1000;
/** Shorter than this is a slip of the finger, not speech. */
const MIN_DICTATION_MS = 500;

export const VOICE_MESSAGES: Record<VoiceError, string> = {
  mic_denied: 'اسمح لـ Instinct يستخدم المايك من إعدادات الجهاز وجرّب تاني',
  no_mic: 'مش لاقيين مايك على الجهاز ده',
  not_supported: 'تحويل الصوت لنص مش شغال هنا، لازم يتظبط على السيرفر',
  rate_limited: 'خدمة الصوت مشغولة، جرّب بعد شوية',
  failed: 'ماعرفناش نحوّل الصوت لنص، جرّب تاني',
};

type Dictation = 'idle' | 'starting' | 'recording' | 'transcribing';

export interface ComposerDraft {
  text: string;
  files: File[];
}

interface Attachment {
  file: File;
  /** Object URL for image previews. */
  preview: string | null;
  size: string;
}

@Component({
  selector: 'app-chat-composer',
  templateUrl: './chat-composer.html',
  styleUrl: './chat-composer.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChatComposer implements OnDestroy {
  protected readonly voice = inject(VoiceService);
  readonly submitted = output<ComposerDraft>();
  /** Something the user should know, such as a file that is too big. */
  readonly notice = output<string>();

  protected readonly draft = signal('');
  protected readonly attachments = signal<Attachment[]>([]);
  protected readonly maxLength = computed(() =>
    this.attachments().length ? MAX_CAPTION : MAX_LENGTH,
  );
  protected readonly canSend = computed(
    () => this.attachments().length > 0 || this.draft().trim().length > 0,
  );
  protected readonly dictation = signal<Dictation>('idle');
  protected readonly level = signal(0);
  protected readonly elapsed = signal(0);
  protected readonly elapsedText = computed(() => formatDuration(this.elapsed() / 1000));
  /** What the browser has recognised so far, when it does the recognising. */
  protected readonly heard = signal('');
  /** The mic takes the send button's place while there is nothing to send, as in Telegram. */
  protected readonly showMic = computed(() => this.voice.canListen() && !this.canSend());

  private stream?: MediaStream;
  private recorder?: Recorder;
  private recognition?: BrowserRecognition;
  private ticker?: ReturnType<typeof setInterval>;
  private startedAt = 0;
  private readonly input = viewChild.required<ElementRef<HTMLTextAreaElement>>('input');
  private readonly picker = viewChild.required<ElementRef<HTMLInputElement>>('picker');

  ngOnDestroy(): void {
    this.attachments().forEach((a) => a.preview && URL.revokeObjectURL(a.preview));
    this.cancelDictation();
  }

  protected async startDictation(): Promise<void> {
    if (this.dictation() !== 'idle') {
      return;
    }
    this.dictation.set('starting');
    this.heard.set('');
    try {
      if (this.voice.serverStt()) {
        // The analyser needs a running AudioContext, which needs this tap.
        const context = this.voice.unlockAudio();
        this.stream = await openMicrophone();
        this.recorder = new Recorder(this.stream, context);
        this.recorder.start();
      } else {
        const recognition = new BrowserRecognition({
          continuous: true,
          onText: (text) => this.heard.set(text),
        });
        this.recognition = recognition;
        // The browser may stop listening by itself after a pause; take what it heard.
        recognition.done.then(
          () => {
            if (this.recognition === recognition && this.dictation() === 'recording') {
              void this.finishDictation();
            }
          },
          (error: unknown) => {
            if (this.recognition === recognition) {
              this.fail(error);
            }
          },
        );
      }
    } catch (error) {
      this.fail(error);
      return;
    }
    this.startedAt = Date.now();
    this.elapsed.set(0);
    this.dictation.set('recording');
    this.ticker = setInterval(() => {
      this.elapsed.set(Date.now() - this.startedAt);
      this.level.set(this.recorder ? Math.min(1, this.recorder.level() * 6) : 0);
      if (Date.now() - this.startedAt > MAX_DICTATION_MS) {
        void this.finishDictation();
      }
    }, 100);
  }

  protected async finishDictation(): Promise<void> {
    if (this.dictation() !== 'recording') {
      return;
    }
    clearInterval(this.ticker);
    this.dictation.set('transcribing');
    const tooShort = Date.now() - this.startedAt < MIN_DICTATION_MS;
    try {
      let text = '';
      if (this.recorder) {
        const audio = await this.recorder.stop();
        this.releaseMic();
        if (!tooShort) {
          text = await this.voice.transcribe(audio);
        }
      } else if (this.recognition) {
        const recognition = this.recognition;
        recognition.stop();
        text = await recognition.done;
        this.recognition = undefined;
      }
      this.dictation.set('idle');
      if (text) {
        this.insert(text);
      } else if (!tooShort) {
        this.notice.emit('ماسمعتش كلام واضح، جرّب تاني وقرّب المايك');
      }
    } catch (error) {
      this.fail(error);
    }
  }

  protected cancelDictation(): void {
    clearInterval(this.ticker);
    this.recorder?.cancel();
    this.releaseMic();
    const recognition = this.recognition;
    this.recognition = undefined;
    recognition?.abort();
    this.dictation.set('idle');
    this.level.set(0);
  }

  private fail(error: unknown): void {
    this.cancelDictation();
    this.notice.emit(VOICE_MESSAGES[this.voice.errorOf(error)]);
  }

  private releaseMic(): void {
    this.recorder?.dispose();
    this.recorder = undefined;
    stopStream(this.stream);
    this.stream = undefined;
  }

  /** Puts dictated text in the box, after anything already typed, for the user to check and send. */
  private insert(text: string): void {
    const current = this.draft().trimEnd();
    const next = (current ? current + ' ' : '') + text;
    this.draft.set(next.slice(0, this.maxLength()));
    const textarea = this.input().nativeElement;
    textarea.value = this.draft();
    this.resize(textarea);
    textarea.focus();
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
  }

  /** Adds files from the picker, a paste or a drop. */
  addFiles(files: Iterable<File>): void {
    const accepted: Attachment[] = [];
    let tooBig = false;
    let tooMany = false;
    for (const file of files) {
      if (file.size === 0) {
        continue;
      }
      if (file.size > MAX_FILE_SIZE) {
        tooBig = true;
        continue;
      }
      if (this.attachments().length + accepted.length >= MAX_ATTACHMENTS) {
        tooMany = true;
        break;
      }
      accepted.push({
        file,
        preview: file.type.startsWith('image/') ? URL.createObjectURL(file) : null,
        size: formatBytes(file.size),
      });
    }
    if (tooBig) {
      this.notice.emit('الملف أكبر من 2 جيجا، تليجرام مش هيقبله');
    } else if (tooMany) {
      this.notice.emit(`أقصى حاجة ${MAX_ATTACHMENTS} ملفات مرة واحدة`);
    }
    if (accepted.length) {
      this.attachments.update((list) => [...list, ...accepted]);
      this.input().nativeElement.focus();
    }
  }

  protected pick(): void {
    this.picker().nativeElement.click();
  }

  protected onPicked(event: Event): void {
    const element = event.target as HTMLInputElement;
    this.addFiles(Array.from(element.files ?? []));
    // Let the same file be picked again later.
    element.value = '';
  }

  protected remove(index: number): void {
    this.attachments.update((list) => {
      const removed = list[index];
      if (removed?.preview) {
        URL.revokeObjectURL(removed.preview);
      }
      return list.filter((_, i) => i !== index);
    });
  }

  protected onPaste(event: ClipboardEvent): void {
    const files = Array.from(event.clipboardData?.files ?? []);
    if (files.length) {
      event.preventDefault();
      this.addFiles(files);
    }
  }

  protected onInput(event: Event): void {
    const textarea = event.target as HTMLTextAreaElement;
    this.draft.set(textarea.value);
    this.resize(textarea);
  }

  protected onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape' && this.dictation() === 'recording') {
      this.cancelDictation();
      return;
    }
    // Enter sends on a hardware keyboard; Shift+Enter adds a line. The phone keyboard keeps Enter as a new line.
    const touch = matchMedia('(pointer: coarse)').matches;
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && !touch) {
      event.preventDefault();
      this.send();
    }
  }

  protected send(): void {
    const text = this.draft();
    const files = this.attachments().map((a) => a.file);
    if (!files.length && !text.trim()) {
      return;
    }
    if (files.length && text.length > MAX_CAPTION) {
      this.notice.emit(`التعليق على الملف أقصاه ${MAX_CAPTION} حرف`);
      return;
    }
    this.submitted.emit({ text, files });
    // The chat keeps its own previews of what was sent, so these can go.
    this.attachments().forEach((a) => a.preview && URL.revokeObjectURL(a.preview));
    this.attachments.set([]);
    this.draft.set('');
    const textarea = this.input().nativeElement;
    textarea.value = '';
    this.resize(textarea);
    textarea.focus();
  }

  private resize(textarea: HTMLTextAreaElement): void {
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(textarea.scrollHeight, MAX_INPUT_HEIGHT)}px`;
  }
}
