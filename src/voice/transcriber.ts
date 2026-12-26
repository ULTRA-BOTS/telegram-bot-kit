// Runs providers in order with a short retry, then cleans the transcript and rates its confidence.
import {
  ProviderHttpError,
  type RawTranscript,
  type SpeechProvider,
  type VoiceAudio,
} from './providers.ts';
import { cleanTranscript, isLowConfidence } from './transcript.ts';

export interface Transcript {
  /** Empty when the recording holds no speech. */
  text: string;
  /** `unknown` when the provider reports no scores. */
  confidence: 'high' | 'low' | 'unknown';
  provider: string;
}

export interface TranscribeOptions {
  /** Words likely to be said (names, categories). Whisper uses at most 224 tokens. */
  prompt?: string;
  /** ISO-639-1. Leave out when the speaker may switch languages. */
  language?: string;
}

export interface ProviderFailure {
  provider: string;
  error: unknown;
  willRetry: boolean;
}

export interface TranscriberOptions {
  providers: readonly SpeechProvider[];
  /** Per HTTP attempt. */
  timeoutMs?: number;
  retryDelayMs?: number;
  onProviderError?: (failure: ProviderFailure) => void;
}

export interface Transcriber {
  transcribe(audio: VoiceAudio, options?: TranscribeOptions): Promise<Transcript>;
}

/** Every provider failed; `errors` holds the last error of each. */
export class TranscriptionError extends AggregateError {
  constructor(errors: unknown[]) {
    super(errors, 'Every speech-to-text provider failed');
    this.name = 'TranscriptionError';
  }
}

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_RETRY_DELAY_MS = 500;
const MAX_RETRY_DELAY_MS = 5_000;

/** Delay before the one retry, or null when another attempt cannot help or would take too long. */
function retryDelay(error: unknown, fallbackMs: number): number | null {
  if (error instanceof ProviderHttpError) {
    if (error.status !== 429 && error.status < 500) return null;
    const delay = error.retryAfterMs ?? fallbackMs;
    return delay <= MAX_RETRY_DELAY_MS ? delay : null;
  }
  // A timeout already cost the whole attempt budget: go to the next provider.
  if (error instanceof Error && error.name === 'TimeoutError') return null;
  return fallbackMs;
}

export function createTranscriber(options: TranscriberOptions): Transcriber {
  if (options.providers.length === 0) throw new Error('createTranscriber needs a provider');
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const retryDelayMs = options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;

  async function callProvider(
    provider: SpeechProvider,
    audio: VoiceAudio,
    request: TranscribeOptions,
  ): Promise<RawTranscript> {
    const attempt = () =>
      provider.transcribe(audio, { ...request, signal: AbortSignal.timeout(timeoutMs) });
    try {
      return await attempt();
    } catch (error) {
      const delay = retryDelay(error, retryDelayMs);
      options.onProviderError?.({ provider: provider.name, error, willRetry: delay !== null });
      if (delay === null) throw error;
      await Bun.sleep(delay);
    }
    try {
      return await attempt();
    } catch (error) {
      options.onProviderError?.({ provider: provider.name, error, willRetry: false });
      throw error;
    }
  }

  return {
    async transcribe(audio, request = {}) {
      const errors: unknown[] = [];
      for (const provider of options.providers) {
        try {
          const raw = await callProvider(provider, audio, request);
          return {
            text: cleanTranscript(raw, request.prompt),
            confidence: raw.segments ? (isLowConfidence(raw.segments) ? 'low' : 'high') : 'unknown',
            provider: provider.name,
          };
        } catch (error) {
          errors.push(error);
        }
      }
      throw new TranscriptionError(errors);
    },
  };
}
