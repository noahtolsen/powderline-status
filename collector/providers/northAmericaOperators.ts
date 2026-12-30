import { dualSnow, snowAmount } from '../../src/data/status/snowfall';
import type { ResortOperatingState } from '../../src/types/sources';
import type { CollectorContext, ProviderId, ProviderResult, StatusProvider } from '../types';
import { isStale, normalizePair, normalizeSnowfallCm, sanitizeStatus } from '../validate';

type Fields = Record<string, unknown>;
type Pair = ReturnType<typeof normalizePair>;
type Observation = {
  runs: Pair;
  lifts: Pair;
  observedAt: number | null;
  baseDepthCm: number | null;
  snow24hCm?: number | null;
  snow48hCm?: number | null;
  operatingState?: ResortOperatingState;
  lastUpdatedLabel?: string | null;
};

function fields(value: unknown): Fields {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Fields : {};
}

function rows(value: unknown): Fields[] {
  return Array.isArray(value) ? value.map(fields) : [];
}

function depth(value: unknown, factor = 1): number | null {
  if (typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim())) value = Number(value);
  if (typeof value !== 'number') return null;
  const cm = value * factor;
  return cm >= 0 && cm <= 1000 ? cm : null;
}

function timestamp(value: unknown): number | null {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return value;
  if (typeof value !== 'string') return null;
  const label = value.trim();
  const dotNet = /^\/Date\((\d+)(?:[+-]\d{4})?\)\/$/.exec(label);
  if (dotNet) return Number(dotNet[1]);
  // Sources use both -0700 and -07:00. Never interpret a resort clock in the host zone.
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/.test(label)) return null;
  const time = Date.parse(label);
  return Number.isFinite(time) ? time : null;
}

function operatingState(value: unknown): ResortOperatingState | undefined {
  if (typeof value !== 'string') return;
  switch (value.trim().toLowerCase().replace(/[_-]/g, ' ')) {
    case 'open': return 'open';
    case 'scheduled': return 'scheduled';
    case 'closed season':
    case 'closed for season':
    case 'closed for the season': return 'closed_season';
    case 'closed':
    case 'closed temp':
    case 'temporarily closed': return 'closed_temp';
  }
}

function checkHttp(status: number) {
  if (!(status >= 200 && status < 300)) throw new Error(`HTTP ${status}`);
}

async function json(ctx: CollectorContext, url: string): Promise<Fields> {
  const { status, data } = await ctx.fetchJson(url);
  checkHttp(status);
  return fields(data);
}

// Stats count requested catalog resorts, including when several share one HTTP response.
async function collect<T>(
  ctx: CollectorContext, source: ProviderId, targets: ReadonlyMap<string, T>,
  read: (target: T) => Promise<Observation>,
): Promise<ProviderResult> {
  const start = Date.now();
  const requested = new Set(ctx.resorts.map(r => r.id));
  const selected = [...targets].filter(([id]) => requested.has(id));
  const records: ProviderResult['records'] = {};
  const stats: ProviderResult['stats'] = {
    attempted: selected.length, matched: 0, failed: 0, durationMs: 0, errors: [],
  };
  await Promise.all(selected.map(async ([resortId, target]) => {
    try {
      const { runs, lifts, ...report } = await read(target);
      const status = sanitizeStatus({
        ...report, resortId, source, fetchedAt: ctx.now,
        runsOpen: runs.open, runsTotal: runs.total, liftsOpen: lifts.open, liftsTotal: lifts.total,
      }, ctx.now);
      if (status.tier === 'unreported' || (source === 'mtnpowder' && status.tier === 'season')) {
        throw new Error('Missing valid winter inventory');
      }
      records[resortId] = status;
      stats.matched++;
    } catch (error) {
      stats.failed++;
      const message = error instanceof Error ? error.message : String(error);
      stats.errors.push(`${resortId}: ${message.slice(0, 120).replace(/\s+/g, ' ')}`);
    }
  }));
  stats.durationMs = Date.now() - start;
  return { records, stats };
}

