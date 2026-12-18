// 작은 메모리 캐시 (외부 연동용, TS §7).
// - 성공한 값은 ttlMs 동안, 실패는 errorTtlMs 동안 기억해요(외부 서비스가 죽었을 때 매 요청마다 두드리지 않게).
// - 같은 키를 동시에 요청하면 외부 호출은 한 번만 해요(진행 중인 Promise 공유).
// - maxEntries를 넘으면 가장 오래된 것부터 지워요. Render가 잠들면 사라지지만 다시 받아 오면 돼요.
type Entry<T> =
  | { kind: 'value'; value: T; expires: number }
  | { kind: 'error'; error: unknown; expires: number }
  | { kind: 'pending'; promise: Promise<T> };

export interface TtlCacheOptions {
  ttlMs: number;
  /** 실패를 기억할 시간. 0이면 기억하지 않아요. */
  errorTtlMs?: number;
  maxEntries?: number;
  now?: () => number;
}

export class TtlCache<T> {
  private readonly map = new Map<string, Entry<T>>();
  private readonly now: () => number;

  constructor(private readonly opts: TtlCacheOptions) {
    this.now = opts.now ?? Date.now;
  }

  async getOrLoad(key: string, loader: () => Promise<T>): Promise<T> {
    const hit = this.map.get(key);
    if (hit) {
      if (hit.kind === 'pending') return hit.promise;
      if (hit.expires > this.now()) {
        if (hit.kind === 'error') throw hit.error;
        return hit.value;
      }
      this.map.delete(key);
    }

    const promise = loader().then(
      (value) => {
        this.set(key, { kind: 'value', value, expires: this.now() + this.opts.ttlMs });
        return value;
      },
      (error: unknown) => {
        const errorTtl = this.opts.errorTtlMs ?? 0;
        if (errorTtl > 0) this.set(key, { kind: 'error', error, expires: this.now() + errorTtl });
        else this.map.delete(key);
        throw error;
      },
    );
    this.set(key, { kind: 'pending', promise });
    return promise;
  }

  clear() {
    this.map.clear();
  }

  get size() {
    return this.map.size;
  }

  private set(key: string, entry: Entry<T>) {
    this.map.delete(key); // 최근 것을 뒤로 보내요
    this.map.set(key, entry);
    const max = this.opts.maxEntries ?? 500;
    while (this.map.size > max) {
      const oldest = this.map.keys().next().value as string;
      this.map.delete(oldest);
    }
  }
}
