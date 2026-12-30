import { snowAmount } from '../../src/data/status/snowfall';
import type { ResortStatus } from '../../src/types/sources';
import { HttpError } from '../http';
import type { CollectorContext, ProviderId, ProviderResult, StatusProvider } from '../types';
import { normalizePair, sanitizeStatus } from '../validate';

export type Pair = ReturnType<typeof normalizePair>;
export type Reading = Partial<Pick<ResortStatus,
  'observedAt' | 'lastUpdatedLabel' | 'operatingState' | 'openingDateLabel' | 'baseDepthCm' | 'sourceLabel'
  | 'snow24hCm' | 'snow48hCm'
>> & {
  source?: ProviderId;
  runs?: Pair;
  lifts?: Pair;
  issue?: string;
};

export interface Feed {
  ids: string[];
  read(ctx: CollectorContext): Promise<Record<string, Reading>>;
}

export function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export async function fetchText(ctx: CollectorContext, url: string) {
  const response = await ctx.fetchText(url);
  if (response.status !== 200) throw new HttpError(response.status);
  return response.text;
}

export async function fetchJson<T>(ctx: CollectorContext, url: string) {
  const response = await ctx.fetchJson<T>(url);
  if (response.status !== 200) throw new HttpError(response.status);
  return response.data;
}

export function single(id: string, read: (ctx: CollectorContext) => Promise<Reading>): Feed {
  return { ids: [id], read: async ctx => ({ [id]: await read(ctx) }) };
}

export function page(id: string, url: string, parse: (body: string, now: number) => Reading) {
  return single(id, async ctx => parse(await fetchText(ctx, url), ctx.now));
}

// A feed may serve many resorts. Count attempts per requested resort, but fetch each feed once.
export function provider(id: ProviderId, label: string, priority: number, feeds: Feed[]):
  StatusProvider & { readonly resortIds: readonly string[] } {
  return {
    id, label, priority, resortIds: feeds.flatMap(feed => feed.ids),
    async collect(ctx) {
      const start = Date.now();
      const records: ProviderResult['records'] = {};
      const errors: string[] = [];
      const requested = new Set(ctx.resorts.map(resort => resort.id));
      const jobs = feeds.map(feed => ({
        feed, ids: feed.ids.filter(key => requested.has(key)),
      })).filter(job => job.ids.length);
      const attempted = jobs.reduce((n, job) => n + job.ids.length, 0);

      // Bound fan-out, especially for the individual pages on skiutah.com.
      for (let i = 0; i < jobs.length; i += 4) {
        await Promise.all(jobs.slice(i, i + 4).map(async ({ feed, ids }) => {
          try {
            const reports = await feed.read(ctx);
            for (const resortId of ids) {
              const reading = reports[resortId];
              if (!reading) {
                errors.push(`${resortId}: no report`);
                continue;
              }
              const { runs, lifts, source, issue, ...fields } = reading;
              if (issue) errors.push(`${resortId}: ${issue}`);
              const status = sanitizeStatus({
                ...fields, resortId, source: source ?? id, fetchedAt: ctx.now,
                runsOpen: runs?.open, runsTotal: runs?.total,
                liftsOpen: lifts?.open, liftsTotal: lifts?.total,
              }, ctx.now);
              if (status.operatingState !== 'unreported') records[resortId] = status;
              else if (!issue) errors.push(`${resortId}: no valid counts or state`);
            }
          } catch (error) {
            errors.push(`${ids.join(', ')}: ${errorText(error)}`);
          }
        }));
      }
      const matched = Object.keys(records).length;
      return {
        records, stats: { attempted, matched, failed: attempted - matched, durationMs: Date.now() - start, errors },
      };
    },
  };
}

export function numeric(value: unknown): number | null {
  if (typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim())) value = Number(value);
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function inches(value: unknown) {
  const depth = numeric(value);
  return depth == null || depth < 0 ? null : Math.round(depth * 2.54);
}

