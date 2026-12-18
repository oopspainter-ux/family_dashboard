// HTTP 도우미: 백엔드 API, Supabase REST·Storage·Auth를 직접 부르기
// 응답 본문·토큰은 출력하지 않아요. 결과 표에는 상태 코드와 짧은 설명만 남겨요.

import { randomUUID } from 'node:crypto';

const TIMEOUT_MS = 90_000; // 운영 백엔드 콜드 스타트(최대 약 1분) 대비

async function send(url, { method = 'GET', headers = {}, body, raw } = {}) {
  const init = { method, headers: { ...headers }, signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'manual' };
  if (raw !== undefined) {
    init.body = raw;
  } else if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers['Content-Type'] ??= 'application/json';
  }
  const res = await fetch(url, init);
  const text = await res.text();
  let json;
  try {
    json = text ? JSON.parse(text) : undefined;
  } catch {
    json = undefined;
  }
  return { status: res.status, headers: res.headers, json, text };
}

export function createHttp(config) {
  const apikey = { apikey: config.publishableKey };
  const bearer = (token) => (token ? { Authorization: `Bearer ${token}` } : {});

  return {
    /** 백엔드 API (/api/v1 아래는 path에 /api/v1 포함해서 넘겨요) */
    api(path, { token, ...opts } = {}) {
      return send(`${config.apiUrl}${path}`, { ...opts, headers: { ...bearer(token), ...opts.headers } });
    },
    /** Supabase REST (PostgREST). token이 없으면 anon(공개 키만) */
    rest(path, { token, ...opts } = {}) {
      return send(`${config.supabaseUrl}/rest/v1/${path}`, {
        ...opts,
        headers: { ...apikey, ...bearer(token), ...opts.headers },
      });
    },
    /** Supabase Storage */
    storage(path, { token, ...opts } = {}) {
      return send(`${config.supabaseUrl}/storage/v1/${path}`, {
        ...opts,
        headers: { ...apikey, ...bearer(token), ...opts.headers },
      });
    },
    /** 절대 주소 (서명된 업로드 주소 등) */
    url(url, opts = {}) {
      return send(url, { ...opts, headers: { ...apikey, ...opts.headers } });
    },
    /** Supabase Auth */
    auth(path, opts = {}) {
      return send(`${config.supabaseUrl}/auth/v1/${path}`, { ...opts, headers: { ...apikey, ...opts.headers } });
    },
  };
}

/** 정책(8자 이상, 대·소문자 + 숫자)을 만족하는 매번 새 무작위 비밀번호. 저장·출력하지 않아요. */
export const randomPassword = () => `Aa1-${randomUUID()}`;

export const ok2xx = (status) => status >= 200 && status < 300;

/** PostgREST 결과가 "행 0개 또는 거부"인지 */
export function noRows(res) {
  if (!ok2xx(res.status)) return true;
  return Array.isArray(res.json) && res.json.length === 0;
}

export const shortStatus = (res) => `${res.status}${res.json?.error?.code ? ` ${res.json.error.code}` : res.json?.code ? ` ${res.json.code}` : ''}`;
