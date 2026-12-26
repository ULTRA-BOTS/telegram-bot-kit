# telegram-bot-kit

Shared parts of Telegram bots on Bun. No runtime dependencies.

```sh
bun add github:alex-mextner/telegram-bot-kit#v0.1.0
```

## Voice messages: `telegram-bot-kit/voice`

- downloads a voice message or video note, with a size limit and without leaking the bot token into errors
- transcribes it: Groq Whisper, then Hugging Face Whisper if Groq fails; short failures are retried
- drops what Whisper invents on silence ("Продолжение следует...", an echo of the prompt)
- reports `confidence: 'low'` when the model itself was unsure, so a bot can ask before acting
- renders the transcript as a collapsed quote that fits one Telegram message

```ts
import {
  createTranscriber, downloadTelegramFile, groqWhisper, huggingFaceWhisper, renderTranscript,
} from 'telegram-bot-kit/voice';

const transcriber = createTranscriber({
  providers: [groqWhisper({ apiKey }), huggingFaceWhisper({ token })],
  onProviderError: ({ provider, error }) => logger.warn({ provider, err: error }, 'STT failed'),
});

const data = await downloadTelegramFile({ botToken, fileId });
const { text, confidence } = await transcriber.transcribe(
  { data, mimeType: 'audio/ogg' },
  { prompt: 'Еда, транспорт, динары, евро' }, // spelling hints, at most 224 tokens for Whisper
);
if (text) await send(renderTranscript(text), { parse_mode: 'HTML' });
```

An empty `text` means there was no speech. `TranscriptionError` means every provider failed.

## Web search: `telegram-bot-kit/web-search`

Search through Claude's server-side `web_search` tool. The module builds the request body and reads
the response; sending it, credentials and usage accounting stay in the bot.

```ts
import { readWebSearchResponse, webSearchRequest } from 'telegram-bot-kit/web-search';

const body = webSearchRequest({ model: 'claude-haiku-5-5', query, timezone: 'Europe/Belgrade' });
const { answer, sources } = readWebSearchResponse(await postMessages(body));
```

`sources` are the pages Claude cited, not everything it found. `WebSearchError` means the search
failed or nothing was found.
