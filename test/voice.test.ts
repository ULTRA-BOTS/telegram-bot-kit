// Behaviour of the kit against a stubbed fetch: no network.
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import {
  createTranscriber,
  downloadTelegramFile,
  groqWhisper,
  huggingFaceWhisper,
  type ProviderFailure,
  renderTranscript,
  TranscriptionError,
  VoiceTooLargeError,
} from '../src/voice/index.ts';

const audio = { data: new Uint8Array([1, 2, 3]), mimeType: 'audio/ogg' };
type Call = { url: string; init: RequestInit | undefined };
let calls: Call[] = [];
let replies: Array<() => Response> = [];
let fetchSpy: ReturnType<typeof spyOn<typeof globalThis, 'fetch'>>;

beforeEach(() => {
  calls = [];
  replies = [];
  fetchSpy = spyOn(globalThis, 'fetch');
  fetchSpy.mockImplementation((async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    const reply = replies.shift();
    if (!reply) throw new Error('unexpected fetch');
    return reply();
  }) as typeof fetch);
});
afterEach(() => fetchSpy.mockRestore());

const json = (body: unknown, init?: ResponseInit) => () => new Response(JSON.stringify(body), init);
const segment = (text: string, no_speech_prob = 0.01, avg_logprob = -0.2) => ({
  text,
  no_speech_prob,
  avg_logprob,
});
const groq = groqWhisper({ apiKey: 'gsk_test' });
const hf = huggingFaceWhisper({ token: 'hf_test' });

describe('transcribe', () => {
  test('sends the audio, prompt and language to Groq', async () => {
    replies = [json({ text: ' Привет ', segments: [segment(' Привет ')] })];
    const result = await createTranscriber({ providers: [groq] }).transcribe(audio, {
      prompt: 'Еда',
      language: 'ru',
    });
    expect(result).toEqual({ text: 'Привет', confidence: 'high', provider: 'groq' });
    expect(calls[0]?.url).toBe('https://api.groq.com/openai/v1/audio/transcriptions');
    const form = calls[0]?.init?.body as FormData;
    expect(form.get('model')).toBe('whisper-large-v3');
    expect(form.get('response_format')).toBe('verbose_json');
    expect(form.get('prompt')).toBe('Еда');
    expect(form.get('language')).toBe('ru');
    expect((form.get('file') as File).name).toBe('voice.ogg');
  });

  test('names a video note mp4', async () => {
    replies = [json({ text: 'да' })];
    await createTranscriber({ providers: [groq] }).transcribe({ ...audio, mimeType: 'video/mp4' });
    expect(((calls[0]?.init?.body as FormData).get('file') as File).name).toBe('voice.mp4');
  });

  test('retries a 503 once', async () => {
    replies = [() => new Response('busy', { status: 503 }), json({ text: 'ок' })];
    const failures: ProviderFailure[] = [];
    const result = await createTranscriber({
      providers: [groq],
      retryDelayMs: 0,
      onProviderError: (failure) => failures.push(failure),
    }).transcribe(audio);
    expect(result.text).toBe('ок');
    expect(failures.map((failure) => failure.willRetry)).toEqual([true]);
  });

  test('goes straight to the next provider on 401 and on a long Retry-After', async () => {
    for (const init of [{ status: 401 }, { status: 429, headers: { 'retry-after': '60' } }]) {
      calls = [];
      replies = [() => new Response('', init), json({ text: 'ок' })];
      const result = await createTranscriber({ providers: [groq, hf] }).transcribe(audio);
      expect(result).toEqual({ text: 'ок', confidence: 'unknown', provider: 'huggingface' });
      expect(calls).toHaveLength(2);
    }
  });

  test('throws TranscriptionError when every provider fails', async () => {
    replies = [
      () => new Response('', { status: 401 }),
      () => new Response('', { status: 402 }),
    ];
    const run = createTranscriber({ providers: [groq, hf] }).transcribe(audio);
    await expect(run).rejects.toBeInstanceOf(TranscriptionError);
  });
});

describe('clean-up', () => {
  async function transcribe(body: unknown, prompt?: string) {
    replies = [json(body)];
    return createTranscriber({ providers: [groq] }).transcribe(audio, prompt ? { prompt } : {});
  }

  test.each([
    'Продолжение следует...',
    'Субтитры сделал DimaTorzok',
    'Спасибо за просмотр!',
    'Thank you for watching.',
    '...',
  ])('drops %p', async (text) => {
    expect((await transcribe({ text })).text).toBe('');
  });

  test('keeps speech that only mentions such a phrase', async () => {
    const text = 'Подписка на субтитры, 5 евро';
    expect((await transcribe({ text })).text).toBe(text);
  });

  test('drops a silent segment and keeps the spoken one', async () => {
    const segments = [segment(' Кофе 300 динар.'), segment(' Пока!', 0.9, -1.4)];
    const result = await transcribe({ text: ' Кофе 300 динар. Пока!', segments });
    expect(result.text).toBe('Кофе 300 динар.');
  });

  test('drops an echo of the prompt but keeps a short word from it', async () => {
    const prompt = 'Расходы: еда, транспорт, развлечения, подписки';
    expect((await transcribe({ text: 'Еда, транспорт, развлечения.' }, prompt)).text).toBe('');
    expect((await transcribe({ text: 'Транспорт.' }, prompt)).text).toBe('Транспорт.');
  });

  test('reports low confidence', async () => {
    const result = await transcribe({ text: 'сто', segments: [segment('сто', 0.1, -0.9)] });
    expect(result.confidence).toBe('low');
  });
});

describe('renderTranscript', () => {
  test('escapes HTML', () => {
    expect(renderTranscript('a < b & c')).toBe(
      '<blockquote expandable>🎤 <i>a &lt; b &amp; c</i></blockquote>',
    );
  });

  test('fits one Telegram message', () => {
    const visible = renderTranscript('я'.repeat(9000)).replace(/<[^>]+>/g, '');
    expect(visible.length).toBeLessThanOrEqual(4096);
    expect(visible.endsWith('…')).toBe(true);
  });
});

describe('downloadTelegramFile', () => {
  const file = { botToken: '1:SECRET', fileId: 'f' };

  test('returns the bytes', async () => {
    replies = [
      json({ ok: true, result: { file_path: 'voice/1.oga', file_size: 3 } }),
      () => new Response(audio.data),
    ];
    expect(await downloadTelegramFile(file)).toEqual(audio.data);
  });

  test('refuses a large file before downloading it', async () => {
    replies = [json({ ok: true, result: { file_path: 'v', file_size: 100 } })];
    const run = downloadTelegramFile({ ...file, maxBytes: 10 });
    await expect(run).rejects.toBeInstanceOf(VoiceTooLargeError);
    expect(calls).toHaveLength(1);
  });

  test('never exposes the bot token in an error', async () => {
    replies = [
      () => {
        throw Object.assign(new Error('failed https://api.telegram.org/bot1:SECRET/getFile'), {
          path: 'https://api.telegram.org/bot1:SECRET/getFile',
        });
      },
    ];
    const error = await downloadTelegramFile(file).catch((reason: unknown) => reason);
    expect(Bun.inspect(error)).not.toContain('api.telegram.org/bot1');
    expect((error as Error).message).not.toContain('SECRET');
  });
});
