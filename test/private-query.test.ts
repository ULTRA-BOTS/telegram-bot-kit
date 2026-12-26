import { expect, test } from 'bun:test';
import { hasPrivateData, webSearchRequest } from '../src/web-search.ts';

test.each([
  'чей email ivan@example.com',
  'кто такой @ivan_petrov',
  'чей номер +381 60 000 0000',
  'банк карты 4111 1111 1111 1111',
  'RS35260005601001611379',
])('refuses %p', (query) => {
  expect(hasPrivateData(query)).toBe(true);
  expect(() => webSearchRequest({ model: 'claude-haiku-5-5', query })).toThrow('private_data');
});

test.each([
  'музей Белград часы работы 26.12.2026 27.12.2026',
  'расписание 2026-12-26 10:00 18:00',
  'курс 1000 EUR в RSD 2026',
  'что такое WLT*BGD',
])('allows %p', (query) => expect(hasPrivateData(query)).toBe(false));
