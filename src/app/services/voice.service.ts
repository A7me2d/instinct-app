import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { recordingSupported } from '../utils/recorder.util';
import { browserRecognitionSupported } from '../utils/speech-recognition.util';
import { speakableText, splitSentences } from '../utils/speakable.util';

export type VoiceError = 'mic_denied' | 'no_mic' | 'not_supported' | 'failed' | 'rate_limited';

/** Speech in and out: server speech-to-text and text-to-speech when set up, the browser's otherwise. */
@Injectable({ providedIn: 'root' })
export class VoiceService {
  private readonly http = inject(HttpClient);

  private readonly server = signal({ stt: false, tts: false });
  /** Transcribe on the server: MediaRecorder plus /api/voice/transcribe. */
  readonly serverStt = computed(() => this.server().stt && recordingSupported());
  /** Some way to turn speech into text exists here. */
  readonly canListen = computed(() => this.serverStt() || browserRecognitionSupported());

  private context?: AudioContext;
  private source?: AudioBufferSourceNode;
  private stopBrowserSpeech?: () => void;
  private speakToken = 0;

  configure(voice: { stt?: unknown; tts?: unknown } | null | undefined): void {
    this.server.set({ stt: voice?.stt === true, tts: voice?.tts === true });
  }

  /**
   * Must run inside a tap: browsers, iPhones above all, only let a page make sound once the
   * user has touched it. Returns the shared AudioContext.
   */
  unlockAudio(): AudioContext {
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!this.context || this.context.state === 'closed') {
      this.context = new Ctor();
    }
    void this.context.resume().catch(() => undefined);
    // A silent buffer finishes the unlock on older iOS.
    const buffer = this.context.createBuffer(1, 1, 22050);
    const node = this.context.createBufferSource();
    node.buffer = buffer;
    node.connect(this.context.destination);
    node.start(0);
    if (!this.server().tts && 'speechSynthesis' in window) {
      speechSynthesis.speak(new SpeechSynthesisUtterance(''));
    }
    return this.context;
  }

  audioContext(): AudioContext {
    return this.context ?? this.unlockAudio();
  }

  async transcribe(audio: Blob): Promise<string> {
    const type = (audio.type || 'audio/webm').split(';')[0];
    const { text } = await firstValueFrom(
      this.http.post<{ text: string }>('/api/voice/transcribe', audio, {
        params: { type },
        headers: { 'Content-Type': 'application/octet-stream' },
      }),
    );
    return text.trim();
  }

  /** Reads the text aloud; resolves when it is done or stopped. */
  async speak(text: string): Promise<void> {
    const spoken = speakableText(text);
    if (!spoken) {
      return;
    }
    this.stopSpeaking();
    const token = ++this.speakToken;
    if (this.server().tts) {
      try {
        await this.speakOnServer(spoken.slice(0, 4000), token);
        return;
      } catch {
        if (token !== this.speakToken) {
          return;
        }
        // Fall back to the device's voice rather than going quiet.
      }
    }
    await this.speakInBrowser(spoken, token);
  }

  stopSpeaking(): void {
    this.speakToken++;
    try {
      this.source?.stop();
    } catch {
      // Already stopped.
    }
    this.source = undefined;
    this.stopBrowserSpeech?.();
    this.stopBrowserSpeech = undefined;
  }

  errorOf(error: unknown): VoiceError {
    const name = (error as { name?: string; code?: string } | null)?.name;
    const code = (error as { code?: string } | null)?.code;
    if (name === 'NotAllowedError' || name === 'SecurityError' || code === 'not-allowed' || code === 'service-not-allowed') {
      return code === 'service-not-allowed' ? 'not_supported' : 'mic_denied';
    }
    if (name === 'NotFoundError' || name === 'OverconstrainedError' || code === 'audio-capture') {
      return 'no_mic';
    }
    if (error instanceof HttpErrorResponse && error.status === 429) {
      return 'rate_limited';
    }
    return 'failed';
  }

  private async speakOnServer(text: string, token: number): Promise<void> {
    const audio = await firstValueFrom(
      this.http.post('/api/voice/speak', { text }, { responseType: 'arraybuffer' }),
    );
    if (token !== this.speakToken) {
      return;
    }
    const context = this.audioContext();
    await context.resume().catch(() => undefined);
    const buffer = await context.decodeAudioData(audio);
    if (token !== this.speakToken) {
      return;
    }
    await new Promise<void>((resolve) => {
      const node = context.createBufferSource();
      node.buffer = buffer;
      node.connect(context.destination);
      node.onended = () => resolve();
      this.source = node;
      node.start();
    });
  }

  private speakInBrowser(text: string, token: number): Promise<void> {
    if (!('speechSynthesis' in window)) {
      return Promise.resolve();
    }
    const voices = speechSynthesis.getVoices();
    const voice =
      voices.find((v) => v.lang === 'ar-EG') ??
      voices.find((v) => v.lang.startsWith('ar')) ??
      undefined;
    const arabic = /[؀-ۿ]/.test(text);
    return new Promise<void>((resolve) => {
      let stopped = false;
      this.stopBrowserSpeech = () => {
        stopped = true;
        speechSynthesis.cancel();
        resolve();
      };
      const pieces = splitSentences(text);
      const next = (index: number) => {
        if (stopped || token !== this.speakToken || index >= pieces.length) {
          resolve();
          return;
        }
        const utterance = new SpeechSynthesisUtterance(pieces[index]);
        utterance.lang = arabic ? (voice?.lang ?? 'ar-EG') : 'en-US';
        if (arabic && voice) {
          utterance.voice = voice;
        }
        utterance.rate = 1.05;
        utterance.onend = () => next(index + 1);
        utterance.onerror = () => next(index + 1);
        speechSynthesis.speak(utterance);
      };
      next(0);
    });
  }
}
