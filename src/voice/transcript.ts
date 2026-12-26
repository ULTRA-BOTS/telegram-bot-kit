// Transcript clean-up (Whisper hallucinations, prompt echo), confidence and Telegram rendering.
import type { RawTranscript, TranscriptSegment } from './providers.ts';

/** Whisper's own silence rule: probably no speech AND the decoded text itself is unlikely. */
const NO_SPEECH_PROB = 0.6;
const SILENCE_LOGPROB = -1;
/** Mean log-probability under which the wording should be confirmed before acting on it. */
const LOW_CONFIDENCE_LOGPROB = -0.6;

/** Subtitle credits Whisper learned from videos and emits for silence; matched as the whole text. */
const SUBTITLE_CREDITS = [
  /^продолжение следует$/u,
  /^спасибо за просмотр$/u,
  /^субтитры (?:сделал|создавал|делал|подогнал)(?: \S+)?$/u,
  /^редактор субтитров .*$/u,
  /^(?:thanks|thank you) for watching$/u,
];

/** A shorter match with the prompt can be a real one-word answer. */
const MIN_PROMPT_ECHO_CHARS = 25;

function isSilence(segment: TranscriptSegment): boolean {
  return segment.noSpeechProb > NO_SPEECH_PROB && segment.avgLogprob < SILENCE_LOGPROB;
}

function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function cleanTranscript(raw: RawTranscript, prompt?: string): string {
  const spoken = raw.segments?.filter((segment) => !isSilence(segment));
  const text =
    spoken && spoken.length !== raw.segments?.length
      ? spoken.map((segment) => segment.text).join('')
      : raw.text;
  const normalized = normalize(text);
  if (!normalized) return '';
  if (SUBTITLE_CREDITS.some((credit) => credit.test(normalized))) return '';
  if (
    prompt &&
    normalized.length >= MIN_PROMPT_ECHO_CHARS &&
    normalize(prompt).includes(normalized)
  ) {
    return '';
  }
  return text.trim();
}

export function isLowConfidence(segments: readonly TranscriptSegment[]): boolean {
  const spoken = segments.filter((segment) => !isSilence(segment));
  if (spoken.length === 0) return false;
  const total = spoken.reduce((sum, segment) => sum + segment.avgLogprob, 0);
  return total / spoken.length < LOW_CONFIDENCE_LOGPROB;
}

/** Telegram allows 4096 characters after entity parsing; the rest is room for the markup. */
const MAX_TRANSCRIPT_CHARS = 4000;

/** Collapsed quote for parse_mode HTML; a transcript too long for one message is cut. */
export function renderTranscript(text: string): string {
  const cut = text.length > MAX_TRANSCRIPT_CHARS ? `${text.slice(0, MAX_TRANSCRIPT_CHARS)}…` : text;
  const escaped = cut.toWellFormed().replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<blockquote expandable>🎤 <i>${escaped}</i></blockquote>`;
}
