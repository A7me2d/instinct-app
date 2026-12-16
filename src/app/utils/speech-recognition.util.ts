/** The browser's own speech recognition, used when the server has no speech-to-text set up. */

interface RecognitionResultList {
  length: number;
  [index: number]: { isFinal: boolean; 0: { transcript: string } };
}

interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: { resultIndex: number; results: RecognitionResultList }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type RecognitionConstructor = new () => Recognition;

function constructor(): RecognitionConstructor | undefined {
  const w = window as unknown as {
    SpeechRecognition?: RecognitionConstructor;
    webkitSpeechRecognition?: RecognitionConstructor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

export function browserRecognitionSupported(): boolean {
  return Boolean(constructor());
}

export class RecognitionError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

/**
 * Listens until stop() or, when not continuous, until the speaker pauses.
 * `done` resolves with everything recognised.
 */
export class BrowserRecognition {
  readonly done: Promise<string>;
  private readonly recognition: Recognition;
  private finalText = '';

  constructor(options: { continuous: boolean; onText?: (text: string) => void }) {
    const Ctor = constructor()!;
    this.recognition = new Ctor();
    this.recognition.lang = 'ar-EG';
    this.recognition.continuous = options.continuous;
    this.recognition.interimResults = true;
    this.done = new Promise((resolve, reject) => {
      let failed: string | null = null;
      this.recognition.onresult = (event) => {
        let interim = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const result = event.results[i];
          if (result.isFinal) {
            this.finalText += result[0].transcript;
          } else {
            interim += result[0].transcript;
          }
        }
        options.onText?.((this.finalText + interim).trim());
      };
      this.recognition.onerror = (event) => {
        // "no-speech" and "aborted" just mean nothing was said.
        if (event.error !== 'no-speech' && event.error !== 'aborted') {
          failed = event.error;
        }
      };
      this.recognition.onend = () =>
        failed ? reject(new RecognitionError(failed)) : resolve(this.finalText.trim());
    });
    this.recognition.start();
  }

  stop(): void {
    this.recognition.stop();
  }

  abort(): void {
    this.recognition.abort();
  }
}
