// Speech-to-text providers: each turns one audio file into a raw transcript with a single HTTP call.

export interface VoiceAudio {
  data: Uint8Array;
  /** Telegram voice messages are audio/ogg, video notes are video/mp4. */
  mimeType: string;
}

export interface ProviderRequest {
  signal: AbortSignal;
  prompt?: string | undefined;
  language?: string | undefined;
}

export interface TranscriptSegment {
  text: string;
  noSpeechProb: number;
  avgLogprob: number;
}

export interface RawTranscript {
  text: string;
  /** Absent when the provider reports no per-segment scores. */
  segments?: TranscriptSegment[];
}

export interface SpeechProvider {
  readonly name: string;
  transcribe(audio: VoiceAudio, request: ProviderRequest): Promise<RawTranscript>;
}

export class ProviderHttpError extends Error {
  readonly status: number;
  readonly retryAfterMs: number | null;

  constructor(provider: string, status: number, retryAfterMs: number | null, detail: string) {
    super(`${provider}: HTTP ${status}${detail ? ` ${detail}` : ''}`);
    this.name = 'ProviderHttpError';
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined;
}

async function readJson(provider: string, response: Response): Promise<unknown> {
  if (response.ok) return response.json();
  const seconds = Number(response.headers.get('retry-after') ?? Number.NaN);
  const body = await response.text().catch(() => '');
  throw new ProviderHttpError(
    provider,
    response.status,
    Number.isFinite(seconds) ? seconds * 1000 : null,
    body.slice(0, 200),
  );
}

function readText(provider: string, payload: unknown): string {
  const text = field(payload, 'text');
  if (typeof text !== 'string') throw new Error(`${provider}: response has no text`);
  return text;
}

function readSegments(payload: unknown): TranscriptSegment[] | undefined {
  const raw = field(payload, 'segments');
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const segments: TranscriptSegment[] = [];
  for (const item of raw) {
    const text = field(item, 'text');
    const noSpeechProb = field(item, 'no_speech_prob');
    const avgLogprob = field(item, 'avg_logprob');
    // One segment without scores makes all of them unusable: dropping it would lose speech.
    if (
      typeof text !== 'string' ||
      typeof noSpeechProb !== 'number' ||
      typeof avgLogprob !== 'number'
    ) {
      return undefined;
    }
    segments.push({ text, noSpeechProb, avgLogprob });
  }
  return segments;
}

/** The API picks the decoder by file extension. */
function fileName(mimeType: string): string {
  if (mimeType.includes('mp4')) return 'voice.mp4';
  if (mimeType.includes('mpeg')) return 'voice.mp3';
  if (mimeType.includes('wav')) return 'voice.wav';
  if (mimeType.includes('webm')) return 'voice.webm';
  return 'voice.ogg';
}

/** Copy into a plain ArrayBuffer: Blob does not accept a view over a shared buffer. */
function toBlob(audio: VoiceAudio): Blob {
  return new Blob([new Uint8Array(audio.data)], { type: audio.mimeType });
}

export function groqWhisper(options: { apiKey: string; model?: string }): SpeechProvider {
  const name = 'groq';
  return {
    name,
    async transcribe(audio, request) {
      const form = new FormData();
      form.append('file', toBlob(audio), fileName(audio.mimeType));
      form.append('model', options.model ?? 'whisper-large-v3');
      form.append('response_format', 'verbose_json');
      form.append('temperature', '0');
      if (request.prompt) form.append('prompt', request.prompt);
      if (request.language) form.append('language', request.language);
      const response = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${options.apiKey}` },
        body: form,
        signal: request.signal,
      });
      const payload = await readJson(name, response);
      const segments = readSegments(payload);
      return { text: readText(name, payload), ...(segments ? { segments } : {}) };
    },
  };
}

/** Raw-audio call: it takes no prompt or language hint and returns no confidence scores. */
export function huggingFaceWhisper(options: { token: string; model?: string }): SpeechProvider {
  const name = 'huggingface';
  const model = options.model ?? 'openai/whisper-large-v3';
  return {
    name,
    async transcribe(audio, request) {
      const response = await fetch(
        `https://router.huggingface.co/hf-inference/models/${model}`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${options.token}`, 'Content-Type': audio.mimeType },
          body: toBlob(audio),
          signal: request.signal,
        },
      );
      return { text: readText(name, await readJson(name, response)) };
    },
  };
}
