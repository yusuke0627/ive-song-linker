import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { FetchLike } from './types';

/** デフォルトのファイルキャッシュ保存先ディレクトリ（.gitignore 対象） */
export const DEFAULT_CACHE_DIR = resolve(process.cwd(), 'data/.cache');

/** パイプライン共通の丁寧な User-Agent ヘッダ */
export const PIPELINE_USER_AGENT =
  'ive-song-linker/0.1.0 (https://github.com/yusuke0627/ive-song-linker)';

interface CacheEnvelope<T> {
  cachedAt: number;
  key: string;
  value: T;
}

export interface FileCacheOptions {
  /** キャッシュ保存先ディレクトリ */
  cacheDir?: string;
  /** キャッシュ有効期限（ミリ秒、未指定時は無期限） */
  ttlMs?: number;
  /** false にすると読み書きを無効化 */
  enabled?: boolean;
}

/** ファイルバックの HTTP／クエリキャッシュ */
export class FileCache {
  private readonly cacheDir: string;
  private readonly ttlMs?: number;
  private readonly enabled: boolean;

  constructor(options: FileCacheOptions = {}) {
    this.cacheDir = options.cacheDir ?? DEFAULT_CACHE_DIR;
    this.ttlMs = options.ttlMs;
    this.enabled = options.enabled ?? true;
  }

  /** 名前空間とキーから安全なキャッシュファイルパスを算出する */
  private getFilePath(namespace: string, key: string): string {
    const safeNamespace = namespace.replace(/[^a-zA-Z0-9_-]/g, '_');
    const digest = createHash('sha256').update(key).digest('hex');
    return join(this.cacheDir, safeNamespace, `${digest}.json`);
  }

  /** キャッシュから値を読み出す（未登録・期限切れ・破損時は null） */
  get<T>(namespace: string, key: string): T | null {
    if (!this.enabled) {
      return null;
    }

    const filePath = this.getFilePath(namespace, key);
    if (!existsSync(filePath)) {
      return null;
    }

    try {
      const raw = readFileSync(filePath, 'utf8');
      const parsed = JSON.parse(raw) as CacheEnvelope<T>;
      if (
        this.ttlMs !== undefined &&
        Date.now() - parsed.cachedAt > this.ttlMs
      ) {
        return null;
      }
      return parsed.value;
    } catch {
      return null;
    }
  }

  /** キャッシュへ値を永続化する */
  set<T>(namespace: string, key: string, value: T): void {
    if (!this.enabled) {
      return;
    }

    const filePath = this.getFilePath(namespace, key);
    const parentDir = resolve(filePath, '..');
    mkdirSync(parentDir, { recursive: true });

    const envelope: CacheEnvelope<T> = {
      cachedAt: Date.now(),
      key,
      value,
    };
    writeFileSync(filePath, JSON.stringify(envelope), 'utf8');
  }

  /** キャッシュ済みなら返し、未登録なら fetcher を実行して保存する */
  async getOrFetch<T>(
    namespace: string,
    key: string,
    fetcher: () => Promise<T>,
  ): Promise<T> {
    const cached = this.get<T>(namespace, key);
    if (cached !== null) {
      return cached;
    }

    const fresh = await fetcher();
    this.set(namespace, key, fresh);
    return fresh;
  }
}

/** 外部 API への丁寧なレート制限スロットル制御クラス */
export class RateLimiter {
  private readonly minIntervalMs: number;
  private lastRequestAt = 0;
  private queue: Promise<void> = Promise.resolve();

  constructor(minIntervalMs: number) {
    this.minIntervalMs = Math.max(0, minIntervalMs);
  }

  /** 前回リクエストから minIntervalMs 以上経過するまで直列に待機する */
  async wait(): Promise<void> {
    if (this.minIntervalMs <= 0) {
      return;
    }

    const task = this.queue.then(async () => {
      const now = Date.now();
      const elapsed = now - this.lastRequestAt;
      const waitMs = this.minIntervalMs - elapsed;
      if (waitMs > 0 && this.lastRequestAt > 0) {
        await sleep(waitMs);
      }
      this.lastRequestAt = Date.now();
    });

    this.queue = task.catch(() => undefined);
    await task;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolvePromise) => {
    setTimeout(resolvePromise, ms);
  });
}

export interface CachedJsonFetchOptions {
  /** キャッシュ名前空間（例: "musicbrainz", "vndb"） */
  namespace: string;
  /** キャッシュキー（省略時は method + url + body） */
  cacheKey?: string;
  /** リクエスト先 URL */
  url: string;
  /** HTTP オプション */
  init?: RequestInit;
  /** キャッシュインスタンス */
  cache?: FileCache;
  /** レートリミッタ */
  rateLimiter?: RateLimiter;
  /** テスト用 fetch 実装の差し替え */
  fetchFn?: FetchLike;
  /** 429 / 503 時の最大リトライ回数（デフォルト 4） */
  maxRetries?: number;
  /** 単一リクエストのタイムアウト（ミリ秒、デフォルト 20,000ms） */
  timeoutMs?: number;
}

/** キャッシュおよびレート制限付きで JSON API を呼び出す共通ヘルパー */
export async function fetchJsonWithCache<T>(
  options: CachedJsonFetchOptions,
): Promise<T> {
  const method = options.init?.method ?? 'GET';
  const bodyStr = typeof options.init?.body === 'string' ? options.init.body : '';
  const cacheKey = options.cacheKey ?? `${method}:${options.url}:${bodyStr}`;
  const cache = options.cache;
  const fetchFn: FetchLike = options.fetchFn ?? fetch;
  const maxRetries = options.maxRetries ?? 4;
  const timeoutMs = options.timeoutMs ?? 20_000;

  const executor = async (): Promise<T> => {
    let attempt = 0;
    while (true) {
      if (options.rateLimiter) {
        await options.rateLimiter.wait();
      }

      const headers = new Headers(options.init?.headers);
      if (!headers.has('User-Agent')) {
        headers.set('User-Agent', PIPELINE_USER_AGENT);
      }
      if (!headers.has('Accept')) {
        headers.set('Accept', 'application/json');
      }

      let response: Response;
      try {
        const signal =
          options.init?.signal ??
          (typeof AbortSignal !== 'undefined' &&
          typeof AbortSignal.timeout === 'function'
            ? AbortSignal.timeout(timeoutMs)
            : undefined);
        response = await fetchFn(options.url, {
          ...options.init,
          headers,
          ...(signal ? { signal } : {}),
        });
      } catch (error) {
        if (attempt < maxRetries) {
          attempt += 1;
          await sleep(Math.min(10_000, 1200 * 2 ** (attempt - 1)));
          continue;
        }
        throw error;
      }

      if (
        (response.status === 429 ||
          response.status === 500 ||
          response.status === 502 ||
          response.status === 503 ||
          response.status === 504) &&
        attempt < maxRetries
      ) {
        const retryAfterSec = Number(response.headers.get('Retry-After'));
        const delayMs =
          Number.isFinite(retryAfterSec) && retryAfterSec > 0
            ? Math.min(15_000, retryAfterSec * 1000)
            : Math.min(10_000, 1500 * 2 ** attempt);
        attempt += 1;
        await sleep(delayMs);
        continue;
      }

      if (!response.ok) {
        throw new Error(
          `HTTP ${response.status} ${response.statusText} (${options.url})`,
        );
      }

      return (await response.json()) as T;
    }
  };

  if (cache) {
    return cache.getOrFetch(options.namespace, cacheKey, executor);
  }
  return executor();
}
