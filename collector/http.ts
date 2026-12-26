import { COLLECTOR_RESORTS, type CollectorResort } from './resorts';
import type { CollectorContext, FetchOptions } from './types';

const USER_AGENT = 'Powderline-StatusCollector/1.0 (+https://github.com/noahtolsen/powderline-status)';
const MAX_BYTES = 5 * 1024 * 1024;
const TOO_LARGE = 'response exceeds 5 MB';

export class HttpError extends Error {
  constructor(readonly status: number, message = '') {
    super(`HTTP ${status}${message ? `: ${message}` : ''}`);
    this.name = 'HttpError';
  }
}

// Node fetch decompresses the stream. Content-Length alone cannot bound decoded bytes.
async function readText(response: Response): Promise<string> {
  if (Number(response.headers.get('content-length')) > MAX_BYTES) {
    await response.body?.cancel();
    throw new HttpError(response.status, TOO_LARGE);
  }
  const reader = response.body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder();
  let size = 0;
  let text = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > MAX_BYTES) {
      await reader.cancel();
      throw new HttpError(response.status, TOO_LARGE);
    }
    text += decoder.decode(value, { stream: true });
  }
}

export function createCollectorContext(opts: {
  now?: number;
  resorts?: readonly CollectorResort[];
  timeoutMs?: number;
  userAgent?: string;
} = {}): CollectorContext {
  async function fetchText(url: string, request: FetchOptions = {}) {
    const headers = new Headers(request.headers);
    headers.set('User-Agent', opts.userAgent ?? USER_AGENT);
    headers.set('Accept-Encoding', 'gzip, deflate');
    if (request.etag) headers.set('If-None-Match', request.etag);

    const controller = new AbortController();
    const timeoutMs = request.timeoutMs ?? opts.timeoutMs ?? 10_000;
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, { headers, signal: controller.signal, redirect: 'manual' });
      const { status } = response;
      const etag = response.headers.get('etag');
      if (status === 304) return { status, text: '', etag: etag ?? request.etag ?? null };
      if (!response.ok) {
        await response.body?.cancel();
        throw new HttpError(status);
      }
      return { status, text: await readText(response), etag };
    } catch (error) {
      if (controller.signal.aborted) throw new Error(`Request timed out after ${timeoutMs} ms`);
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    now: opts.now ?? Date.now(),
    resorts: opts.resorts ?? COLLECTOR_RESORTS,
    fetchText,
    async fetchJson<T>(url: string, request?: FetchOptions) {
      const { status, text, etag } = await fetchText(url, request);
      try {
        // The shared contract uses status to distinguish bodyless responses.
        const data: T = status === 304 || status === 204 ? null : JSON.parse(text);
        return { status, data, etag };
      } catch {
        throw new HttpError(status, 'invalid JSON');
      }
    },
  };
}

/** Keep at most `concurrency` callbacks in flight, returning results in input order. */
export async function mapWithConcurrency<T, R>(
  items: readonly T[], concurrency: number, fn: (item: T, index: number) => Promise<R> | R,
): Promise<R[]> {
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new RangeError('Concurrency must be a positive integer');
  }
  const results: R[] = [];
  let next = 0;
  let failure: { reason: unknown } | undefined;
  async function worker() {
    while (!failure && next < items.length) {
      const index = next++;
      try {
        results[index] = await fn(items[index]!, index);
      } catch (reason) {
        // Stop scheduling work, but let other in-flight requests settle before rejecting.
        failure ??= { reason };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  if (failure) throw failure.reason;
  return results;
}
