// 외부 호출 도우미 (TS §8.1, CL S-71·S-72).
// - 시간 제한(기본 5초): 응답 헤더뿐 아니라 본문을 다 읽을 때까지 포함해요.
// - 응답 크기 제한: Content-Length가 크면 바로, 없으면 읽는 도중에 넘는 순간 끊어요.
// - 리다이렉트는 따라가지 않고 오류로 처리해요 (허용 주소가 내부 주소로 넘기는 우회 방지).
// - 오류 메시지에는 주소·쿼리(NEIS 키, iCal 주소)를 절대 넣지 않아요. 로그에 그대로 남을 수 있어서예요.

export type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

export type ExternalErrorKind = 'timeout' | 'too_large' | 'redirect' | 'http' | 'network' | 'invalid' | 'not_allowed' | 'not_configured';

export class ExternalError extends Error {
  constructor(
    readonly kind: ExternalErrorKind,
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'ExternalError';
  }
}

export interface FetchLimits {
  fetcher: Fetcher;
  timeoutMs?: number;
  maxBytes?: number;
  accept?: string;
}

export const DEFAULT_TIMEOUT_MS = 5_000;
export const DEFAULT_MAX_BYTES = 1024 * 1024;

export async function fetchText(url: string, limits: FetchLimits): Promise<string> {
  const timeoutMs = limits.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = limits.maxBytes ?? DEFAULT_MAX_BYTES;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    let res: Response;
    try {
      res = await limits.fetcher(url, {
        signal: controller.signal,
        redirect: 'manual',
        headers: { accept: limits.accept ?? '*/*', 'user-agent': 'family-dashboard/0.1' },
      });
    } catch {
      throw controller.signal.aborted
        ? new ExternalError('timeout', 'external request timed out')
        : new ExternalError('network', 'external request failed');
    }

    if ((res.status >= 300 && res.status < 400) || res.type === 'opaqueredirect') {
      await res.body?.cancel().catch(() => {});
      throw new ExternalError('redirect', 'external redirect refused', res.status);
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      throw new ExternalError('http', `external http ${res.status}`, res.status);
    }

    const declared = Number(res.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > maxBytes) {
      await res.body?.cancel().catch(() => {});
      throw new ExternalError('too_large', 'external response too large');
    }

    if (!res.body) return '';
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          controller.abort();
          throw new ExternalError('too_large', 'external response too large');
        }
        chunks.push(value);
      }
    } catch (err) {
      await reader.cancel().catch(() => {});
      if (err instanceof ExternalError) throw err;
      throw controller.signal.aborted
        ? new ExternalError('timeout', 'external request timed out')
        : new ExternalError('network', 'external response interrupted');
    }
    return new TextDecoder('utf-8').decode(Buffer.concat(chunks));
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchJson(url: string, limits: FetchLimits): Promise<unknown> {
  const text = await fetchText(url, { accept: 'application/json', ...limits });
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new ExternalError('invalid', 'external response is not json');
  }
}