const aspenMountains = new Map([
  ['aspen-snowmass', 'Snowmass'],
  ['aspen-mountain', 'AspenMountain'],
  ['aspen-highlands', 'AspenHighlands'],
  ['buttermilk', 'Buttermilk'],
]);

const denverHour = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Denver', hour: '2-digit', hourCycle: 'h23',
});

function aspenTime(label: string | null) {
  const match = label?.match(/^(\d{1,2}):([0-5]\d) (AM|PM) ([A-Z][a-z]{2}) (\d{1,2}), (\d{4})$/);
  if (!match) return timestamp(label);
  const [, hour, minute, period, month, day, year] = match;
  const index = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ').indexOf(month!);
  if (index < 0 || Number(hour) < 1 || Number(hour) > 12) return null;
  const h = Number(hour) % 12 + (period === 'PM' ? 12 : 0);
  const local = Date.UTC(Number(year), index, Number(day), h, Number(minute));
  if (new Date(local).getUTCDate() !== Number(day)) return null;
  // Check both UTC offsets. A skipped or repeated hour at a DST change has no unique instant.
  const times = [6, 7].map(offset => local + offset * 3_600_000)
    .filter(time => Number(denverHour.format(time)) === h);
  return times.length === 1 ? times[0]! : null;
}

export const aspenProvider: StatusProvider = {
  id: 'aspen', label: 'Aspen Snowmass', priority: 100,
  collect: ctx => collect(ctx, 'aspen', aspenMountains, async mountain => {
    const data = await json(ctx, `https://www.aspensnowmass.com/AspenSnowmass/SnowReport/Feed?mountain=${mountain}`);
    const trails = fields(data.trails);
    const lifts = fields(data.lifts);
    const base = fields(data.snowBase);
    const label = typeof data.lastUpdated === 'string' ? data.lastUpdated.trim() : null;
    return {
      runs: normalizePair(trails.openCount, trails.totalCount),
      lifts: normalizePair(lifts.openCount, lifts.totalCount),
      observedAt: aspenTime(label),
      lastUpdatedLabel: label,
      baseDepthCm: depth(base.centimeters) ?? depth(base.inches, 2.54),
      snow24hCm: dualSnow(data.snow24Hours, 'in'),
      snow48hCm: dualSnow(data.snow48Hours, 'in'),
      operatingState: operatingState(data.operatingState ?? data.status),
    };
  }),
};

// The bulk feed has names, no resort IDs. Exact matches exclude summer and combined reports.
const mtnPowderNames = new Map([
  ['steamboat', 'Steamboat'],
  ['winter-park', 'Winter Park'],
  ['deer-valley', 'Deer Valley'],
  ['mammoth-mountain', 'Mammoth Mountain'],
  ['palisades-tahoe', 'Palisades Tahoe'],
  ['stratton', 'Stratton'],
  ['sugarbush', 'Sugarbush'],
  ['mont-tremblant', 'Tremblant'],
  ['bear-mountain', 'Bear Mountain'],
  ['snow-summit', 'Snow Summit'],
  ['june-mountain', 'June Mountain'],
  ['crystal-mountain', 'Crystal Mountain'],
  ['solitude', 'Solitude'],
  ['snowshoe', 'Snowshoe'],
  ['schweitzer', 'Schweitzer'],
  ['arapahoe-basin', 'Arapahoe Basin'],
]);

function rangeBase(value: unknown) {
  const range = typeof value === 'string' && /^\s*(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)\s*$/.exec(value);
  if (!range) return depth(value);
  const low = depth(range[1]);
  const high = depth(range[2]);
  return low != null && high != null && low <= high ? low : null;
}

// A 48-hour total only accompanies the 24-hour reading from the same station.
function stationSnow(stations: Fields[], read: (station: Fields, hours: 24 | 48) => number | null) {
  const readings = stations.map(station => ({
    snow24hCm: normalizeSnowfallCm(read(station, 24), 24),
    snow48hCm: normalizeSnowfallCm(read(station, 48), 48),
  }));
  const selected = readings.find(r => r.snow24hCm != null) ?? readings.find(r => r.snow48hCm != null);
  // ReportPal sometimes publishes zero for the longer window despite new snow today.
  if (selected?.snow24hCm != null && selected.snow48hCm != null && selected.snow48hCm < selected.snow24hCm) {
    selected.snow48hCm = null;
  }
  return selected;
}

