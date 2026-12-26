import type { ResortStatus } from '../../src/types/sources';
import type { CollectorContext, ProviderId, ProviderResult, StatusProvider } from '../types';
import { normalizePair, sanitizeStatus } from '../validate';

type Pair = ReturnType<typeof normalizePair>;
type Reading = Partial<Pick<ResortStatus,
  'observedAt' | 'lastUpdatedLabel' | 'operatingState' | 'openingDateLabel' | 'baseDepthCm'
>> & {
  source?: ProviderId;
  runs?: Pair;
  lifts?: Pair;
  issue?: string;
};

interface Feed {
  ids: string[];
  read(ctx: CollectorContext): Promise<Record<string, Reading>>;
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

async function fetchText(ctx: CollectorContext, url: string) {
  const response = await ctx.fetchText(url);
  if (response.status !== 200) throw new Error(`HTTP ${response.status}`);
  return response.text;
}

async function fetchJson<T>(ctx: CollectorContext, url: string) {
  const response = await ctx.fetchJson<T>(url);
  if (response.status !== 200) throw new Error(`HTTP ${response.status}`);
  return response.data;
}

function single(id: string, read: (ctx: CollectorContext) => Promise<Reading>): Feed {
  return { ids: [id], read: async ctx => ({ [id]: await read(ctx) }) };
}

function page(id: string, url: string, parse: (body: string, now: number) => Reading) {
  return single(id, async ctx => parse(await fetchText(ctx, url), ctx.now));
}

// A feed may serve many resorts. Count attempts per requested resort, but fetch each feed once.
function provider(id: ProviderId, label: string, priority: number, feeds: Feed[]):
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

function numeric(value: unknown): number | null {
  if (typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim())) value = Number(value);
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function inches(value: unknown) {
  const depth = numeric(value);
  return depth == null || depth < 0 ? null : Math.round(depth * 2.54);
}

function pair(open?: unknown, total?: unknown) {
  return normalizePair(numeric(open), numeric(total));
}

function sumPairs(parts: Pair[]) {
  let open = 0;
  let total = 0;
  for (const part of parts) {
    if (part.open == null || part.total == null) return pair();
    open += part.open;
    total += part.total;
  }
  return normalizePair(open, total);
}

function inventory(statuses: unknown[]) {
  let open = 0;
  for (const status of statuses) {
    const state = typeof status === 'string' ? status.trim().toLowerCase() : '';
    if (state === 'open') open++;
    else if (!/^(closed|expected|scheduled|delayed|hold|on[ _-]hold|standby)$/.test(state)) return pair();
  }
  return normalizePair(open, statuses.length);
}

function decode(text: string) {
  return text.replace(/&(?:nbsp|#160);/gi, ' ').replace(/&(?:quot|rdquo|#34|#8221|#8243);|[”″]/gi, '"')
    .replace(/&(?:apos|#39|#x27);/gi, "'").replace(/&amp;/gi, '&');
}

function visible(html: string) {
  return decode(html.replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|svg|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function attr(tag: string | undefined, name: string) {
  return tag?.match(new RegExp(`\\s${name}\\s*=\\s*(["'])([\\s\\S]*?)\\1`, 'i'))?.[2]?.trim();
}

// Keep the label adjacent to both integers so dates, parks and grooming counts cannot supply a pair.
const fraction = '(\\d{1,4})\\s*(?:/\\s*(?:of\\s+)?|(?:out\\s+)?of\\s+)(\\d{1,4})';
function ratio(text: string, before: string, after = '') {
  const match = text.match(new RegExp(`(?:^|\\s)${before}${fraction}${after}(?=\\s|$)`, 'i'));
  return pair(match?.[1], match?.[2]);
}

function isoTime(value: unknown) {
  if (typeof value !== 'string' || !/(?:Z|[+-]\d\d:?\d\d)$/i.test(value)) return {};
  const observedAt = Date.parse(value.replace(' ', 'T'));
  return Number.isFinite(observedAt) ? { observedAt, lastUpdatedLabel: value } : {};
}

const mountain = 'America/Denver';
const eastern = 'America/New_York';

// Interpret unzoned report times at the resort, independently of the collector host's timezone.
function localTime(label: string | undefined, timeZone: string, now?: number) {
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

// SkiBig3
function sunshine(xml: string): Reading {
  function field(name: string) {
    const value = xml.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, 'i'))?.[1]?.trim();
    return value?.replace(/^<!\[CDATA\[([\s\S]*)\]\]>$/, '$1').trim();
  }
  return {
    runs: pair(field('runs-open'), field('runs-total')),
    lifts: pair(field('lifts-open'), field('lifts-total')),
    baseDepthCm: numeric(field('base-lower')),
    ...localTime(field('last_updated'), mountain),
  };
}

function lakeLouise(xml: string): Reading {
  const report = xml.match(/<report\b[^>]*>/i)?.[0];
  const totals = xml.match(/<liftsAndRuns\b[^>]*>/i)?.[0];
  const lower = xml.match(/<location\b[^>]*>/gi)?.find(tag => attr(tag, 'name') === 'Lower Mountain');
  function facilities(kind: 'trail' | 'lift') {
    const items = xml.match(new RegExp(`<${kind}\\b[^>]*>`, 'gi')) ?? [];
    // "realtime" goes to Closed at night. The daily report uses "status".
    const open = attr(totals, kind === 'trail' ? 'runs' : 'lifts');
    return open != null ? pair(open, items.length) : inventory(items.map(tag => attr(tag, 'status')));
  }
  return {
    runs: facilities('trail'), lifts: facilities('lift'),
    baseDepthCm: numeric(attr(lower, 'base')), ...isoTime(attr(report, 'updated')),
  };
}

function norquay(html: string, now: number): Reading {
  const text = visible(html);
  // The Tube Park also has a lift-status badge, but is outside the lift accordions.
  const lifts = [...html.matchAll(/<div\b[^>]*class="jet-toggle__label-text"[^>]*>[^<]*<span\b[^>]*class="lift-status [^"]*"[^>]*>([^<]*)<\/span>/gi)];
  const date = text.match(/Conditions update for (?:\w+,\s*)?([a-z]+ \d{1,2}(?:, \d{4})?)/i)?.[1];
  return {
    runs: ratio(text, 'Runs Open:? '), lifts: inventory(lifts.map(match => match[1])),
    baseDepthCm: numeric(text.match(/Snow Base - Lower Mountain (\d+)\s*cm/i)?.[1]),
    ...localTime(date, mountain, now),
  };
}

export const skiBig3Provider = provider('skibig3', 'SkiBig3', 88, [
  page('banff-sunshine', 'https://xml.skibanff.com/', sunshine),
  page('lake-louise', 'https://status.skilouise.com/api/ski-data', lakeLouise),
  page('mt-norquay', 'https://banffnorquay.com/conditions/', norquay),
]);

// Colorado Ski Country USA. The API includes several ski areas outside the catalog.
const coloradoIds: Record<string, string> = {
  'arapahoe-basin': 'arapahoe-basin', 'aspen-highlands': 'aspen-highlands',
  'aspen-mountain': 'aspen-mountain', 'aspen-buttermilk': 'buttermilk', snowmass: 'aspen-snowmass',
  'copper-mountain': 'copper-mountain', eldora: 'eldora', loveland: 'loveland', monarch: 'monarch',
  'purgatory-resort': 'purgatory', silverton: 'silverton', steamboat: 'steamboat',
  telluride: 'telluride', 'winter-park': 'winter-park',
};

type Fields = Record<string, unknown>;
interface ColoradoRow {
  resort?: Fields;
  snow_report?: Fields | null;
}

function coloradoRuns(report: Fields, resort: Fields) {
  const parts: Pair[] = [];
  for (const level of ['green', 'intermediate', 'black', 'expert']) {
    const available = `available_${level}_trails`;
    const total = report[available] ?? resort[available];
    const open = report[`open_${level}_trails`];
    // Snowmass sometimes omits an open count for a nonempty category.
    if (total === 0 && (open == null || open === '' || open === 0)) continue;
    parts.push(normalizePair(open, total));
  }
  return sumPairs(parts);
}

export const coloradoSkiProvider = provider('coloradoski', 'Colorado Ski Country USA', 85, [{
  ids: Object.values(coloradoIds),
  async read(ctx) {
    const data = await fetchJson<{ open_resorts?: ColoradoRow[]; closed_resorts?: ColoradoRow[] }>(
      ctx, 'https://snow.coloradoski.com/view/publicreport-feed',
    );
    const reports: Record<string, Reading> = {};
    for (const rows of [data?.open_resorts, data?.closed_resorts]) {
      if (!Array.isArray(rows)) continue;
      for (const row of rows) {
        const resort = row?.resort;
        if (!resort || typeof resort.key !== 'string' || !Object.hasOwn(coloradoIds, resort.key)) continue;
        const report = row.snow_report ?? {};
        const opening = resort.resort_opening_date;
        const scheduled = resort.is_open === false && typeof opening === 'string' &&
          /^\d{4}-\d{2}-\d{2}$/.test(opening) && (localTime(opening, mountain).observedAt ?? 0) > ctx.now;
        reports[coloradoIds[resort.key]!] = {
          runs: coloradoRuns(report, resort),
          lifts: normalizePair(report.open_lifts, report.available_lifts ?? resort.available_lifts),
          baseDepthCm: inches(report.mid_mountain_snow_depth),
          operatingState: scheduled ? 'scheduled' : resort.is_open === true ? 'open'
            : resort.is_open === false ? 'closed_temp' : undefined,
          openingDateLabel: scheduled ? opening : null,
          ...isoTime(report.updated),
        };
      }
    }
    return reports;
  },
}]);

// Ski Utah
function utahReport(html: string): Reading {
  const text = visible(html);
  const reading: Reading = {
    baseDepthCm: inches(text.match(/\bbase depth (\d+(?:\.\d+)?)\s*"/i)?.[1]),
    ...isoTime(text.match(/\bupdated (\d{4}-\d\d-\d\d[ T][\d:.]+(?:Z|[+-]\d\d:\d\d))/i)?.[1]),
  };
  for (const [tag] of html.matchAll(/<[^<>]*\bdata-progress-clock\s*=[^<>]*>/gi)) {
    const label = attr(tag, 'aria-label') ?? '';
    const key = /\b(?:terrain|runs?|trails?)\b/i.test(label) ? 'runs' : /\blifts?\b/i.test(label) ? 'lifts' : null;
    if (!key) continue;
    try {
      const clock = JSON.parse(decode(attr(tag, 'data-progress-clock') ?? ''));
      if (typeof clock?.value === 'string') {
        const counts = clock.value.trim().match(/^(\d{1,4})\s*\/\s*(\d{1,4})$/);
        reading[key] = pair(counts?.[1], counts?.[2]);
      }
    } catch {
      // A malformed clock must not discard a valid sibling.
    }
  }
  return reading;
}

function powderMountain(html: string, now: number): Reading {
  const text = visible(html);
  const date = text.match(/Mountain Report \w+, (\w+ \d{1,2}) Updated (\d{1,2}:\d\d [ap]m M[SD]T)/i);
  return {
    source: 'independent',
    lifts: ratio(text, 'Lift Status '), runs: ratio(text, 'Trail Status '),
    baseDepthCm: inches(text.match(/Base Depth (\d+(?:\.\d+)?)\s*"/i)?.[1]),
    ...localTime(date ? `${date[1]} ${date[2]}` : undefined, mountain, now),
  };
}

const utahMembers = [
  'alta', 'beaver-mountain', 'brian-head', 'brighton', 'deer-valley', 'park-city',
  'snowbasin', 'snowbird', 'solitude', 'sundance',
];

export const skiUtahProvider = provider('skiutah', 'Ski Utah', 84, [
  ...utahMembers.map(id => {
    const slug = id === 'park-city' ? 'park-city-mountain' : id;
    return page(id, `https://www.skiutah.com/members/${slug}/snowreport`, utahReport);
  }),
  page('powder-mountain', 'https://powdermountain.com/conditions', powderMountain),
]);

// RCR's refresh pages assign strings to DOM elements. Only accept complete, quoted
// literals in the named assignments. Never execute script or evaluate expressions.
function rcrLiteral(html: string, field: string) {
  return html.match(new RegExp(
    `getElementById\\(\\s*["']${field}["']\\s*\\)\\s*\\.innerHTML\\s*=\\s*(["'])([^"'<>;]{1,48})\\1\\s*;`,
  ))?.[2]?.trim();
}

function rcrResort(id: string, host: string, runs: number, lifts: number, quebec = false) {
  const url = `https://${host}/refresh/refresh.php${quebec ? '?lang=en' : ''}`;
  return page(id, url, html => {
    function counter(name: string, fallback?: string) {
      const raw = rcrLiteral(html, name) ?? (fallback && rcrLiteral(html, fallback));
      return raw && /^\d{1,3}$/.test(raw) ? Number(raw) : null;
    }
    if (quebec) {
      const date = rcrLiteral(html, 'applicationDate') ??
        html.match(/class="drop_date">(\d{4}-\d\d-\d\d \d{1,2}h\d\d [ap]m)</i)?.[1];
      return {
        runs: pair(counter('dropheadertrailsopenday', 'totalTrailsOpenDay'), runs),
        lifts: pair(counter('dropheaderliftsopenday'), lifts),
        ...localTime(date, eastern),
      };
    }
    return {
      runs: pair(counter('snowReportRunsOpen', 'runsOpenHeader'), runs),
      lifts: pair(counter('snowReportLiftsOpen', 'liftOpenCountHeader'), lifts),
      baseDepthCm: counter('snowReportNewSnowFallPack'),
      ...localTime(rcrLiteral(html, 'snowReportTH_SnowreportTodaySaveDate'), mountain),
    };
  });
}

// Official daytime inventories from the western snow-report headers and Quebec's
// conditions-day-element. Exclude night skiing, grooming, and cross-country totals.
export const rcrProvider = provider('rcr', 'Resorts of the Canadian Rockies', 82, [
  rcrResort('kicking-horse', 'kickinghorseresort.com', 145, 5),
  rcrResort('fernie', 'skifernie.com', 145, 10),
  rcrResort('kimberley', 'skikimberley.com', 79, 5),
  rcrResort('mont-sainte-anne', 'mont-sainte-anne.com', 71, 9, true),
  rcrResort('stoneham', 'ski-stoneham.com', 43, 6, true),
]);

// East coast associations. Exact alpine slugs distinguish similarly named Nordic centers.
const vermont: Record<string, string> = {
  'bolton-valley': 'bolton-valley', 'jay-peak': 'jay-peak', killington: 'killington',
  'mad-river-glen': 'mad-river-glen', 'mount-snow-resort': 'mount-snow', okemo: 'okemo',
  'smugglers-notch-resort': 'smugglers-notch', 'stowe-mountain-resort': 'stowe',
  stratton: 'stratton', sugarbush: 'sugarbush',
};
const newHampshire: Record<string, string> = {
  'bretton-woods': 'bretton-woods', 'cannon-mountain': 'cannon', 'loon-mountain-resort': 'loon',
  'waterville-valley-resort': 'waterville-valley', 'wildcat-mountain': 'wildcat',
};

function eastFeed(source: 'skivermont' | 'skinh', url: string, ids: Record<string, string>): Feed {
  const vt = source === 'skivermont';
  return {
    ids: Object.values(ids),
    async read(ctx) {
      const html = await fetchText(ctx, url);
      const cards = html.split(vt ? /<div\s+class="card">/i : /<section\s+class="list-item">/i);
      const reports: Record<string, Reading> = {};
      for (const block of cards.slice(1)) {
        const card = vt ? block : block.split(/<\/section>/i, 1)[0]!;
        const slug = vt ? card.match(/href="\/?([\w-]+)"\s+class="resort_logo_link"/i)?.[1]
          : card.match(/href="(?:https:\/\/www\.skinh\.com)?\/resorts\/([\w-]+)"/i)?.[1];
        if (!slug || !Object.hasOwn(ids, slug)) continue;
        const text = visible(card);
        const date = vt ? card.match(/class="pull_date">\s*([^<]+)</i)?.[1]?.trim()
          : text.match(/Last Updated:\s*(\d{1,2}\.\d{1,2}\.\d{4} \d{1,2}:\d\d\s*[ap]m)/i)?.[1];
        const reopen = text.match(/\bReopen (\d{1,2}\/\d{1,2})\b/i);
        reports[ids[slug]!] = {
          source, runs: ratio(text, '', ' Trails'), lifts: ratio(text, '', ' Lifts'),
          operatingState: reopen ? 'closed_temp' : undefined,
          openingDateLabel: reopen?.[0], ...localTime(date, eastern),
        };
      }
      return reports;
    },
  };
}

export const skiEastProvider = provider('skivermont', 'Ski Vermont & Ski NH', 80, [
  eastFeed('skivermont', 'https://skivermont.com/conditions', vermont),
  eastFeed('skinh', 'https://www.skinh.com/conditions', newHampshire),
]);

// Independent resort reports
interface Saddleback {
  data?: {
    respTimestamp?: string;
    snow?: { lastModified?: string; snowTotalDepth?: { value?: number; unit?: string } };
    trailStatus?: { openTrails?: number; totalTrails?: number };
    liftStatus?: { openLifts?: number; totalLifts?: number };
  };
}

async function saddleback(ctx: CollectorContext): Promise<Reading> {
  const { data } = await fetchJson<Saddleback>(ctx, 'https://saddlebackapi.netlify.app/.netlify/functions/getAll');
  const depth = data?.snow?.snowTotalDepth;
  return {
    runs: pair(data?.trailStatus?.openTrails, data?.trailStatus?.totalTrails),
    lifts: pair(data?.liftStatus?.openLifts, data?.liftStatus?.totalLifts),
    baseDepthCm: depth?.unit === 'INCH' ? inches(depth.value)
      : depth?.unit === 'CENTIMETER' ? numeric(depth.value) : null,
    ...isoTime(data?.snow?.lastModified ?? data?.respTimestamp),
  };
}

function santaFe(html: string): Reading {
  // The server-rendered placeholders are empty. Decode the JSON string and its
  // component props, ignoring unrelated alerts, weather and lift-hours timestamps.
  for (const [, body] of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
    if (!body?.includes('conditionsData')) continue;
    const payload = body.trim().match(/^self\.__next_f\.push\((\[.*\])\);?$/s)?.[1];
    if (!payload) continue;
    const chunk: unknown = JSON.parse(payload);
    if (!Array.isArray(chunk) || typeof chunk[1] !== 'string') continue;
    for (const line of chunk[1].split('\n')) {
      if (!line.includes('"conditionsData"')) continue;
      const component = JSON.parse(line.slice(line.indexOf(':') + 1));
      const data = component?.[3]?.conditionsData;
      if (data) return {
        runs: pair(data.trailsOpen, data.totalTrails), lifts: pair(data.liftsOpen, data.totalLifts),
        baseDepthCm: inches(data.baseDepth), ...isoTime(data.snowReportLastUpdated),
      };
    }
  }
  throw new Error('missing snow report data');
}

interface RedItem {
  id: string;
  status: string;
  updated_at?: string;
}
interface RedLift extends RedItem {
  runs: { run: RedItem }[];
}

async function redMountain(ctx: CollectorContext): Promise<Reading> {
  const { lifts } = await fetchJson<{ lifts: RedLift[] }>(ctx, 'https://www.redresort.com/snow-report/report-data');
  // Several chairlifts can serve the same run. Only count a run ID once.
  const trails = new Map<string, RedItem>();
  let complete = true;
  for (const lift of lifts) {
    if (!Array.isArray(lift.runs)) {
      complete = false;
      continue;
    }
    for (const item of lift.runs) {
      const run = item?.run;
      if (!run?.id || (trails.has(run.id) && trails.get(run.id)?.status !== run.status)) {
        complete = false;
        continue;
      }
      trails.set(run.id, run);
    }
  }
  const runs = [...trails.values()];
  const updates = [...runs, ...lifts].map(item => isoTime(item.updated_at));
  const latest = updates.reduce((a, b) => (a.observedAt ?? 0) > (b.observedAt ?? 0) ? a : b, {});
  return {
    runs: complete ? inventory(runs.map(run => run.status)) : undefined,
    lifts: inventory(lifts.map(lift => lift.status)), ...latest,
  };
}

function taos(html: string): Reading {
  const summary = visible(html).split(/Grooming Trails|(?:Green|Blue|Black) Slopes|What.s Open/i, 1)[0]!;
  return {
    runs: ratio(summary, 'Slopes '), lifts: ratio(summary, 'Lifts '),
    baseDepthCm: inches(summary.match(/Base Depth (\d+)\s*"/i)?.[1]),
  };
}

function telluride(html: string): Reading {
  const text = visible(html);
  return {
    runs: ratio(text, '', ' trails open'), lifts: ratio(text, '', ' lifts open'),
    baseDepthCm: inches(text.match(/Snow depth (\d+)\s*"/i)?.[1]),
    ...localTime(text.match(/Last Updated: (\w+ \d+, \d{4} at \d+:\d\d\s*[ap]m)/i)?.[1], mountain),
  };
}

function grandTarghee(html: string): Reading {
  const text = visible(html);
  return {
    runs: ratio(text, 'Runs open:? '), lifts: ratio(text, 'Lifts open:? '),
    baseDepthCm: inches(text.match(/Base depth (\d+)\s*"/i)?.[1]),
    ...isoTime(html.match(/Current snapshot:[^<]*<\/span>\s*<time datetime="([^"]+)"/i)?.[1]),
  };
}

// Sun Valley reports Bald and Dollar separately. Sum their summary panels once,
// excluding the repeated lift-only panels and the individual trail lists below.
function mountainReport(html: string, now: number, expectedAreas = 1): Reading {
  const text = visible(html);
  const areas = text.split(/Full Mountain Report /i).filter(section => /^Trails Open /i.test(section));
  if (areas.length !== expectedAreas) throw new Error('incomplete mountain summaries');
  return {
    runs: sumPairs(areas.map(area => ratio(area, 'Trails Open '))),
    lifts: sumPairs(areas.map(area => ratio(area, 'Lifts Open '))),
    baseDepthCm: inches(text.match(/(\d+(?:\.\d+)?)\s*" Base\b/i)?.[1]),
    ...localTime(text.match(/Last Updated: (\w+ \d+,? \d+:\d\d [ap]m MT)/i)?.[1], mountain, now),
  };
}

function loveland(html: string): Reading {
  const text = visible(html);
  const date = text.match(/(\d+:\d\d [ap]m) REPORT (?:&#8211;|–|-) (\w+ \d+ \d{4})/i);
  return {
    runs: ratio(text, '', ' Trails'), lifts: ratio(text, '', ' Lifts'),
    baseDepthCm: inches(text.match(/(\d+(?:\.\d+)?)\s*" MID-MTN/i)?.[1]),
    ...localTime(date ? `${date[2]} ${date[1]}` : undefined, mountain),
  };
}

function monarch(html: string): Reading {
  const text = visible(html);
  return {
    runs: ratio(text, 'Trails Open: '), lifts: ratio(text, 'Lifts Open: '),
    baseDepthCm: inches(text.match(/(\d+)" \d+" Overnight 24 hours 48 hours 7 days Base Season total/i)?.[1]),
    ...localTime(text.match(/Last Updated: (\w+ \d+, \d{4} - \d+:\d\d [ap]m)/i)?.[1], mountain),
  };
}

function tamarack(html: string): Reading {
  // Other tables cover uphill access, Nordic trails and terrain parks.
  function table(pattern: RegExp) {
    const body = html.match(pattern)?.[1] ?? '';
    const statuses = [...body.matchAll(/<td\b[^>]*data-label="Status"[^>]*>([\s\S]*?)<\/td>/gi)];
    return inventory(statuses.map(match => visible(match[1]!)));
  }
  const text = visible(html);
  return {
    runs: table(/id="sr-panel-downhill"[^>]*>\s*<table\b[^>]*>([\s\S]*?)<\/table>/i),
    lifts: table(/<table\b[^>]*\bsr-table--lifts\b[^>]*\bsr-table--cols-2\b[^>]*>([\s\S]*?)<\/table>/i),
    baseDepthCm: inches(text.match(/(\d+)" Mid Base Depth/i)?.[1]),
    ...localTime(text.match(/Trails Status Last update: (\d{4}\/\d\d\/\d\d \d\d:\d\d)/i)?.[1], mountain),
  };
}

function snowbowl(html: string): Reading {
  // The summary shows percentages only. The inventory has one status class per item.
  const trails = [...html.matchAll(/<li class="m-filter-target m-filter-value-([\w-]+)\b[^"]*"/gi)];
  const lifts = [...html.matchAll(/<li class="m-lift-status-([\w-]+)"/gi)];
  return {
    runs: inventory(trails.map(m => m[1])), lifts: inventory(lifts.map(m => m[1])),
    baseDepthCm: inches(visible(html).match(/(\d+)\s*" Base Depth/i)?.[1]),
  };
}

function smugglersNotch(html: string): Reading {
  const text = visible(html);
  return {
    runs: ratio(text, '', ' open Trails Open'), lifts: ratio(text, '', ' open Lifts Open'),
    ...localTime(text.match(/Report Last Updated: (\d+\/\d+\/\d{4} \d+:\d\d\s*[ap]m)/i)?.[1], eastern),
  };
}

function sunPeaks(html: string): Reading {
  const text = visible(html);
  return { runs: ratio(text, 'Trails Open '), lifts: ratio(text, 'Lifts Open ') };
}

function panorama(html: string): Reading {
  const text = visible(html);
  const date = text.match(/Last published (\d+:\d\d [ap]m) (\d+ \w+, \d{4})/i);
  return {
    runs: ratio(text, '', ' Trails Open'), lifts: ratio(text, '', ' Lifts Open'),
    baseDepthCm: numeric(text.match(/Snow Depth (\d+) cm Village/i)?.[1]),
    ...localTime(date ? `${date[2]} ${date[1]}` : undefined, mountain),
  };
}

function marmotBasin(html: string): Reading {
  const runs: (string | undefined)[] = [];
  const lifts: (string | undefined)[] = [];
  for (const row of html.split(/<h3 class="lf-status-heading">/i).slice(1)) {
    // Orange difficulty icons mark terrain parks, separate from the run inventory.
    if (row.includes('#icon-orange')) continue;
    const group = row.includes('lf-status-level') ? runs : lifts;
    // Grooming uses a second icon with the same "open" class.
    group.push(row.match(/\bis-status--([\w-]+)/i)?.[1]);
  }
  return { runs: inventory(runs), lifts: inventory(lifts) };
}

// POWDR publishes Markdown tables. A note can wrap onto another line, and the
// trails table also lists Nordic, summer, uphill, and terrain park inventories.
function powdrTable(markdown: string, kind: 'trails' | 'lifts') {
  const rows = markdown.split(/\r?\n/);
  const start = rows.findIndex(line => /^\|\s*Name\s*\|\s*Sector\s*\|\s*Status\s*\|/i.test(line));
  if (start < 0 || !/^\|\s*:?-+/.test(rows[start + 1] ?? '')) return pair();
  const statuses: (string | undefined)[] = [];
  for (const row of rows.slice(start + 2)) {
    if (!row.startsWith('|')) continue;
    const [, name, sector, status] = row.split('|', 5).map(cell => cell.trim());
    if (!name || !sector) return pair();
    if (kind === 'trails' && (/^(?:Mountain Biking|Hiking|Uphill(?: Trails)?|Cross Country Skiing|Nordic|Woodward Mountain Park)$/i.test(sector)
      || name === 'Rocky Mountain Coaster')) continue;
    statuses.push(status);
  }
  return inventory(statuses);
}

function powdr(id: string, domain: string) {
  return single(id, async ctx => {
    const base = `https://api.${domain}.com/api/v1/dor/agent-friendly`;
    const results = await Promise.allSettled((['trails', 'lifts'] as const).map(async kind => {
      const result = powdrTable(await fetchText(ctx, `${base}/${kind}`), kind);
      if (result.total == null) throw new Error(`invalid ${kind} table`);
      return result;
    }));
    const [runs, lifts] = results;
    return {
      source: 'powdr',
      runs: runs?.status === 'fulfilled' ? runs.value : undefined,
      lifts: lifts?.status === 'fulfilled' ? lifts.value : undefined,
      issue: results.flatMap(r => r.status === 'rejected' ? [errorText(r.reason)] : []).join(', '),
    };
  });
}

export const naIndependentsProvider = provider('independent', 'Resort report', 78, [
  single('saddleback', saddleback),
  page('ski-santa-fe', 'https://www.skisantafe.com/conditions/snow-report', santaFe),
  page('taos', 'https://www.skitaos.com/weather', taos),
  page('telluride', 'https://tellurideskiresort.com/snow-report/', telluride),
  page('grand-targhee', 'https://www.grandtarghee.com/mountain/reports-hours/mountain-report', grandTarghee),
  page('sun-valley', 'https://www.sunvalley.com/the-mountain/mountain-report',
    (html, now) => mountainReport(html, now, 2)),
  page('snowbasin', 'https://www.snowbasin.com/the-mountain/mountain-report', mountainReport),
  page('loveland', 'https://skiloveland.com/snow-report/', loveland),
  page('monarch', 'https://skimonarch.com/conditions/', monarch),
  page('tamarack', 'https://tamarackidaho.com/the-mountain/snow-report', tamarack),
  page('arizona-snowbowl', 'https://www.snowbowl.ski/the-mountain/weather-conditions-webcams/', snowbowl),
  page('smugglers-notch', 'https://www.smuggs.com/conditions/winter-report/', smugglersNotch),
  page('sun-peaks', 'https://www.sunpeaksresort.com/ski-ride/weather-conditions-cams/lifts-trail-status', sunPeaks),
  page('panorama', 'https://www.panoramaresort.com/panorama-today/daily-snow-report', panorama),
  page('marmot-basin', 'https://www.skimarmot.com/mountain/trail-map-lift-status/', marmotBasin),
  single('red-mountain', redMountain),
  powdr('snowbird', 'snowbird'),
  powdr('copper-mountain', 'coppercolorado'),
  powdr('eldora', 'eldora'),
]);

export const northAmericaRegionalProviders: StatusProvider[] = [
  skiBig3Provider, coloradoSkiProvider, skiUtahProvider, rcrProvider, skiEastProvider, naIndependentsProvider,
];
