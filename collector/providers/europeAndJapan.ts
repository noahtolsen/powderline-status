import type { ResortOperatingState } from '../../src/types/sources';
import type { CollectorContext, ProviderResult, StatusProvider } from '../types';
import { isStale, normalizePair, normalizeSnowfallCm, sanitizeStatus } from '../validate';

type Json = Record<string, unknown>;
type Pair = ReturnType<typeof normalizePair>;
interface Reading {
  runs?: Pair;
  lifts?: Pair;
  baseDepthCm?: number | null;
  snow24hCm?: number | null;
  snow48hCm?: number | null;
  observedAt?: number | null;
  sourceLabel?: string;
  operatingState?: ResortOperatingState;
  openingDateLabel?: string;
}

function object(value: unknown): Json {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Json : {};
}

function rows(value: unknown): Json[] {
  return Array.isArray(value) ? value.map(object) : [];
}

function integer(value: unknown): number | null {
  const n = typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : value;
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : null;
}

function pair(open: unknown, total: unknown): Pair {
  return normalizePair(integer(open), integer(total));
}

function depth(value: unknown): number | null {
  if (typeof value === 'number') return value;
  return typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim()) ? Number(value) : null;
}

// Some feeds omit a zone. Never let the collector host's local timezone affect report age.
function instant(value: unknown, now: number): number | null {
  if (typeof value !== 'string' || !/^20\d\d-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)?$/.test(value)) {
    return null;
  }
  const day = value.slice(0, 10);
  const date = new Date(day);
  if (!Number.isFinite(+date) || date.toISOString().slice(0, 10) !== day) return null;
  const ms = Date.parse(/(Z|[+-]\d\d:\d\d)$/.test(value) ? value : value + 'Z');
  return ms <= now ? ms : null;
}

async function json(ctx: CollectorContext, url: string) {
  const { status, data } = await ctx.fetchJson(url);
  if (status !== 200) throw new Error('HTTP ' + status);
  return data;
}

type Lookup<T> = (area: T, id: string) => Reading | null | Promise<Reading | null>;

// Prepare a shared index once, then isolate parsing and individual request failures by resort.
function provider<T>(
  metadata: Omit<StatusProvider, 'collect'>,
  areas: Readonly<Record<string, T>>,
  prepare: (ctx: CollectorContext, errors: string[]) => Lookup<T> | Promise<Lookup<T>>,
): StatusProvider & { resortIds: readonly string[] } {
  const resortIds = Object.keys(areas);
  return {
    ...metadata,
    resortIds,
    async collect(ctx) {
      const started = Date.now();
      const requested = new Set(ctx.resorts.map(r => r.id));
      const ids = resortIds.filter(id => requested.has(id));
      const records: ProviderResult['records'] = {};
      const stats = { attempted: ids.length, matched: 0, failed: 0, durationMs: 0, errors: [] as string[] };
      if (!ids.length) return { records, stats };
      try {
        const read = await prepare(ctx, stats.errors);
        await Promise.all(ids.map(async id => {
          try {
            const report = await read(areas[id]!, id);
            if (!report) return;
            const record = sanitizeStatus({
              resortId: id, source: metadata.id, sourceLabel: report.sourceLabel ?? metadata.label,
              fetchedAt: ctx.now, observedAt: report.observedAt, baseDepthCm: report.baseDepthCm,
              snow24hCm: report.snow24hCm, snow48hCm: report.snow48hCm,
              runsOpen: report.runs?.open, runsTotal: report.runs?.total,
              liftsOpen: report.lifts?.open, liftsTotal: report.lifts?.total,
              operatingState: report.operatingState, openingDateLabel: report.openingDateLabel,
            }, ctx.now);
            if (record.operatingState === 'unreported') throw new Error('No valid counts');
            records[id] = record;
            stats.matched++;
          } catch (error) {
            stats.failed++;
            stats.errors.push(id + ': ' + String(error));
          }
        }));
      } catch (error) {
        stats.failed = ids.length;
        stats.errors.push(metadata.id + ': ' + String(error));
      }
      stats.durationMs = Date.now() - started;
      return { records, stats };
    },
  };
}