function mtnPowderSnow(report: Fields, metric: boolean) {
  const stations = [report.SummitArea, report.MidMountainArea, report.BaseArea].map(fields);
  return stationSnow(stations, (station, hours) => {
    const key = `Last${hours}Hours`;
    const primary = station[key + (metric ? 'Cm' : 'In')];
    // A dash in the native field sometimes comes with a synthetic zero in the converted field.
    if (primary != null) return snowAmount(primary, metric ? 'cm' : 'in');
    return snowAmount(station[key + (metric ? 'In' : 'Cm')], metric ? 'in' : 'cm');
  });
}

export const mtnPowderProvider: StatusProvider = {
  id: 'mtnpowder', label: 'MtnPowder', priority: 95,
  collect(ctx) {
    let feed: Promise<Fields[]> | undefined;
    return collect(ctx, 'mtnpowder', mtnPowderNames, async name => {
      feed ??= json(ctx, 'https://mtnpowder.com/feed/').then(data => rows(data.Resorts));
      const resort = (await feed).find(row => row.Name === name);
      if (!resort) throw new Error('Missing resort in feed');
      const report = fields(resort.SnowReport);
      return {
        runs: normalizePair(report.TotalOpenTrails, report.TotalTrails),
        lifts: normalizePair(report.TotalOpenLifts, report.TotalLifts),
        observedAt: timestamp(report.LastUpdate),
        baseDepthCm: depth(fields(report.BaseArea).BaseCm) ?? rangeBase(report.SnowBaseRangeCM),
        ...mtnPowderSnow(report, name === 'Tremblant'),
        operatingState: operatingState(resort.OperatingStatus),
      };
    });
  },
};

const reportPalResorts = new Map<string, [string, string]>([
  ['big-sky', ['bigskyresort.com', 'bs']],
  ['brighton', ['brightonresort.com', 'br']],
  ['loon', ['loonmtn.com', 'lm']],
  ['sunday-river', ['sundayriver.com', 'sr']],
  ['sugarloaf', ['sugarloaf.com', 'sl']],
  ['cypress-mountain', ['cypressmountain.com', 'cy']],
  ['boyne-mountain', ['boynemountain.com', 'bm']],
  ['snoqualmie', ['summitatsnoqualmie.com', 'ss']],
]);

function reportPalDepth(locations: Fields[]) {
  const base = locations.find(row => typeof row.name === 'string' && /\bbase\b/i.test(row.name));
  // Do not replace a reported zero at the base with deeper summit snow.
  const location = base ?? locations[0] ?? {};
  return depth(fields(location.base).centimeters) ?? depth(fields(location.baseMin).centimeters);
}

export const reportPalProvider: StatusProvider = {
  id: 'reportpal', label: 'ReportPal', priority: 92,
  collect: ctx => collect(ctx, 'reportpal', reportPalResorts, async ([domain, code]) => {
    const data = await json(ctx, `https://www.${domain}/api/reportpal?resortName=${code}&useReportPal=true`);
    const conditions = fields(data.currentConditions);
    const wide = fields(conditions.resortwide);
    const runs = normalizePair(wide.numTrailsOpen, wide.numTrailsTotal);
    const locations = rows(fields(conditions.resortLocations).location);
    const alpine = locations.filter(row => !/nordic|cross.country/i.test(String(row.name)));
    const unit = data.units === 'Metric' || code === 'cy' ? 'cm' : 'in';
    return {
      runs,
      lifts: normalizePair(wide.numLiftsOpen, wide.numLiftsTotal),
      observedAt: timestamp(runs.total ? data.trailsUpdated : data.liftsUpdated) ?? timestamp(data.updated),
      operatingState: operatingState(fields(data.operations).resortStatus),
      baseDepthCm: reportPalDepth(locations),
      ...stationSnow([wide, ...alpine], (station, hours) => dualSnow(station[`snow${hours}Hours`], unit)),
    };
  }),
};

