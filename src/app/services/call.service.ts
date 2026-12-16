import { DOCUMENT, Injectable, computed, inject, signal } from '@angular/core';
import { ChatMessage } from '../models/chat-message.model';
import { Recorder, openMicrophone, stopStream } from '../utils/recorder.util';
import { BrowserRecognition } from '../utils/speech-recognition.util';
import { ChatService, PROACTIVE_AFTER_SECONDS } from './chat.service';
import { VoiceService } from './voice.service';

export type CallState =
  | 'idle'
  | 'incoming'
  | 'connecting'
  | 'listening'
  | 'transcribing'
  | 'thinking'
  | 'speaking';

export interface CallCaption {
  who: 'me' | 'instinct';
  text: string;
}

const RING_KEY = 'instinct.ring';
/** An unanswered incoming call stops ringing after this long. */
const RING_TIMEOUT_MS = 40_000;
/** How long the user may pause mid-sentence before their turn counts as finished. */
const END_OF_SPEECH_MS = 1100;
/** Speech must last this long to count, so a cough or a tap doesn't. */
const MIN_SPEECH_MS = 200;
const MAX_TURN_MS = 60_000;
/** Without speech, recording restarts this often so the clip never grows large. */
const IDLE_RESTART_MS = 30_000;
const REPLY_TIMEOUT_MS = 90_000;
/** After a reply arrives, wait this much longer for the rest when Instinct sends several. */
const MORE_REPLIES_MS = 1500;
const TICK_MS = 50;