const tyrolAreas = {
  'alta-badia': 'SKI04EBE61F5AA0473F871AF0297887D6C2',
  'val-gardena': 'SKI2C99CEA3DF2F458FB75E45CA39222E9D',
};

export const openDataHubProvider = provider(
  { id: 'opendatahub', label: 'South Tyrol Open Data Hub', priority: 86 },
  tyrolAreas,
  ctx => async (rid, id) => {
    const result = await json(ctx, 'https://tourism.opendatahub.com/v1/Weather/SnowReport?skiareaid=' + rid);
    const report = Array.isArray(result) ? rows(result).find(r => r.RID === rid) : object(result);
    if (!report || (report.RID != null && report.RID !== rid)) throw new Error('Unexpected ski area');
    const points = rows(report.Measuringpoints);
    const valley = points.find(p => p.Shortname === 'Valley station');
    const summit = points.find(p => p.Shortname === 'Mountain station');
    // newSnowHeight persists for days after the last snowfall, even with fresh lift counts.
    const station = [summit, valley].find(point => {
      const date = instant(point?.LastSnowDate, ctx.now);
      return date != null && ctx.now - date <= 86_400_000 && normalizeSnowfallCm(depth(point?.newSnowHeight), 24) != null;
    });
    return {
      sourceLabel: id === 'val-gardena' ? 'South Tyrol Open Data Hub · Val Gardena – Alpe di Siusi' : undefined,
      runs: pair(report.openskislopes, report.totalskislopes),
      lifts: pair(report.openskilift, report.totalskilift),
      baseDepthCm: depth(valley?.SnowHeight),
      snow24hCm: depth(station?.newSnowHeight),
      // The station timestamp dates a depth reading, not the slope and lift report.
      observedAt: instant(report.LastUpdate, ctx.now),
    };
  },
);

// Catalog ID -> LiftRadar ID(s) and the scope to show when the geographies differ.
const davosMountains = {
  parsenn: 'Parsenn', jakobshorn: 'Jakobshorn', madrisa: 'Madrisa', rinerhorn: 'Rinerhorn',
};
type RadarArea = [string, string?] | [Record<string, string>, string];
const radarAreas: Record<string, RadarArea> = {
  chamonix: ['chamonix', 'Chamonix Mont-Blanc'], avoriaz: ['avoriaz'], megeve: ['megeve'],
  'les-gets': ['les-gets'], 'val-disere': ['val-d-isere'], tignes: ['tignes'],
  'val-thorens': ['val-thorens'], courchevel: ['courchevel'], meribel: ['meribel'],
  'la-plagne': ['la-plagne'], 'les-arcs': ['les-arcs'], 'la-grave': ['la-grave'],
  'serre-chevalier': ['serre-chevalier'], 'alpe-dhuez': ['alpe-d-huez'], 'les-deux-alpes': ['les-2-alpes'],

  zermatt: ['zermatt'], verbier: ['verbier'], 'saas-fee': ['saas-fee'], 'crans-montana': ['crans-montana'],
  'st-moritz': ['st-moritz-corviglia', 'St. Moritz Corviglia'], davos: [davosMountains, 'Davos Klosters'],
  laax: ['laax', 'Flims Laax Falera'], engelberg: ['engelberg-titlis'],
  andermatt: ['andermatt-sedrun-disentis', 'Andermatt Sedrun Disentis'], grindelwald: ['grindelwald-wengen'],

  'st-anton': ['ski-arlberg', 'Ski Arlberg'], 'lech-zurs': ['ski-arlberg', 'Ski Arlberg'],
  ischgl: ['ischgl-silvretta-arena', 'Silvretta Arena Ischgl/Samnaun'], kitzbuhel: ['kitzbuehel', 'KitzSki'],
  solden: ['soelden'], mayrhofen: ['mayrhofen'], hintertux: ['hintertux'], obertauern: ['obertauern'],
  saalbach: ['skicircus-saalbach', 'Skicircus Saalbach Hinterglemm Leogang Fieberbrunn'],

  'cortina-dampezzo': ['cortina-d-ampezzo'], courmayeur: ['courmayeur'],
  cervinia: ['breuil-cervinia', 'Breuil-Cervinia Valtournenche'], livigno: ['livigno'],
  'madonna-di-campiglio': ['madonna-di-campiglio'], 'val-gardena': ['val-gardena'], 'alta-badia': ['alta-badia'],

  hemsedal: ['hemsedal'], narvik: ['narvikfjellet'], hafjell: ['hafjell'], kvitfjell: ['kvitfjell'],
  trysil: ['trysil'], are: ['are'], riksgransen: ['riksgransen'],
};