function terrainPage(domain: string, first: 'terrain' | 'lifts' = 'terrain') {
  const page = first === 'terrain' ? 'terrain-and-lift-status' : 'lift-and-terrain-status';
  return `https://www.${domain}/the-mountain/mountain-conditions/${page}.aspx`;
}

const vailPages = new Map([
  ['vail', terrainPage('vail.com')],
  ['breckenridge', terrainPage('breckenridge.com')],
  ['park-city', terrainPage('parkcitymountain.com')],
  ['whistler-blackcomb', terrainPage('whistlerblackcomb.com')],
  ['stowe', terrainPage('stowe.com')],
  ['heavenly', terrainPage('skiheavenly.com')],
  ['keystone', terrainPage('keystoneresort.com')],
  ['beaver-creek', terrainPage('beavercreek.com')],
  ['crested-butte', terrainPage('skicb.com', 'lifts')],
  ['northstar', terrainPage('northstarcalifornia.com')],
  ['kirkwood', terrainPage('kirkwood.com')],
  ['stevens-pass', terrainPage('stevenspass.com', 'lifts')],
  ['okemo', terrainPage('okemo.com', 'lifts')],
  ['mount-snow', terrainPage('mountsnow.com', 'lifts')],
  ['wildcat', terrainPage('skiwildcat.com', 'lifts')],
  ['hunter-mountain', terrainPage('huntermtn.com', 'lifts')],
]);

// Scan a bounded JSON object, ignoring braces and escaped quotes inside strings.
function objectEnd(html: string, start: number) {
  const limit = Math.min(html.length, start + 1_000_000);
  let depth = 0;
  let quoted = false;
  for (let i = start; i < limit; i++) {
    const char = html[i];
    if (quoted && char === '\\') i++;
    else if (char === '"') quoted = !quoted;
    else if (!quoted && char === '{') depth++;
    else if (!quoted && char === '}' && --depth === 0) return i + 1;
  }
  return -1;
}