const MEDIA_WORDS: Record<string, string> = {
  photo: 'بعتلك صورة',
  image: 'بعتلك صورة',
  video: 'بعتلك فيديو',
  animation: 'بعتلك صورة متحركة',
  voice: 'بعتلك رسالة صوتية',
  audio: 'بعتلك ملف صوتي',
  file: 'بعتلك ملف',
  location: 'بعتلك موقع',
  contact: 'بعتلك جهة اتصال',
  poll: 'بعتلك استطلاع',
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * A voice call with Instinct: the user talks, their words go to the chat as a message, and
 * Instinct's replies are read aloud, turn after turn. Instinct can also ring the user.
 */
@Injectable({ providedIn: 'root' })
export class CallService {
  private readonly chat = inject(ChatService);
  private readonly voice = inject(VoiceService);
  private readonly document = inject(DOCUMENT);

  readonly state = signal<CallState>('idle');
  readonly muted = signal(false);
  /** Microphone loudness from 0 to 1 while listening. */
  readonly level = signal(0);
  readonly caption = signal<CallCaption | null>(null);
  readonly startedAt = signal(0);
  readonly error = signal<string | null>(null);
  readonly ringEnabled = signal(localStorage.getItem(RING_KEY) !== 'off');
  readonly inCall = computed(() => this.state() !== 'idle' && this.state() !== 'incoming');
  /** What the incoming call is about, shown on the ringing screen. */
  readonly incomingPreview = signal('');

  private token = 0;
  private stream?: MediaStream;
  private recorder?: Recorder;
  private recognition?: BrowserRecognition;
  private wakeLock?: { release(): Promise<void> };
  private ringTimer?: ReturnType<typeof setTimeout>;
  private ringTone?: ReturnType<typeof setInterval>;
  private spokenUpTo = 0;

  constructor() {
    this.chat.proactive.subscribe(() => this.ring());
  }

  setRingEnabled(on: boolean): void {
    this.ringEnabled.set(on);
    localStorage.setItem(RING_KEY, on ? 'on' : 'off');
  }

  /** Instinct calls the user: show the incoming-call screen and ring. */
  ring(): void {
    if (this.state() !== 'idle' || !this.ringEnabled()) {
      return;
    }
    const pending = this.unansweredRun();
    this.incomingPreview.set(pending.length ? this.textOf(pending[pending.length - 1]) : '');
    this.state.set('incoming');
    this.startRingtone();
    clearTimeout(this.ringTimer);
    this.ringTimer = setTimeout(() => this.state() === 'incoming' && this.decline(), RING_TIMEOUT_MS);
  }

  /** Must run from the answer tap. Reads out what Instinct sent, then listens. */
  accept(): void {
    this.stopRingtone();
    void this.begin(this.unansweredRun());
  }

  decline(): void {
    this.stopRingtone();
    this.state.set('idle');
  }

  /** The user calls Instinct. Must run from the tap. */
  start(): void {
    if (this.state() !== 'idle') {
      return;
    }
    void this.begin([]);
  }

  hangUp(): void {
    this.token++;
    this.stopRingtone();
    this.voice.stopSpeaking();
    this.recorder?.dispose();
    this.recorder = undefined;
    this.recognition?.abort();
    this.recognition = undefined;
    stopStream(this.stream);
    this.stream = undefined;
    this.chat.setLive(false);
    void this.wakeLock?.release().catch(() => undefined);
    this.wakeLock = undefined;
    this.level.set(0);
    this.muted.set(false);
    this.caption.set(null);
    this.state.set('idle');
  }

  toggleMute(): void {
    const muted = !this.muted();
    this.muted.set(muted);
    this.stream?.getAudioTracks().forEach((track) => (track.enabled = !muted));
    if (muted) {
      this.recognition?.abort();
    }
  }

  /** Stops Instinct mid-sentence so the user can talk. */
  interrupt(): void {
    if (this.state() === 'speaking') {
      this.voice.stopSpeaking();
    }
  }

  private async begin(pending: ChatMessage[]): Promise<void> {
    const token = ++this.token;
    this.error.set(null);
    this.caption.set(null);
    this.voice.unlockAudio();
    this.state.set('connecting');
    this.startedAt.set(Date.now());
    this.chat.setLive(true);
    this.spokenUpTo = this.latestIncomingId();
    void this.keepScreenOn();
    if (this.voice.serverStt()) {
      try {
        this.stream = await openMicrophone();
      } catch (error) {
        this.endWithError(error);
        return;
      }
    } else if (!this.voice.canListen()) {
      this.endWithError(new Error('not_supported'));
      return;
    }
    if (token !== this.token) {
      return;
    }
    await this.conversation(token, pending);
  }

  private async conversation(token: number, pending: ChatMessage[]): Promise<void> {
    for (const message of pending) {
      if (token !== this.token) return;
      await this.say(message);
    }
    while (token === this.token) {
      // Anything Instinct sent while the user was talking or listening gets read first.
      const missed = this.incomingAfter(this.spokenUpTo);
      for (const message of missed) {
        if (token !== this.token) return;
        await this.say(message);
      }
      let text: string;
      try {
        text = await this.hear(token);
      } catch (error) {
        if (token === this.token) {
          this.endWithError(error);
        }
        return;
      }
      if (token !== this.token) return;
      if (!text) continue;

      this.caption.set({ who: 'me', text });
      this.state.set('thinking');
      const baseline = this.latestIncomingId();
      if (!(await this.chat.send(text))) {
        if (token !== this.token) return;
        this.caption.set({ who: 'instinct', text: 'الرسالة ماتبعتتش، قولها تاني' });
        await this.voice.speak('الرسالة ماتبعتتش، قولها تاني');
        continue;
      }
      const replies = await this.waitForReplies(baseline, token);
      if (token !== this.token) return;
      if (replies.length === 0) {
        this.caption.set({ who: 'instinct', text: 'لسه مارديتش… كمّل كلامك أو استنى' });
        continue;
      }
      for (const message of replies) {
        if (token !== this.token) return;
        await this.say(message);
      }
    }
  }

  private async say(message: ChatMessage): Promise<void> {
    this.spokenUpTo = Math.max(this.spokenUpTo, message.id);
    const text = this.textOf(message);
    if (!text) {
      return;
    }
    this.state.set('speaking');
    this.caption.set({ who: 'instinct', text });
    await this.voice.speak(text);
  }

  /** One turn of the user's speech as text; '' when nothing was said or the call moved on. */
  private async hear(token: number): Promise<string> {
    while (this.muted()) {
      this.state.set('listening');
      this.level.set(0);
      await sleep(200);
      if (token !== this.token) return '';
    }
    this.state.set('listening');
    if (!this.voice.serverStt()) {
      return this.hearWithBrowser(token);
    }
    const audio = await this.recordTurn(token);
    if (!audio || token !== this.token) {
      return '';
    }
    this.state.set('transcribing');
    return this.voice.transcribe(audio);
  }

  /** Records until the user has spoken and then paused; undefined if muted or hung up meanwhile. */
  private async recordTurn(token: number): Promise<Blob | undefined> {
    const recorder = new Recorder(this.stream!, this.voice.audioContext());
    this.recorder = recorder;
    recorder.start();
    let begunAt = Date.now();
    let floor = -1;
    let speech = 0;
    let silence = 0;
    let speaking = false;
    try {
      while (true) {
        await sleep(TICK_MS);
        if (token !== this.token || this.muted()) {
          return undefined;
        }
        const level = recorder.level();
        this.level.set(Math.min(1, level * 6));
        // The room's background noise, learned while the user is quiet.
        floor = floor < 0 ? level : speaking ? floor : floor * 0.96 + level * 0.04;
        const threshold = Math.max(0.015, floor * 3.5);
        const elapsed = Date.now() - begunAt;
        if (!speaking) {
          speech = level > threshold ? speech + TICK_MS : Math.max(0, speech - TICK_MS / 2);
          if (speech >= MIN_SPEECH_MS) {
            speaking = true;
          } else if (elapsed > IDLE_RESTART_MS) {
            recorder.cancel();
            recorder.start();
            begunAt = Date.now();
          }
          continue;
        }
        silence = level < threshold * 0.8 ? silence + TICK_MS : 0;
        if (silence >= END_OF_SPEECH_MS || elapsed > MAX_TURN_MS) {
          this.level.set(0);
          return await recorder.stop();
        }
      }
    } finally {
      recorder.dispose();
      if (this.recorder === recorder) {
        this.recorder = undefined;
      }
    }
  }

  private async hearWithBrowser(token: number): Promise<string> {
    const recognition = new BrowserRecognition({
      continuous: false,
      onText: (text) => token === this.token && this.caption.set({ who: 'me', text }),
    });
    this.recognition = recognition;
    try {
      return await recognition.done;
    } finally {
      if (this.recognition === recognition) {
        this.recognition = undefined;
      }
    }
  }

  private async waitForReplies(baseline: number, token: number): Promise<ChatMessage[]> {
    const deadline = Date.now() + REPLY_TIMEOUT_MS;
    let firstAt = 0;
    let count = 0;
    while (token === this.token && Date.now() < deadline) {
      const replies = this.incomingAfter(baseline);
      if (replies.length !== count) {
        count = replies.length;
        firstAt = Date.now();
      }
      if (count > 0 && Date.now() - firstAt >= MORE_REPLIES_MS) {
        return replies;
      }
      await sleep(250);
    }
    return this.incomingAfter(baseline);
  }

  private incomingAfter(id: number): ChatMessage[] {
    return this.chat.messages().filter((m) => !m.out && m.id > id);
  }

  private latestIncomingId(): number {
    return this.chat.messages().reduce((max, m) => (!m.out && m.id > max ? m.id : max), 0);
  }

  /**
   * What Instinct is calling about: its latest messages since the user last wrote, starting from
   * the one it sent on its own after a quiet spell. Newest three at most.
   */
  private unansweredRun(): ChatMessage[] {
    const messages = this.chat.messages().filter((m) => m.id > 0);
    const run: ChatMessage[] = [];
    for (let i = messages.length - 1; i >= 0 && !messages[i].out; i--) {
      run.unshift(messages[i]);
      const previous = messages[i - 1];
      if (!previous || messages[i].date - previous.date > PROACTIVE_AFTER_SECONDS) {
        break;
      }
    }
    return run.slice(-3);
  }

  private textOf(message: ChatMessage): string {
    const media = message.media ? (MEDIA_WORDS[message.media.kind] ?? '') : '';
    return [media, message.text].filter(Boolean).join('. ').trim();
  }

  private endWithError(error: unknown): void {
    const code = this.voice.errorOf(error);
    this.hangUp();
    this.error.set(code);
  }

  private async keepScreenOn(): Promise<void> {
    const wakeLock = (navigator as { wakeLock?: { request(type: 'screen'): Promise<{ release(): Promise<void> }> } }).wakeLock;
    try {
      this.wakeLock = await wakeLock?.request('screen');
    } catch {
      // Not allowed here; the call still works.
    }
  }

  private startRingtone(): void {
    this.stopRingtone();
    const nav = navigator as {
      vibrate?: (pattern: number[]) => boolean;
      userActivation?: { hasBeenActive: boolean };
    };
    const play = () => {
      // Browsers refuse to vibrate before the user has touched the page.
      if (nav.userActivation?.hasBeenActive) {
        nav.vibrate?.([700, 300, 700]);
      }
      const context = this.voice.audioContext();
      if (context.state !== 'running') {
        return;
      }
      const gain = context.createGain();
      gain.connect(context.destination);
      const now = context.currentTime;
      for (const start of [0, 0.5]) {
        gain.gain.setValueAtTime(0, now + start);
        gain.gain.linearRampToValueAtTime(0.12, now + start + 0.03);
        gain.gain.setValueAtTime(0.12, now + start + 0.35);
        gain.gain.linearRampToValueAtTime(0, now + start + 0.4);
      }
      for (const frequency of [440, 480]) {
        const osc = context.createOscillator();
        osc.frequency.value = frequency;
        osc.connect(gain);
        osc.start(now);
        osc.stop(now + 0.95);
      }
    };
    if (this.document.visibilityState === 'visible') {
      play();
    }
    this.ringTone = setInterval(play, 3000);
  }

  private stopRingtone(): void {
    clearInterval(this.ringTone);
    clearTimeout(this.ringTimer);
    this.ringTone = undefined;
  }
}