function radarPair(reports: Json[], metric: 'slopes' | 'lifts') {
  let open = 0;
  let total = 0;
  for (const report of reports) {
    const counts = object(report[metric]);
    // Even integer open_km and total_km measure distances. Never use them to fill a missing pair.
    const valid = pair(counts.open, counts.total);
    if (valid.open == null || valid.total == null) return valid;
    open += valid.open;
    total += valid.total;
  }
  return pair(open, total);
}

export const liftRadarProvider = provider(
  { id: 'liftradar', label: 'LiftRadar (CC BY 4.0)', priority: 85 },
  radarAreas,
  async ctx => {
    const { resorts } = object(await json(ctx, 'https://liftradar.eu/json/index.json'));
    if (!Array.isArray(resorts)) throw new Error('Missing resort index');
    // no_report includes a synthetic lifts.open = 0. It is not a measured closure.
    const index = new Map(rows(resorts).filter(r => r.status !== 'no_report').map(r => [r.id, r]));
    return ([area, scope], id) => {
      const keys = typeof area === 'string' ? [area] : Object.keys(area);
      const reports = keys.map(key => index.get(key)).filter(report => report != null);
      if (!reports.length) return null;
      if (typeof area !== 'string') {
        const names = Object.entries(area).filter(([key]) => index.has(key)).map(([, name]) => name);
        scope += ' · ' + names.join(', ');
      }
      const times = reports.map(r => instant(r.checked_at, ctx.now));
      const open = reports.some(r => r.status === 'open');
      const closed = reports.every(r => r.status === 'closed');
      // South Tyrol's index copies the last storm amount without its date. Only
      // the direct feed above has that date. Never add snowfall across mountains.
      const fresh = reports.map(r => depth(object(r.snow).fresh_cm));
      return {
        sourceLabel: scope ? 'LiftRadar · ' + scope + ' (CC BY 4.0)' : undefined,
        operatingState: open ? 'open' : closed ? 'closed_temp' : undefined,
        runs: radarPair(reports, 'slopes'),
        lifts: radarPair(reports, 'lifts'),
        // A regional total is only as fresh as its oldest report and has no single valley station.
        baseDepthCm: reports.length === 1 ? depth(object(reports[0]!.snow).valley_cm) : null,
        snow24hCm: !Object.hasOwn(tyrolAreas, id) && fresh.every(cm => cm === fresh[0]) ? fresh[0] : null,
        observedAt: times.every(t => t != null) ? Math.min(...times) : null,
      };
    };
  },
);

function fnuggSnow(current: Json, combined: Json, now: number) {
  for (const station of [current.top, combined.top, current.bottom, combined.bottom].map(object)) {
    const snow = object(station.snow);
    if (snow.unit != null && snow.unit !== 'cm') continue;
    // A station can still be reporting last season's snow under today's lift timestamp.
    const timestamp = snow.last_updated ?? station.last_updated;
    const updated = instant(timestamp, now);
    if (timestamp != null && (updated == null || isStale(updated, now, now))) continue;
    const amount = normalizeSnowfallCm(depth(snow.today), 24);
    if (amount != null) return amount;
  }
  return null;
}

