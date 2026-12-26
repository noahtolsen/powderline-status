import type { ResortStatus, ResortStatusSource } from '../src/types/sources';
import type { CollectorResort } from './resorts';

export type ProviderId = Exclude<ResortStatusSource, 'calendar'>;

export interface FetchOptions {
  headers?: Record<string, string>;
  timeoutMs?: number;
  etag?: string | null;
}

export interface CollectorContext {
  now: number;
  fetchText(url: string, opts?: FetchOptions): Promise<{
    status: number;
    text: string;
    etag?: string | null;
  }>;
  fetchJson<T = unknown>(url: string, opts?: FetchOptions): Promise<{
    status: number;
    data: T;
    etag?: string | null;
  }>;
  resorts: readonly CollectorResort[];
}

export interface ProviderResult {
  records: Record<string, ResortStatus>;
  stats: {
    attempted: number;
    matched: number;
    failed: number;
    durationMs: number;
    errors: string[];
  };
}

export interface StatusProvider {
  id: ProviderId;
  label: string;
  /** Higher numbers take precedence among valid reports. */
  priority: number;
  collect(ctx: CollectorContext): Promise<ProviderResult>;
}