function vailData(html: string) {
  const assignment = /\bFR\.(TerrainStatusFeed|snowReportData)\s*=\s*(?=\{)/g;
  let terrain: Fields = {};
  let snow: Fields = {};
  // Pages can assign the feed twice. The second version uses string lift statuses.
  for (let i = 0; i < 8; i++) {
    const match = assignment.exec(html);
    if (!match) break;
    const start = assignment.lastIndex;
    const end = objectEnd(html, start);
    if (end < 0) continue;
    assignment.lastIndex = end;
    try {
      const data = fields(JSON.parse(html.slice(start, end)));
      if (match[1] === 'snowReportData') snow = data;
      else if (data.IsSuccessful !== false) terrain = data;
    } catch {
      // A malformed assignment need not invalidate another feed or the HTML counters.
    }
  }
  return { terrain, snow };
}

async function vailSnow(ctx: CollectorContext, url: string, html: string, embedded: Fields) {
  if (embedded.TwentyFourHourSnowfall != null || embedded.FortyEightHourSnowfall != null) return embedded;
  // Some terrain pages link their FR.snowReportData separately. Only follow a known
  // report path on this resort's own origin. A missing report must leave terrain intact.
  const path = html.match(/\bhref=["'](\/the-mountain\/mountain-conditions\/(?:snow-and-weather|weather|snow)-report\.aspx)["']/i)?.[1];
  if (path) {
    try {
      const { status, text } = await ctx.fetchText(new URL(path, url).href);
      if (status === 200 && text.length <= 4_000_000) return vailData(text).snow;
    } catch {
      // The weather service can be down independently of the lift feed.
    }
  }
  return embedded;
}

function vailSnowTime(value: unknown) {
  const date = typeof value === 'string' && value.match(
    /^Updated ([A-Za-z]+ \d{1,2}, \d{4}) at (\d{1,2}:\d\d [AP]M [PEMC][SD]T)$/i,
  );
  return date ? Date.parse(date[1] + ' ' + date[2]) : null;
}

function summaryCounts(html: string) {
  const summary: { runs?: Pair; lifts?: Pair } = {};
  // Limit each search to its own summary tab. Weather templates and unrelated copy
  // elsewhere on the page can also mention "trails open".
  const tabs = /<div\b[^<>]{0,300}\bdata-terrain-status-id=["'](runs|lifts)["'][^<>]{0,300}>/gi;
  for (let i = 0; i < 8; i++) {
    const tab = tabs.exec(html);
    if (!tab) break;
    const key = tab[1]!.toLowerCase() === 'lifts' ? 'lifts' : 'runs';
    const block = html.slice(tabs.lastIndex, tabs.lastIndex + 1600)
      .split(/data-terrain-status-id|<script\b|<a\b/i, 1)[0]!;
    const text = block.replace(/<[^<>]*>|&nbsp;/gi, ' ');
    const counts = /^\s*(\d{1,5})\s*\/\s*(\d{1,5})\b/.exec(text);
    const circle = /<[^<>]{0,300}\bterrain_summary__circle\b[^<>]{0,300}>/i.exec(block)?.[0] ?? '';
    const pair = normalizePair(
      Number(counts?.[1] ?? /\bdata-open=["'](\d+)["']/i.exec(circle)?.[1]),
      Number(counts?.[2] ?? /\bdata-total=["'](\d+)["']/i.exec(circle)?.[1]),
    );
    if (pair.total != null) summary[key] = pair;
  }
  return summary;
}

function distinctCounts(items: Fields[], kind: 'trail' | 'lift') {
  const ids = new Set<string>();
  const open = new Set<string>();
  let reported = false;
  for (const { Id, IsOpen, Status } of items) {
    if (typeof Id !== 'string' && !Number.isSafeInteger(Id)) continue;
    const id = String(Id).trim();
    if (!id) continue;
    ids.add(id);
    if (kind === 'trail' ? typeof IsOpen !== 'boolean' : typeof Status !== 'string' || !Status.trim()) continue;
    reported = true;
    if (kind === 'trail' ? IsOpen === true : Status === 'Open') open.add(id);
  }
  // A list of identifiers alone (or only numeric status codes) is not a measured zero.
  return normalizePair(reported ? open.size : null, ids.size);
}

export const vailProvider: StatusProvider = {
  id: 'vail', label: 'Vail Resorts', priority: 90,
  collect: ctx => collect(ctx, 'vail', vailPages, async url => {
    const { status, text } = await ctx.fetchText(url);
    checkHttp(status);
    if (text.length > 4_000_000) throw new Error('Terrain page too large');
    const { terrain, snow: embedded } = vailData(text);
    const snow = await vailSnow(ctx, url, text, embedded);
    const snowTime = vailSnowTime(snow.LastUpdatedText);
    const current = snowTime == null || (snowTime <= ctx.now && !isStale(snowTime, ctx.now, ctx.now));
    const unit = url.includes('whistlerblackcomb.com') ? 'cm' : 'in';
    const snow24hCm = current ? dualSnow(snow.TwentyFourHourSnowfall, unit) : null;
    const snow48hCm = current ? dualSnow(snow.FortyEightHourSnowfall, unit) : null;
    const hasSnow = snow24hCm != null || snow48hCm != null;
    const terrainTime = timestamp(terrain.Date);
    const summary = summaryCounts(text);
    const areas = rows(terrain.GroomingAreas);
    return {
      runs: summary.runs ?? distinctCounts(areas.flatMap(area => rows(area.Trails)), 'trail'),
      lifts: summary.lifts ?? distinctCounts(rows(terrain.Lifts), 'lift'),
      // A later lift update must not make an earlier snow report appear newer.
      observedAt: hasSnow && snowTime != null ? Math.min(terrainTime ?? snowTime, snowTime) : terrainTime,
      baseDepthCm: depth(fields(embedded.BaseDepth).Centimeters) ?? (current ? depth(fields(snow.BaseDepth).Centimeters) : null),
      snow24hCm, snow48hCm,
      lastUpdatedLabel: hasSnow && typeof snow.LastUpdatedText === 'string' ? snow.LastUpdatedText : null,
    };
  }),
};

export const northAmericaOperatorProviders: StatusProvider[] = [
  aspenProvider, mtnPowderProvider, reportPalProvider, vailProvider,
];