export const fnuggProvider = provider(
  { id: 'fnugg', label: 'Fnugg', priority: 82 },
  { hemsedal: 5, narvik: 7, hafjell: 12, kvitfjell: 13, trysil: 2 },
  async ctx => {
    const response = object(await json(ctx, 'https://api.fnugg.no/search?type=resort&size=200'));
    const hits = object(response.hits).hits;
    if (!Array.isArray(hits)) throw new Error('Missing resort search results');
    const index = new Map(rows(hits).map(hit => {
      const source = object(hit._source);
      return [integer(source.id ?? hit._id), source];
    }));
    return key => {
      const report = index.get(key);
      if (!report) return null;
      const slopes = object(report.slopes);
      const lifts = object(report.lifts);
      const conditions = object(report.conditions);
      const current = object(conditions.current_report);
      const combined = object(conditions.combined);
      // Some resorts publish only a summit station. Do not label its depth as the base.
      const snow = object(object(current.bottom).snow ?? object(combined.bottom).snow);
      return {
        runs: pair(slopes.open, slopes.count),
        lifts: pair(lifts.open, lifts.count),
        observedAt: instant(report.last_updated, ctx.now),
        baseDepthCm: snow.unit == null || snow.unit === 'cm' ? depth(snow.depth_slope) : null,
        snow24hCm: fnuggSnow(current, combined, ctx.now),
      };
    };
  },
);

// Only publish a denominator when all its rows carry a known status. An empty table or an
// upstream error rendered inside a 200 HTML page must not become a resort-wide closure.
function tally(values: unknown[], open: unknown[], other: unknown[]): Pair {
  if (values.some(value => !open.includes(value) && !other.includes(value))) return pair(null, null);
  return pair(values.filter(value => open.includes(value)).length, values.length);
}

// Both maps split some courses into upper, middle and lower sections. Count a course once
// when any of its sections is accessible, including a partially open course.
function courses(sections: Json[], key: (r: Json) => string, status: 'stat' | 'status', open: unknown[], closed: unknown) {
  const byCourse = new Map<string, boolean>();
  for (const section of sections) {
    const id = key(section);
    const accessible = open.includes(section[status]);
    if (!id || (!accessible && section[status] !== closed)) return pair(null, null);
    byCourse.set(id, accessible || byCourse.get(id) === true);
  }
  return pair([...byCourse.values()].filter(Boolean).length, byCourse.size);
}

async function rusutsu(ctx: CollectorContext): Promise<Reading> {
  const data = object(await json(ctx, 'https://rusutsu.com/assets/partial/ajax/trail-and-lift/get-front.php'));
  const trail = object(data.trail);
  const update = integer(object(data.other).update);
  // The other arrays are parks, parking and walking trails.
  const sections = ['west', 'east', 'isola'].flatMap(zone => rows(trail[zone]));
  return {
    runs: courses(sections, r => String(r.nm ?? r.k ?? '').replace(/\s*-\s*[上中下]部$/, ''),
      'stat', ['オープン', '一部規制あり'], 'クローズ'),
    lifts: tally(rows(data.lift).map(r => r.stat),
      ['運転中', '運行中', '減速運転'], ['運休/本日営業終了', '運休', '待機調査中', '運行待ち', '運転待ち']),
    observedAt: update ? update * 1000 : null,
  };
}

const JST = 9 * 3_600_000;

