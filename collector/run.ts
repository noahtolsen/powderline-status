import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ResortStatus, StatusSnapshot } from '../src/types/sources';
import { createCollectorContext } from './http';
import { getDefaultProviders, getFallbackProviders, PRIMARY_PROVIDERS } from './providers';
import type { CollectorContext, ProviderResult, StatusProvider } from './types';
import { buildSnapshot, mergeWithPrevious } from './validate';

export interface CollectorRunReport {
  generatedAt: number;
  durationMs: number;
  providers: (Pick<StatusProvider, 'id' | 'label'> & ProviderResult['stats'])[];
  coverage: StatusSnapshot['coverage'] & { total: number };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// The half-hourly workflow can reuse LiftRadar's single index for the intervening run.
const LIFTRADAR_MIN_INTERVAL_MS = 55 * 60_000;

function recentLiftRadarRecords(previous: Record<string, ResortStatus>, now: number) {
  // Check raw fetch times before validation clamps future timestamps to now.
  const recent = Object.fromEntries(Object.entries(previous).filter(([, record]) =>
    record?.source === 'liftradar' && Number.isSafeInteger(record.fetchedAt) &&
    now >= record.fetchedAt && now - record.fetchedAt < LIFTRADAR_MIN_INTERVAL_MS,
  ));
  return mergeWithPrevious({}, recent, now);
}

export async function runCollector(options: {
  providers: StatusProvider[];
  fallbackProviders?: (coveredRunIds: ReadonlySet<string>) => StatusProvider[];
  ctx: CollectorContext;
  previous?: Record<string, ResortStatus> | null;
  force?: boolean;
}): Promise<{ snapshot: StatusSnapshot; report: CollectorRunReport }> {
  const { ctx, providers, fallbackProviders, previous } = options;
  const start = Date.now();
  const batches: { priority: number; records: ProviderResult['records'] }[] = [];
  const stats: CollectorRunReport['providers'] = [];

  async function collect(group: StatusProvider[]) {
    const durations: number[] = [];
    const results = await Promise.allSettled(group.map(async (provider, index) => {
      const started = Date.now();
      try {
        if (provider.id === 'liftradar' && previous && !options.force) {
          const records = recentLiftRadarRecords(previous, ctx.now);
          if (Object.keys(records).length) {
            // Retain primary priority and original timestamps so SkiAPI cannot displace fresh runs.
            return { records, stats: { attempted: 0, matched: 0, failed: 0, durationMs: 0, errors: [] } };
          }
        }
        return await provider.collect(ctx);
      } finally {
        durations[index] = Date.now() - started;
      }
    }));
    // Preserve registry order for equal priorities and for repeatable health reports.
    results.forEach((result, index) => {
      const { id, label, priority } = group[index]!;
      if (result.status === 'fulfilled') {
        batches.push({ priority, records: result.value.records });
        stats.push({ id, label, ...result.value.stats });
      } else {
        stats.push({
          id, label, attempted: 1, matched: 0, failed: 1,
          durationMs: durations[index]!, errors: [errorMessage(result.reason)],
        });
      }
    });
  }

  await collect(providers);
  if (fallbackProviders) {
    const coveredRunIds = new Set<string>();
    for (const { records } of batches) {
      // Recompute tier and age for each primary, including reused LiftRadar records.
      const current = mergeWithPrevious(records, null, ctx.now);
      for (const { id } of ctx.resorts) {
        const record = current[id];
        if (record?.tier === 'runs' && !record.stale) coveredRunIds.add(id);
      }
    }
    await collect(fallbackProviders(coveredRunIds));
  }

  const merged = mergeWithPrevious(batches, previous, ctx.now);
  const snapshot = buildSnapshot(merged, ctx.resorts, ctx.now);
  const report = {
    generatedAt: ctx.now, durationMs: Date.now() - start, providers: stats,
    coverage: { ...snapshot.coverage, total: snapshot.resortCount },
  };
  return { snapshot, report };
}

function previousRecords(value: unknown) {
  const snapshot = value as Partial<StatusSnapshot> | null;
  if (snapshot?.version !== 1 || !snapshot.resorts ||
      typeof snapshot.resorts !== 'object' || Array.isArray(snapshot.resorts)) {
    throw new Error('Expected a version 1 status snapshot');
  }
  return snapshot.resorts;
}

async function loadPrevious(ctx: CollectorContext, path?: string, url?: string) {
  if (path) return previousRecords(JSON.parse(await readFile(path, 'utf8')));
  if (!url) return null;
  try {
    const { data } = await ctx.fetchJson(url, { timeoutMs: 8_000 });
    return previousRecords(data);
  } catch (error) {
    console.info(`Collecting without a previous snapshot (${errorMessage(error)})`);
    return null;
  }
}

async function writeJson(path: string, value: StatusSnapshot | CollectorRunReport) {
  await mkdir(dirname(path), { recursive: true });
  const temp = `${path}.${process.pid}.tmp`;
  try {
    await writeFile(temp, JSON.stringify(value) + '\n');
    await rename(temp, path);
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      out: { type: 'string', default: 'collector/out/status.json' },
      prev: { type: 'string' },
      'prev-url': { type: 'string' },
      report: { type: 'string' },
      only: { type: 'string' },
    },
  });
  if (values.report && resolve(values.out) === resolve(values.report)) {
    throw new Error('--out and --report must point to different files');
  }
  const only = values.only?.split(',').map(id => id.trim());
  if (only) {
    const available: string[] = getDefaultProviders().map(provider => provider.id);
    const unknown = only.filter(id => !available.includes(id));
    if (unknown.length) {
      throw new Error(`Unknown provider(s) "${unknown.join(', ')}". Available: ${available.join(', ')}`);
    }
  }
  const selected = (provider: StatusProvider) => !only || only.includes(provider.id);
  const ctx = createCollectorContext();
  const previous = await loadPrevious(ctx, values.prev, values['prev-url']);
  const { snapshot, report } = await runCollector({
    ctx, previous, providers: PRIMARY_PROVIDERS.filter(selected),
    force: only?.includes('liftradar'),
    fallbackProviders: ids => getFallbackProviders(ids).filter(selected),
  });
  await writeJson(values.out, snapshot);
  if (values.report) await writeJson(values.report, report);
  console.table(report.providers.map(({ id, attempted, matched, failed, durationMs }) => (
    { id, attempted, matched, failed, durationMs }
  )));
  console.table([report.coverage]);
}

if (require.main === module) {
  main().catch(error => {
    console.error(errorMessage(error));
    process.exitCode = 1;
  });
}
