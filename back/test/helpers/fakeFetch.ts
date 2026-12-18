import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Fetcher } from '../../src/services/http.js';

// 가짜 외부 응답 도우미. 실제 인터넷을 부르지 않고 고정 JSON·iCal 파일로 응답해요.

export function fixture(name: string): string {
  return readFileSync(path.resolve(import.meta.dirname, '..', 'fixtures', name), 'utf8');
}

export type Route = (url: URL, init?: RequestInit) => Response | Promise<Response>;

export const json = (body: unknown, status = 200) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
export const text = (body: string, status = 200, headers: Record<string, string> = {}) =>
  new Response(body, { status, headers: { 'content-type': 'text/calendar', ...headers } });

/** 응답하지 않다가 시간 제한(AbortSignal)에 걸리면 끝나요. */
export const hang: Route = (_url, init) =>
  new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
  });

/**
 * 호스트+경로별로 응답을 정하는 가짜 fetch. 정해지지 않은 주소는 테스트 실패로 드러나게 500을 돌려줘요.
 * calls에 부른 주소를 남겨요 (리다이렉트를 따라갔는지, 허용 안 된 주소를 불렀는지 확인용).
 */
export function fakeFetcher(routes: Record<string, Route> = {}) {
  const calls: URL[] = [];
  const table = { ...routes };
  const fetcher: Fetcher = async (input, init) => {
    const url = new URL(input);
    calls.push(url);
    const key = `${url.hostname}${url.pathname}`;
    const route = table[key] ?? table[url.hostname];
    if (!route) return json({ error: 'no fake route' }, 500);
    return route(url, init);
  };
  return {
    fetcher,
    calls,
    set(key: string, route: Route) {
      table[key] = route;
    },
  };
}