async function furano(ctx: CollectorContext): Promise<Reading> {
  const data = object(await json(ctx, 'https://furapuri.com/ski/data.json'));
  const localTime = new Date(ctx.now + JST);
  const hhmm = localTime.getUTCHours() * 100 + localTime.getUTCMinutes();
  const lifts = rows(data.lgrs).map(lift => {
    if (lift.status !== 0 || !lift.operating_hours) return lift.status;
    // The official display also switches operating lifts off outside their listed time slots.
    const hours = String(lift.operating_hours).replace(/:/g, '');
    const slots = [...hours.matchAll(/(\d{3,4})\s*-\s*(\d{3,4})/g)];
    if (!slots.length) return null;
    return slots.some(([, start, end]) => Number(start) <= hhmm && hhmm <= Number(end)) ? 0 : -1;
  });
  return {
    // Code 3 marks a closed course. 0, 1 and 2 are regular, ungroomed and night courses.
    runs: courses(rows(data.courses), r => String(r.id ?? '').replace(/-\d+$/, ''), 'status', [0, 1, 2], 3),
    lifts: tally(lifts, [0], [-1, 1, 2, 3, 4]),
    baseDepthCm: depth(rows(data.weathers).find(r => r.name_en === 'Bottom')?.snowbase),
  };
}