// Keep the unit, window and order of the labels specific to each report.
// Base depths round to whole cm, new snowfall retains fractional inches until validation.
export function snowTotals(text: string, unit: 'cm' | 'in', day: RegExp, twoDays?: RegExp) {
  return {
    snow24hCm: snowAmount(day.exec(text)?.[1], unit),
    snow48hCm: twoDays ? snowAmount(twoDays.exec(text)?.[1], unit) : null,
  };
}

export function pair(open?: unknown, total?: unknown) {
  return normalizePair(numeric(open), numeric(total));
}

export function sumPairs(parts: Pair[]) {
  let open = 0;
  let total = 0;
  for (const part of parts) {
    if (part.open == null || part.total == null) return pair();
    open += part.open;
    total += part.total;
  }
  return normalizePair(open, total);
}

export function inventory(statuses: unknown[]) {
  let open = 0;
  for (const status of statuses) {
    const state = typeof status === 'string' ? status.trim().toLowerCase() : '';
    if (state === 'open') open++;
    else if (!/^(closed|expected|scheduled|delayed|hold|on[ _-]hold|standby)$/.test(state)) return pair();
  }
  return normalizePair(open, statuses.length);
}

export function decode(text: string) {
  return text.replace(/&(?:nbsp|#160);/gi, ' ').replace(/&(?:quot|rdquo|#34|#8221|#8243);|[”″]/gi, '"')
    .replace(/&(?:apos|#39|#x27);/gi, "'").replace(/&amp;/gi, '&');
}

export function staticMarkup(html: string) {
  return html.replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|svg|noscript|template)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');
}

export function visible(html: string) {
  return decode(staticMarkup(html).replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

export function attr(tag: string | undefined, name: string) {
  return tag?.match(new RegExp(`\\s${name}\\s*=\\s*(["'])([\\s\\S]*?)\\1`, 'i'))?.[2]?.trim();
}

// Keep the label adjacent to both integers so dates, parks and grooming counts cannot supply a pair.
const fraction = '(\\d{1,4})\\s*(?:/\\s*(?:of\\s+)?|(?:out\\s+)?of\\s+)(\\d{1,4})';
export function ratio(text: string, before: string, after = '') {
  const match = text.match(new RegExp(`(?:^|\\s)${before}${fraction}${after}(?=\\s|$)`, 'i'));
  return pair(match?.[1], match?.[2]);
}

export function isoTime(value: unknown) {
  if (typeof value !== 'string' || !/(?:Z|[+-]\d\d:?\d\d)$/i.test(value)) return {};
  const observedAt = Date.parse(value.replace(' ', 'T'));
  return Number.isFinite(observedAt) ? { observedAt, lastUpdatedLabel: value } : {};
}

export const mountain = 'America/Denver';
export const eastern = 'America/New_York';

// Interpret unzoned report times at the resort, independently of the collector host's timezone.
export function localTime(label: string | undefined, timeZone: string, now?: number) {
  if (!label) return {};
  const date = label.replace(/\s+(?:at|\||-)\s+/i, ' ').replace(/(\d)(am|pm)\b/i, '$1 $2')
    .replace(/(\d)h(\d)/, '$1:$2').replace(/\s+M[SD]?T$/i, '');
  let wall = Date.parse(`${date} UTC`);
  if (now != null && !/\b\d{4}\b/.test(date)) {
    const year = new Date(now).getUTCFullYear();
    wall = [year - 1, year, year + 1].map(y => Date.parse(`${date} ${y} UTC`))
      .sort((a, b) => Math.abs(a - now) - Math.abs(b - now))[0]!;
  }
  if (!Number.isFinite(wall)) return {};
  const format = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' });
  const stamp = new Date(wall).toISOString().slice(0, -1);
  let observedAt = wall;
  // The first estimate can cross a daylight-saving boundary.
  for (let i = 0; i < 2; i++) {
    const zone = format.formatToParts(observedAt).find(part => part.type === 'timeZoneName')?.value;
    if (!zone?.startsWith('GMT')) return {};
    observedAt = Date.parse(stamp + zone.slice(3));
  }
  return { observedAt, lastUpdatedLabel: label };
}
