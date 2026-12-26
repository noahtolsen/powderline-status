import { parseSkiApiStatus } from '../../src/data/status/parsers';
import { SKI_API_SLUGS } from '../../src/data/status/slugs';
import { HttpError, mapWithConcurrency } from '../http';
import type { CollectorContext, ProviderResult, StatusProvider } from '../types';
import { sanitizeStatus } from '../validate';

export const skiApiProvider = {
  id: 'skiapi',
  label: 'SkiAPI',
  priority: 20,
  async collect(ctx: CollectorContext, skipIds?: ReadonlySet<string>): Promise<ProviderResult> {
    const start = Date.now();
    const targets = ctx.resorts.flatMap(({ id }) => {
      const slug = SKI_API_SLUGS.get(id);
      return slug && !skipIds?.has(id) ? [{ id, slug }] : [];
    });
    const records: ProviderResult['records'] = {};
    const errors: string[] = [];
    let attempted = 0;
    let rateLimited = false;
    await mapWithConcurrency(targets, 4, async ({ id, slug }) => {
      if (rateLimited) return;
      attempted++;
      try {
        const { data, status } = await ctx.fetchJson(`https://api.skiapi.com/v1/resort/${slug}`);
        if (status !== 200) throw new HttpError(status);
        // The parser verifies the slug and requires a positive inventory, even for 0% open.
        const record = parseSkiApiStatus(data, id, ctx.now);
        if (record) records[id] = sanitizeStatus(record, ctx.now);
      } catch (error) {
        if (error instanceof HttpError && error.status === 429) rateLimited = true;
        errors.push(`${id}: ${error instanceof Error ? error.message : String(error)}`);
      }
    });
    return {
      records,
      stats: {
        attempted, matched: Object.keys(records).length, failed: errors.length,
        durationMs: Date.now() - start, errors,
      },
    };
  },
} satisfies StatusProvider;