function plain(html: string) {
  return html.replace(/<[^>]+>|&nbsp;|&#160;/gi, ' ').replace(/\s+/g, ' ').trim();
}

function captured(text: string, pattern: RegExp) {
  const match = text.match(pattern);
  return pair(match?.[1], match?.[2]);
}

function matches(html: string, pattern: RegExp) {
  return Array.from(html.matchAll(pattern), match => match[1]!.trim());
}

function japanTime(now: number, year: string, month: string, day: string, time: string) {
  const date = [year, month.padStart(2, '0'), day.padStart(2, '0')].join('-');
  return instant(date + 'T' + time.padStart(5, '0') + ':00+09:00', now);
}

function shortDate(now: number, match: RegExpMatchArray | null) {
  if (!match) return null;
  const local = new Date(now + JST);
  const year = local.getUTCFullYear() - (local.getUTCMonth() === 0 && match[1] === '12' ? 1 : 0);
  return japanTime(now, String(year), match[1]!, match[2]!, match[3]!);
}

type JapanReader = (ctx: CollectorContext) => Promise<Reading>;

function page(url: string, parse: (html: string, text: string, now: number) => Reading): JapanReader {
  return async ctx => {
    const { status, text } = await ctx.fetchText(url);
    if (status !== 200) throw new Error('HTTP ' + status);
    const html = text.replace(/<!--[\s\S]*?-->|<script\b[\s\S]*?<\/script>|<style\b[\s\S]*?<\/style>/gi, '');
    return parse(html, plain(html), ctx.now);
  };
}

const kiroro = page('https://www.kiroro.co.jp/snowworld/', (_, text, now) => {
  const updated = text.match(/Lift and Trail Status (\d{4})\/(\d{1,2})\/(\d{1,2}) (\d{1,2}:\d\d)/i);
  return {
    runs: captured(text, /(?:^|\s)(\d+)\s*\/\s*(\d+)\s*Trail Open\b/i),
    lifts: captured(text, /(?:^|\s)(\d+)\s*\/\s*(\d+)\s*Lift Open\b/i),
    baseDepthCm: depth(text.match(/(\d+)\s*Peak\s+(\d+)\s*Base\b/i)?.[2]),
    observedAt: updated && japanTime(now, updated[1]!, updated[2]!, updated[3]!, updated[4]!),
  };
});

const kamui = page('https://www.kamui-skilinks.com/en/', (_, text) => {
  const updated = text.match(/Updated ([A-Za-z]+ \d{1,2}, 20\d\d \d{1,2}:\d\d)/);
  return {
    runs: captured(text, /\bCourses\s+(\d+)\s*\/\s*(\d+)\s+open\b/i),
    lifts: captured(text, /\bLifts\s+(\d+)\s*\/\s*(\d+)\s+running\b/i),
    baseDepthCm: depth(text.match(/Snow Depth\s+(\d+)\s*cm/i)?.[1]),
    observedAt: updated && Date.parse(updated[1] + ' GMT+0900'),
  };
});

const nozawa = page('https://en.nozawaski.com/the-mountain/moutain-info/slopes-lifts/', html => {
  const statuses = (tables: RegExp) => matches(html, tables)
    .flatMap(table => matches(table, /<td\b[^>]*class=["']lift_([^"']*)["']/gi));
  // Both tables use lift_N cells. Their legends differ (course 3 = partially open).
  return {
    runs: tally(statuses(/<table\b[^>]*class=["']table_course["'][^>]*>([\s\S]*?)<\/table>/gi), ['1', '3'], ['2']),
    lifts: tally(statuses(/<table\b[^>]*class=["']tb_lift["'][^>]*>([\s\S]*?)<\/table>/gi), ['1'], ['2', '3', '4']),
  };
});

const zao = page('https://zaomountainresort.com/course-gelande-infomation/', html => ({
  runs: tally(matches(html, /<td\b[^>]*class=["']kahi["'][^>]*>([^<]*)<\/td>/gi), ['営業中'], ['閉鎖中']),
}));

const appi = page('https://www.appi.co.jp/snow-mountain-resort/info/', (html, text, now) => {
  const table = html.match(/<table class=["']grooming-report-table["'][^>]*>([\s\S]*?)<\/table>/i)?.[1] ?? '';
  const statuses = matches(table, /<td\b[^>]*class=["']c5["'][^>]*>([^<]*)<\/td>/gi);
  const list = html.match(/<ul class=["']lift-list["'][^>]*>([\s\S]*?)<\/ul>/i)?.[1] ?? '';
  const lifts = matches(list, /<li\b[^>]*>([\s\S]*?)<\/li>/gi).map(item =>
    item.match(/<span class=["'](\w+)["']/)?.[1] ?? (plain(item).endsWith('-') ? 'closed' : null));
  return {
    runs: tally(statuses.filter(s => s !== 'コースオープン'), ['〇', '○', '◯'], ['×']),
    lifts: tally(lifts, ['operating'], ['standby', 'closed', 'end']),
    baseDepthCm: depth(text.match(/積雪\s*(\d+)\s*cm/)?.[1]),
    observedAt: shortDate(now, text.match(/(\d\d?)月(\d\d?)日\s*(\d\d?:\d\d)\s*更新/)),
  };
});

const hakuba = page('https://www.hakubavalley.com/en/weather_en/', html => ({
  lifts: tally(matches(html, /<tr\b[^>]*class=["']status_(\w+)["']/gi), ['open'], ['closed', 'hold', 'standby']),
}));

const shiga = page('https://www.shigakogen-ski.or.jp/lift/index-en.php', html => ({
  lifts: tally(matches(html, /<p class=["']live-list-[cde]["']>\s*<span>[^<]*<\/span>([^<]*)<\/p>/gi),
    ['Open'], ['Closed', 'Standby']),
}));

const asahidake = page('https://asahidake.hokkaido.jp/en/', html => {
  // The single ropeway's status can include a weather disclaimer on line two.
  const notices = matches(html, /<p class=["']statusTxt["']>([\s\S]*?)<\/p>/gi);
  if (notices.length !== 1) return {};
  const state = notices[0]!.replace(/\s*<br\s*\/?>\s*※Service is subject to change due to the weather\.$/i, '');
  return {
    lifts: tally([state], ['Currently in service'],
      ['Service suspended', 'Currently suspended', 'Closed', 'Out of service']),
  };
});

const madarao = page('https://www.madarao.jp/ski', (_, text, now) => ({
  lifts: captured(text, /リフト運行\s+(\d+)\s*\/\s*(\d+)(?=\s|$)/),
  baseDepthCm: depth(text.match(/積雪\s+(\d+)\s*cm/)?.[1]),
  snow24hCm: depth(text.match(/降雪\s*24(?:H|時間)\s*(\d+(?:\.\d+)?)\s*cm/i)?.[1]),
  snow48hCm: depth(text.match(/降雪\s*48(?:H|時間)\s*(\d+(?:\.\d+)?)\s*cm/i)?.[1]),
  observedAt: shortDate(now, text.match(/(\d\d?)\/(\d\d?)\s+(\d\d?:\d\d)\s*観測/)),
}));

const myokoCounters = page('https://www.princehotels.co.jp/ski/myoko/winter/', (_, text, now) => {
  const start = text.match(/営業開始予定\s*(20\d\d)年(\d\d?)月(\d\d?)日/);
  const openingDate = start && [start[1], start[2]!.padStart(2, '0'), start[3]!.padStart(2, '0')].join('-');
  if (openingDate && Date.parse(openingDate + 'T00:00:00+09:00') > now) {
    return { operatingState: 'scheduled', openingDateLabel: openingDate };
  }
  return {
    runs: captured(text, /コース\s+(\d+)\s*\/\s*(\d+)(?=\s|$)/),
    lifts: captured(text, /リフト\s+(\d+)\s*\/\s*(\d+)(?=\s|$)/),
    baseDepthCm: depth(text.match(/山麓\s*(\d+)\s*cm/)?.[1]),
  };
});

// The operator's trail table at www.princehotels.com/en/ski/myoko_kogen/
// lists 16 numbered runs plus an unnumbered terrain park. The local tourism
// office publishes the same course IDs in its dated Suginohara bulletin.
const suginoharaRuns = new Set([
  'A1', 'A2', 'A3', 'A4', 'A5', 'B1', 'B2', 'C1', 'D1', 'D2', 'D3', 'D4', 'D5', 'E1', 'E2', 'E3',
]);

const myokoBulletin = page('https://snow.myokotourism.jp/', (html, _, now) => {
  const cards = html.split(/<h3\b[^>]*\bresort-title\b[^>]*>/i)
    .filter(card => /^妙高杉ノ原スキー場<\/h3>/i.test(card));
  if (cards.length !== 1) return {};
  const card = cards[0]!;
  const update = plain(card).match(/更新:\s*(\d+)月(\d+)日\s*(\d{1,2}):(\d\d)\s*([AP]M)/i);
  const news = card.match(/<p\b[^>]*\bnews\b[^>]*>([\s\S]*?)<\/p>/i)?.[1];
  const date = news?.match(/^\s*(20\d\d)年(\d+)月(\d+)日/);
  if (!date || !update || Number(date[2]) !== Number(update[1]) || Number(date[3]) !== Number(update[2])) return {};
  const clockHour = Number(update[3]);
  if (clockHour < 1 || clockHour > 12) return {};
  const hour = clockHour % 12 + (update[5]!.toUpperCase() === 'PM' ? 12 : 0);
  const observedAt = japanTime(now, date[1]!, date[2]!, date[3]!, hour + ':' + update[4]);
  // Require a complete numbered operating list ending at the notes or
  // next heading. Do not count closure notes, lift hours or summit depth.
  const list = news?.match(/【営業コース】([\s\S]+?)(?=※|【)/)?.[1];
  if (!observedAt || !list) return {};
  const lines = list.split(/<br\s*\/?>/i).map(plain).filter(Boolean);
  const codes = new Set<string>();
  for (const [i, line] of lines.entries()) {
    const entry = line.normalize('NFKC').match(/^\((\d+)\)\s*([A-E]\d)\s+.+$/);
    const code = entry?.[2];
    if (!code || Number(entry?.[1]) !== i + 1 || !suginoharaRuns.has(code) ||
        codes.has(code) || /閉鎖|クローズ|予定/.test(line)) return {};
    codes.add(code);
  }
  return codes.size ? {
    sourceLabel: 'Myoko Tourism', observedAt, runs: pair(codes.size, suginoharaRuns.size),
  } : {};
});

async function myoko(ctx: CollectorContext): Promise<Reading> {
  const current = await myokoCounters(ctx);
  if (current.operatingState || current.runs?.total || current.lifts?.total) return current;
  return myokoBulletin(ctx);
}

// The public pre-rendered page can be several days old. Require the lift panel's own timestamp.
const arai = page('https://www.lottehotel.com/prerendered/arai-resort/en/snow-season/index.html', (html, text, now) => {
  const date = text.match(/Last update\s*:\s*([A-Za-z]+ \d{1,2}, 20\d\d) (am|pm) (\d\d?:\d\d)/i);
  const observedAt = date && Date.parse(date[1] + ' ' + date[3] + ' ' + date[2] + ' GMT+0900');
  if (!observedAt || observedAt > now) throw new Error('Invalid Arai report date');
  const lifts = matches(html, /<span class=["']data-status["']>\s*<i\b[^>]*aria-label=["']([^"']+)["']/gi);
  return { lifts: tally(lifts, ['Running'], ['Preparing', 'Service suspended', 'Season ends']), observedAt };
});

const japanReports: Record<string, JapanReader> = {
  rusutsu, furano, kiroro, asahidake, 'kamui-ski-links': kamui,
  'hakuba-valley': hakuba, 'nozawa-onsen': nozawa, 'shiga-kogen': shiga, madarao,
  'myoko-kogen': myoko, arai, 'zao-onsen': zao, 'appi-kogen': appi,
};

export const japanResortsProvider = provider(
  { id: 'japan', label: 'Japan resort report', priority: 80 },
  japanReports,
  ctx => read => read(ctx),
);

const yukiyama = 'https://web-api.yukiyama.biz/web-api/';
const nisekoAreas = [393, 394, 390, 379]; // Annupuri, Niseko Village, Grand Hirafu, Hanazono

export const yukiyamaProvider = provider(
  { id: 'yukiyama', label: 'Yukiyama · Niseko United', priority: 45 },
  { 'niseko-united': nisekoAreas },
  (ctx, errors) => async areas => {
    const results = await Promise.allSettled(areas.map(id =>
      json(ctx, yukiyama + 'latest-facility/backward?facilityType=lift&lang=en&skiareaId=' + id)));
    const lifts = new Map<string, { status: unknown; updated: number | null }>();
    for (const result of results) {
      // Without all four areas a resort-wide denominator would be misleading.
      if (result.status === 'rejected') throw result.reason;
      const list = rows(object(result.value).results);
      if (!list.length) throw new Error('Missing Niseko lift list');
      for (const lift of list) {
        const id = typeof lift.id === 'string' ? lift.id.trim() : integer(lift.id)?.toString();
        if (!id) throw new Error('Missing lift ID');
        const updated = instant(lift.updateDate, ctx.now);
        const previous = lifts.get(id);
        if (!previous || (updated ?? 0) > (previous.updated ?? 0)) {
          lifts.set(id, { status: lift.status, updated });
        }
      }
    }

    let baseDepthCm: number | null = null;
    try {
      const weather = object(await json(ctx, yukiyama + 'latest-weather/backward?lang=en&skiareaId=393'));
      // snow_accumulation_difference is a depth change with no snowfall window.
      baseDepthCm = depth(rows(weather.results).find(r => r.name === 'BASE')?.snow_accumulation);
    } catch (error) {
      errors.push('niseko-united weather: ' + String(error));
    }

    const unique = [...lifts.values()];
    return {
      lifts: tally(unique.map(lift => lift.status), ['OPERATING', 'OPERATION_SLOWED'],
        ['SUSPENDED', 'TODAY_CLOSED', 'OPERATION_TEMPORARILY_SUSPENDED', 'STANDBY']),
      baseDepthCm,
      observedAt: Math.max(...unique.map(lift => lift.updated ?? 0)) || null,
    };
  },
);

export const europeAndJapanProviders: StatusProvider[] = [
  openDataHubProvider, liftRadarProvider, fnuggProvider, japanResortsProvider, yukiyamaProvider,
];
