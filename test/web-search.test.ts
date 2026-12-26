// Request body and response reading of the Claude web search module.
import { describe, expect, test } from 'bun:test';
import { readWebSearchResponse, WebSearchError, webSearchRequest } from '../src/web-search.ts';

const result = (content: unknown) => ({ type: 'web_search_tool_result', content });
const text = (value: string, ...urls: string[]) => ({
  type: 'text',
  text: value,
  citations: urls.map((url) => ({ url, title: `Title of ${url}` })),
});

function errorCode(raw: unknown): string | undefined {
  try {
    readWebSearchResponse(raw);
  } catch (error) {
    if (error instanceof WebSearchError) return error.code;
    throw error;
  }
  return undefined;
}

describe('webSearchRequest', () => {
  test('bounds searches and passes the query as data with the date', () => {
    const now = new Date('2026-12-26T00:00:00Z');
    const body = webSearchRequest({ model: 'claude-haiku-5-5', query: 'курс', timezone: 'Europe/Belgrade', now });
    expect(body.messages[0]?.content).toBe('{"query":"курс","today":"2026-12-26"}');
    expect(body.tools[0]).toMatchObject({ max_uses: 2, user_location: { timezone: 'Europe/Belgrade' } });
    expect(body.thinking).toEqual({ type: 'disabled' });
  });

  test('leaves room for thinking on models that cannot switch it off', () => {
    const body = webSearchRequest({ model: 'claude-sonnet-5-5', query: 'x' });
    expect(body.thinking).toBeUndefined();
    expect(body.max_tokens).toBeGreaterThan(8000);
  });
});

describe('readWebSearchResponse', () => {
  test('returns the text after the last search with the cited pages once each', () => {
    const answer = readWebSearchResponse({
      stop_reason: 'end_turn',
      content: [
        text('Сейчас поищу.'),
        result([]),
        text('Wolt — ', 'https://wolt.com'),
        text('доставка еды.', 'https://wolt.com', 'javascript:alert(1)'),
      ],
    });
    expect(answer).toEqual({
      answer: 'Wolt — доставка еды.',
      sources: [{ url: 'https://wolt.com', title: 'Title of https://wolt.com' }],
    });
  });

  test('refuses an answer without citations', () => {
    expect(errorCode({ stop_reason: 'end_turn', content: [text('Наверное, это Wolt.')] })).toBe('nothing_found');
  });

  test('reports the code of a failed search', () => {
    const failed = result({ type: 'web_search_tool_result_error', error_code: 'unavailable' });
    expect(errorCode({ stop_reason: 'end_turn', content: [failed, text('Не вышло.')] })).toBe('unavailable');
  });

  test('keeps an answer when only the second search failed', () => {
    const failed = result({ error_code: 'max_uses_exceeded' });
    const raw = { stop_reason: 'end_turn', content: [result([]), failed, text('Ответ', 'https://a.rs')] };
    expect(readWebSearchResponse(raw).answer).toBe('Ответ');
  });

  test('distinguishes an unfinished turn and a malformed response', () => {
    expect(errorCode({ stop_reason: 'pause_turn', content: [] })).toBe('incomplete');
    expect(errorCode(null)).toBe('invalid_response');
  });
});
