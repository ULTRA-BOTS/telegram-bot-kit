// Public surface of telegram-bot-kit/voice.
export {
  groqWhisper,
  huggingFaceWhisper,
  ProviderHttpError,
  type ProviderRequest,
  type RawTranscript,
  type SpeechProvider,
  type TranscriptSegment,
  type VoiceAudio,
} from './providers.ts';
export { downloadTelegramFile, VoiceDownloadError, VoiceTooLargeError } from './telegram.ts';
export {
  createTranscriber,
  type ProviderFailure,
  type Transcriber,
  type TranscribeOptions,
  type TranscriberOptions,
  type Transcript,
  TranscriptionError,
} from './transcriber.ts';
export { renderTranscript } from './transcript.ts';
