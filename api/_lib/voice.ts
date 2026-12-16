/**
 * Speech-to-text and text-to-speech through any OpenAI-compatible API
 * (OpenAI by default; Groq and others work by changing VOICE_BASE_URL and the models).
 */

const OPENAI = 'https://api.openai.com/v1';
/** Helps the model with Egyptian Arabic mixed with English words, as people talk to Instinct. */
const STT_PROMPT =
  'كلام بالعامية المصرية وممكن فيه كلمات إنجليزي. Egyptian Arabic speech that may include English words.';
const TTS_INSTRUCTIONS =
  'Speak naturally and warmly, like a helpful friend on a phone call. When the text is Arabic, use an Egyptian accent.';

function baseUrl(): string {
  return (process.env['VOICE_BASE_URL'] || OPENAI).replace(/\/$/, '');
}

function apiKey(): string | undefined {
  return process.env['VOICE_API_KEY'] || undefined;
}

function sttModel(): string {
  return process.env['STT_MODEL'] || (baseUrl() === OPENAI ? 'gpt-4o-transcribe' : 'whisper-large-v3');
}

/** TTS is on by default with OpenAI; other providers need TTS_MODEL. TTS_MODEL=off turns it off. */
function ttsModel(): string | undefined {
  const model = process.env['TTS_MODEL'];
  if (model === 'off') {
    return undefined;
  }
  return model || (baseUrl() === OPENAI ? 'gpt-4o-mini-tts' : undefined);
}

export function sttConfigured(): boolean {
  return Boolean(apiKey());
}

export function ttsConfigured(): boolean {
  return Boolean(apiKey() && ttsModel());
}

/** File extension the API uses to tell the audio format apart. */
function extensionFor(mime: string): string {
  if (mime.includes('webm')) return 'webm';
  if (mime.includes('ogg')) return 'ogg';
  if (mime.includes('mp4') || mime.includes('m4a') || mime.includes('aac')) return 'mp4';
  if (mime.includes('mpeg') || mime.includes('mp3')) return 'mp3';
  if (mime.includes('wav')) return 'wav';
  return 'webm';
}

export class VoiceApiError extends Error {
  constructor(readonly status: number) {
    super(`voice API answered ${status}`);
  }
}

export async function transcribe(audio: Buffer, mime: string): Promise<string> {
  const form = new FormData();
  form.append(
    'file',
    new Blob([new Uint8Array(audio)], { type: mime }),
    `voice.${extensionFor(mime)}`,
  );
  form.append('model', sttModel());
  form.append('response_format', 'json');
  form.append('prompt', STT_PROMPT);
  const language = process.env['STT_LANGUAGE'];
  if (language) {
    form.append('language', language);
  }
  const response = await fetch(`${baseUrl()}/audio/transcriptions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey()}` },
    body: form,
  });
  if (!response.ok) {
    throw new VoiceApiError(response.status);
  }
  const body = (await response.json()) as { text?: unknown };
  const text = typeof body.text === 'string' ? body.text.trim() : '';
  // Whisper sometimes "hears" the prompt in silence; that's not something the user said.
  return text === STT_PROMPT ? '' : text;
}

export async function speak(text: string): Promise<Buffer> {
  const model = ttsModel()!;
  const response = await fetch(`${baseUrl()}/audio/speech`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      input: text,
      voice: process.env['TTS_VOICE'] || (baseUrl() === OPENAI ? 'coral' : 'alloy'),
      response_format: 'mp3',
      ...(model.startsWith('gpt-4o') ? { instructions: TTS_INSTRUCTIONS } : {}),
    }),
  });
  if (!response.ok) {
    throw new VoiceApiError(response.status);
  }
  return Buffer.from(await response.arrayBuffer());
}
