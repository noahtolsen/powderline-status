import { HttpError } from '../http';
import type { CollectorContext } from '../types';
import {
  type Feed, type Reading, eastern, errorText, fetchJson, fetchText, inches, inventory, localTime,
  mountain, numeric, page, pair, ratio, single, snowTotals, staticMarkup, sumPairs, visible,
} from './regionalFeeds';

const pacific = 'America/Los_Angeles';
const alaska = 'America/Anchorage';
const bc = 'America/Vancouver';

function openAfter(text: string): Reading {
  return { runs: ratio(text, '', ' trails open'), lifts: ratio(text, '', ' lifts open') };
}

function openBefore(text: string): Reading {
  return { runs: ratio(text, 'Trails Open '), lifts: ratio(text, 'Lifts Open ') };
}

// SKI NY's individual resort cards supply both today's counts and inventory.
// Ignore night operations, phone numbers, the narrative and other mountains.
function skiNY(name: string, html: string): Reading {
  const text = visible(html);
  const section = text.split(name + ' Information')[1];
  const conditions = section?.match(/Current Conditions (.*?)Other Conditions (.+?) Tubing /);
  const stats = section?.split('Contact Information ')[1];
  if (!conditions || !stats) throw new Error('Missing SKI NY report');
  const today = conditions[2]!;
  return {
    sourceLabel: 'SKI NY',
    ...snowTotals(conditions[1]!, 'in',
      /\bNew Snow Last 24 Hours (\d+(?:\.\d+)?)\s*"/i, /\bNew Snow Last 48 Hours (\d+(?:\.\d+)?)\s*"/i),
    runs: pair(today.match(/\bTrails Open (\d+)\b/)?.[1], stats.match(/\bTotal Trails: (\d+)\b/)?.[1]),
    lifts: pair(today.match(/\bLifts Open: Day (\d+)\b/)?.[1], stats.match(/\bTotal Lifts: (\d+)\b/)?.[1]),
    baseDepthCm: inches(today.match(/\bBase Depth (\d+)\s*"/)?.[1]),
  };
}

function holidayValley(html: string): Reading {
  // Every difficulty has its own summary. The later terrain park and uphill
  // counters are not downhill trails. Drop incomplete or repeated categories.
  const text = visible(html);
  const groups = ['Easiest', 'More Difficult', 'Most Difficult', 'Expert', 'Gladed'];
  const runs = groups.map(group => {
    const matches = [...text.matchAll(new RegExp('\\b' + group + ' (\\d+) of (\\d+) OPEN TRAILS\\b', 'gi'))];
    return matches.length === 1 ? pair(matches[0]![1], matches[0]![2]) : pair();
  });
  return {
    runs: sumPairs(runs), lifts: ratio(text, 'Lifts ', ' OPEN LIFTS'),
    ...snowTotals(text, 'in', /\bPast 24\s*HRS (\d+(?:\.\d+)?)\s*"/i, /\bPast 48\s*HRS (\d+(?:\.\d+)?)\s*"/i),
  };
}

function bromont(html: string): Reading {
  // The same panel also reports night skiing, glades and individual slopes.
  const groups = staticMarkup(html).split(/<div\b[^>]*class="dash-resume recap [^"]*"[^>]*>/i).slice(1);
  function day(label: string) {
    const panels = groups.filter(block => visible(block.slice(0, 300)).startsWith(label));
    if (panels.length !== 1) return pair();
    const daily = panels[0]!.split(/class="ico-jour"/i)[1]?.split('</div>')[0];
    return ratio(visible(daily ?? ''), '');
  }
  const text = visible(html);
  const date = text.match(/Mise à jour le (\d\d)-(\d\d)-(\d{4}) (\d\d:\d\d:\d\d)/i);
  const snow = text.match(/Accumulations ([\d.]+) cm [\d.]+ po Dernier 24 h ([\d.]+) [\d.]+ 48 h/i);
  return {
    runs: day('Pistes'), lifts: day('Remontées'),
    snow24hCm: numeric(snow?.[1]), snow48hCm: numeric(snow?.[2]),
    ...localTime(date ? `${date[3]}-${date[2]}-${date[1]} ${date[4]}` : undefined, eastern),
  };
}

// Tables are selected by the full header, not by position on the page. Keep
// empty cells and unknown states so inventory() can reject an incomplete table.
function tableRows(html: string, heading: string): string[][] {
  const found: string[][] = [];
  for (const [, table] of staticMarkup(html).matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)) {
    const rows = [...table!.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map(([, row]) =>
      [...row!.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(([, cell]) => visible(cell!)));
    if (rows[0]?.join(' ').toLowerCase() === heading) found.push(...rows.slice(1));
  }
  return found;
}

function distinct(values: (string | undefined)[]) {
  return values.every(value => typeof value === 'string' && value.trim()) &&
    new Set(values.map(value => value?.trim())).size === values.length;
}

function tableInventory(rows: string[][], column = 1) {
  const names = rows.map(row => row[0]);
  if (!distinct(names)) return pair();
  return inventory(rows.map(row => row[column]));
}

function eaglecrest(html: string, now: number): Reading {
  const chairs = tableRows(html, 'chairlift status')
    .filter(([name]) => !/^(?:Hours of Operation|View Complete Chairlift Schedule)/i.test(name ?? ''));
  return {
    runs: tableInventory(tableRows(html, 'trail status')),
    lifts: tableInventory(chairs),
    ...localTime(visible(html).match(/Mountain Report Results (\w+ \d+, \d+:\d\d [ap]m)/i)?.[1],
      alaska, now),
  };
}

function timberline(html: string, now: number): Reading {
  const text = visible(html);
  const lifts = tableRows(html, 'lifts status type operating hours').filter(row => row[2] !== 'Snowcat');
  for (const row of lifts) {
    if (row[1] === 'Scheduled to Operate' || row[1] === 'Weather Permitting') row[1] = 'scheduled';
    if (row[1] === 'Closed for the Day') row[1] = 'closed';
  }
  return {
    lifts: tableInventory(lifts),
    ...snowTotals(text, 'in', /(?:^|\s)(\d+(?:\.\d+)?)\s*" 24 Hours\b/i),
    ...localTime(text.match(/Last Updated: (\w+ \d+, \d+:\d\d\s*[ap]m)/i)?.[1], pacific, now),
  };
}

// Public resort reports from SkiCentral's SnoCountry tables. These are
// published counts for a dated ski day. The marketing text above the table
// can list different inventory, and Mt. Baker's own page switches to *next*
// day's planned operations in the afternoon.
const centralReports = [
  ['alyeska', 'alyeska', 'Alyeska Resort', alaska],
  ['apex-mountain', 'apex', 'Apex', bc],
  ['brundage', 'brundage', 'Brundage', 'America/Boise'],
  ['montana-snowbowl', 'montanasnowbowl', 'Montana Snowbowl', mountain],
  ['mount-bohemia', 'mountbohemia', 'Mount Bohemia', eastern],
  ['mt-baker', 'mt.baker', 'Mount Baker', pacific],
  ['revelstoke', 'revelstokemountainresort', 'Revelstoke Mountain', bc],
  ['snow-king', 'snowking', 'Snow King Resort', mountain],
] as const;

function centralReport(html: string, name: string, zone: string, now: number): Reading {
  const heading = staticMarkup(html).match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1];
  const rows = tableRows(html, 'base depth runs open lifts open percent open');
  const stamp = visible(html).match(/Snow report last updated (\d{4}-\d\d-\d\d \d\d:\d\d)\b/i)?.[1];
  const report = localTime(stamp, zone);
  if (visible(heading ?? '') !== name + ' Snow Report' || rows.length !== 1 || rows[0]!.length !== 4 ||
      !report.observedAt || report.observedAt > now) return { issue: 'invalid SkiCentral report' };
  const [depth, runs, lifts] = rows[0]!;
  // A dash, even on a day marked CLOSED, is not a measured zero.
  const count = (cell?: string) => {
    const match = cell?.match(/^(\d+) out of (\d+)$/i);
    return pair(match?.[1], match?.[2]);
  };
  return {
    sourceLabel: 'SkiCentral · SnoCountry', ...report,
    runs: count(runs), lifts: count(lifts),
    baseDepthCm: inches(depth?.match(/^(\d+)(?:-\d+)?"$/)?.[1]),
  };
}

// The visitor bureau publishes an opening projection while SnoCountry
// lists a closed mountain with dashes. Never infer 0% terrain or turn
// "after January 3" into a promise to open on January 3.
async function bohemiaOpening(ctx: CollectorContext): Promise<Reading> {
  const text = visible(await fetchText(ctx,
    'https://www.visitkeweenaw.com/outdoors/winter-activities/snowfall-trail-conditions/'));
  const report = localTime(text.match(/\bUpdated (\w+ \d{1,2}, \d{4})\./)?.[1], eastern);
  const plan = text.match(/Mount Bohemia (?:[–—-]|&#x2013;|&ndash;) \d{4}-\d\d season projected to open (on|after) (\w+ \d{1,2}, \d{4})\b/i);
  const target = localTime(plan?.[2], eastern).observedAt;
  if (!plan || !target || !report.observedAt || report.observedAt > ctx.now || target <= ctx.now) return {};
  return {
    sourceLabel: 'Visit Keweenaw', operatingState: 'scheduled',
    openingDateLabel: 'Projected ' + plan[1] + ' ' + plan[2], ...report,
  };
}

function stopHost(error: unknown) {
  // The JSON endpoint can return HTML challenge pages with HTTP 200.
  return error instanceof HttpError && [200, 401, 403, 407, 429, 451].includes(error.status);
}

const skiCentral: Feed = {
  ids: centralReports.map(([id]) => id),
  async read(ctx) {
    const reports: Record<string, Reading> = {};
    const requested = new Set(ctx.resorts.map(resort => resort.id));
    let needsOpeningPlan = false;
    // Serialize requests to this publisher. Preserve earlier successes and
    // stop all further work for this host on a denial or rate limit.
    for (const [id, slug, name, zone] of centralReports) {
      if (!requested.has(id)) continue;
      try {
        const html = await fetchText(ctx, 'https://www.skicentral.com/' + slug + '-skireport.html');
        if (/<title[^>]*>\s*(?:Just a moment|Access denied|Attention required|Verify you are human|CAPTCHA)/i.test(html)) {
          reports[id] = { issue: 'publisher challenge' };
          break;
        }
        const report = centralReport(html, name, zone, ctx.now);
        reports[id] = report;
        if (id === 'mount-bohemia' && !report.issue && !report.runs?.total && !report.lifts?.total &&
            visible(html).includes('Mount Bohemia CLOSED')) needsOpeningPlan = true;
      } catch (error) {
        reports[id] = { issue: errorText(error) };
        if (stopHost(error)) break;
      }
    }
    if (needsOpeningPlan) {
      try {
        reports['mount-bohemia'] = await bohemiaOpening(ctx);
      } catch (error) {
        reports['mount-bohemia'] = { issue: errorText(error) };
      }
    }
    return reports;
  },
};

function whitefish(html: string): Reading {
  const groups = staticMarkup(html).split(/<div class="wmr-lift-section">/i).slice(1)
    .filter(block => !/<span>\s*Terrain Parks\s*<\/span>/i.test(block.slice(0, 300)));
  const runs = groups.flatMap(group => group.split(/<div class="wmr-run-row">/i).slice(1));
  const text = visible(html);
  const label = text.match(/(\w+\.? \d+, \d{4}): (\d+:\d\d) ([ap])\.m\. update/i);
  return {
    ...snowTotals(text, 'in', /\bPast 24 Hours (\d+(?:\.\d+)?)\s*"/i, /\bPast 48 Hours (\d+(?:\.\d+)?)\s*"/i),
    lifts: distinct(groups.map(group => group.match(/data-wmr-lift-id="([^"]+)"/)?.[1]))
      ? inventory(groups.map(group => group.match(/<img\b[^>]*\bwmr-lift-status-img"[^>]*alt="([^"]*)"/i)?.[1])) : pair(),
    runs: distinct(runs.map(row => row.match(/class="wmr-run-name">([^<]+)/)?.[1]))
      ? inventory(runs.map(row => row.match(/<div class="wmr-col wmr-col-status">\s*<img\b[^>]*alt="([^"]*)"/i)?.[1])) : pair(),
    ...localTime(label ? `${label[1]} ${label[2]} ${label[3]}m` : undefined, mountain),
  };
}

function silverMountain(html: string, now: number): Reading {
  const rows = [...staticMarkup(html).matchAll(/<li\b[^>]*\bstatus-list__row"[^>]*>([\s\S]*?)<\/li>/gi)]
    .map(match => match[1]!).filter(row => !/data-sign="park"|>Tubing Park</i.test(row));
  const text = visible(html);
  return {
    runs: distinct(rows.map(row => row.match(/status-list__row-name">([^<]+)/)?.[1]))
      ? inventory(rows.map(row => row.match(/\bdata-status="([^"]+)"/)?.[1])) : pair(),
    lifts: ratio(text, 'Lifts Open: '),
    ...snowTotals(text, 'in', /\b24hr: (\d+(?:\.\d+)?) in\./i, /\b48hr: (\d+(?:\.\d+)?) in\./i),
    ...localTime(text.match(/Last updated (\w+ \d+, \d+:\d\d [ap]m)/i)?.[1], pacific, now),
  };
}

interface HoodReport {
  counters: { name: string; open: number; pending: number; closed: number }[];
  data: { name: string; lifts: { id: string; type: string; lastModified: string }[] }[];
}

async function meadows(ctx: CollectorContext): Promise<Reading> {
  const report = await fetchJson<HoodReport>(ctx,
    'https://www.skihood.com/api/weather/poi?include=Nordic%20Center,Lifts,Parking%20Lots,Access%20Gates,TERRAIN_PARKS');
  const counts = report.counters.find(row => row.name === 'Lifts');
  const items = report.data.find(row => row.name === 'Lifts')?.lifts;
  if (!counts || !Array.isArray(items) || items.some(row => !row.id || row.type !== 'SKI_LIFT') ||
      !distinct(items.map(row => row.id))) return {};
  const { open, pending, closed } = counts;
  if (![open, pending, closed].every(n => Number.isSafeInteger(n) && n >= 0) ||
      open + pending + closed !== items.length) return {};
  const observedAt = Math.max(...items.map(row => Date.parse(row.lastModified)));
  if (!Number.isFinite(observedAt) || observedAt > ctx.now) return {};
  return { lifts: pair(open, items.length), observedAt };
}

interface WhitewaterReport {
  update_date: string;
  lifts: { terrain: { runs: Record<string, { key: string }> } };
}

async function whitewater(ctx: CollectorContext): Promise<Reading> {
  const report = await fetchJson<WhitewaterReport>(ctx, 'https://whitewatermountainresort.com/lifts-json/');
  // Other "runs" groups are grooming, Nordic and avalanche closure lists.
  const chairs = report.lifts.terrain.runs;
  const ids = ['raven_chair', 'silver_king_chair', 'hummer_handle_tow', 'summit_chair', 'glory_chair'];
  if (Object.keys(chairs).length !== ids.length) return {};
  return {
    lifts: inventory(ids.map(id => chairs[id]?.key)),
    ...localTime(report.update_date?.replace(/^Updated on /, ''), bc),
  };
}

interface SilverStarRow {
  id: string;
  status: string;
  season: string;
  type: string;
  sector: { name: string };
  include?: boolean;
  updated: number;
}

async function silverStar(ctx: CollectorContext): Promise<Reading> {
  // A valid lift report can stand alone during a terrain-feed outage.
  const result: Reading = { source: 'powdr' };
  const errors: string[] = [];
  const updates: number[] = [];
  for (const kind of ['trails', 'lifts'] as const) {
    try {
      const data = await fetchJson<SilverStarRow[]>(ctx, 'https://api.skisilverstar.com/api/v1/dor/drupal/' + kind);
      if (!Array.isArray(data) || data.some(row => !row.season || !row.type ||
          (kind === 'trails' && row.type === 'alpine_trail' && typeof row.include !== 'boolean') ||
          (kind === 'lifts' && !row.sector?.name))) throw new Error('invalid ' + kind + ' fields');
      const rows = data.filter(row => ['winter', 'all'].includes(row.season) && (kind === 'trails'
        ? row.type === 'alpine_trail' && row.include === true
        : row.sector.name !== 'Tube Town'));
      const counts = inventory(rows.map(row => row.status));
      if (!counts.total || !distinct(rows.map(row => row.id)) ||
          rows.some(row => !Number.isSafeInteger(row.updated) || row.updated <= 0 || row.updated * 1000 > ctx.now)) {
        throw new Error('invalid ' + kind + ' inventory');
      }
      result[kind === 'trails' ? 'runs' : 'lifts'] = counts;
      updates.push(Math.max(...rows.map(row => row.updated * 1000)));
    } catch (error) {
      errors.push(errorText(error));
      if (stopHost(error)) break;
    }
  }
  if (errors.length) result.issue = errors.join(', ');
  if (updates.length) result.observedAt = Math.min(...updates);
  return result;
}

export const mountainReports: Feed[] = [
  page('wolf-creek', 'https://wolfcreekski.com/wcs-snow-report/', html => {
    const text = visible(html);
    // Eleven lifts in the resort's official mountain inventory. "Number of
    // Lifts" in the report itself is another rendering of today's open count.
    return {
      lifts: pair(text.match(/Terrain report \d+\s*% Open (\d+) lifts open/i)?.[1], 11),
      ...snowTotals(text, 'in', /(?:^|\s)(\d+(?:\.\d+)?)\s*" 24 HOURS\b/i,
        /(?:^|\s)(\d+(?:\.\d+)?)\s*" 48 HOURS\b/i),
      ...localTime(text.match(/Snow Conditions Updated: (\w+ \d+, \d{4} - \d+:\d\d)/i)?.[1], mountain),
    };
  }),
  page('whitefish', 'https://skiwhitefish.com/snowreport/', whitefish),
  page('lost-trail', 'https://losttrail.com/snow-report/', html => {
    const text = visible(html);
    return {
      ...openBefore(text), ...localTime(text.match(/Snow Report for (\w+ \d+, \d{4} \d+:\d\d [ap]m)/i)?.[1], mountain),
      ...snowTotals(text, 'in', /\bNew Snow, 24 hours (\d+(?:\.\d+)?)\s*"/i,
        /\bNew Snow, 48 hours (\d+(?:\.\d+)?)\s*"/i),
    };
  }),
  page('silver-mountain', 'https://silvermt.com/snow-report/trail-status/', silverMountain),
  // Public report embedded in bearvalley.com/lift-and-trail-status.
  page('bear-valley', 'https://app.calipassresorts.com/embed/BV/status', (html, now) => {
    const text = visible(html);
    if (!text.includes('Bear Valley lift and trail status')) return {};
    const report = localTime(text.match(/Updated (\w+ \d+, \d+:\d\d [ap]m)/i)?.[1], pacific, now);
    if (!report.observedAt || report.observedAt > now) return {};
    return {
      sourceLabel: 'Bear Valley · Cali Pass',
      runs: ratio(text, 'Trails ', ' open'), lifts: ratio(text, 'Lifts ', ' open'), ...report,
    };
  }),
  page('sugar-bowl', 'https://www.sugarbowl.com/conditions', html => {
    const text = visible(html);
    const date = text.match(/Last Updated: (\d+\/\d+\/\d{4} \d+:\d\d [ap]m)/i)?.[1];
    return {
      ...openAfter(text), ...localTime(date, pacific),
      ...snowTotals(text, 'in', /(?:^|\s)(\d+(?:\.\d+)?)\s*" 24 Hr Snowfall\b/i),
    };
  }),
  page('sierra-at-tahoe', 'https://sierraattahoe.com/lifts-trails-grooming/', html => openBefore(visible(html))),
  page('timberline', 'https://timberlinelodge.com/conditions/', timberline),
  single('mt-hood-meadows', meadows),
  page('hoodoo', 'https://hoodoo.com/the-mountain/mountain-lift-status/', html => ({
    runs: tableInventory(tableRows(html, 'trail difficulty/color status groomed night ski'), 2),
    ...localTime(visible(html).match(/Grooming Information for \w+, (\w+ \d+, \d{4})/i)?.[1], pacific),
  })),
  skiCentral,
  page('white-pass', 'https://skiwhitepass.com/the-mountain/hours-and-lifts', html => ({
    lifts: tableInventory(tableRows(html, 'lifts status length ride/time minutes vertical')),
  })),
  page('eaglecrest', 'https://skieaglecrest.com/conditions/', eaglecrest),
  page('angel-fire', 'https://www.angelfireresort.com/trail-and-lift-status/', html => {
    const text = visible(html);
    return {
      ...openAfter(text), baseDepthCm: inches(text.match(/Base Depth (\d+)\s*"/i)?.[1]),
      ...snowTotals(text, 'in', /\b24 Hours (\d+(?:\.\d+)?)\s*" 48 Hours/i, /\b48 Hours (\d+(?:\.\d+)?)\s*"/i),
    };
  }),
  page('whiteface', 'https://www.iskiny.com/mountains/whiteface-mt/', html => skiNY('Whiteface Mt.', html)),
  page('gore', 'https://www.iskiny.com/mountains/gore-mt/', html => skiNY('Gore Mt.', html)),
  page('holiday-valley', 'https://www.holidayvalley.com/snow-report/', holidayValley),
  single('whitewater', whitewater),
  single('silverstar', silverStar),
  page('castle-mountain', 'https://www.skicastle.ca/snowreport/', html => {
    const text = visible(html);
    // The header puts its measurement before the label, the station table puts it after.
    const station = text.split(/Snow Fall \(cm\) Mid Mountain/i)[1] ?? '';
    return {
      ...openAfter(text), baseDepthCm: numeric(text.match(/(\d+) cm Snow Base/i)?.[1]),
      snow24hCm: numeric(station.match(/Fresh Snow \(24 hrs\) (\d+(?:\.\d+)?)\b/i)?.[1]
        ?? text.match(/(?:^|\s)(\d+(?:\.\d+)?) cm Fresh Snow \(24 hrs\)/i)?.[1]),
      snow48hCm: numeric(station.match(/Fresh Snow \(48 hrs\) (\d+(?:\.\d+)?)\b/i)?.[1]),
      ...localTime(text.match(/Last updated: (\d{4}-\d\d-\d\d - \d\d:\d\d MT)/i)?.[1], mountain),
    };
  }),
  page('le-massif', 'https://www.lemassif.com/fr/montagne/hiver/remontees-pistes-et-damage', html => {
    const text = visible(html);
    return {
      runs: ratio(text, 'Pistes ouvertes '), lifts: ratio(text, 'Remontées ouvertes '),
      ...snowTotals(text, 'cm', /\b24 Heures (\d+(?:\.\d+)?) cm/i, /\b48 Heures (\d+(?:\.\d+)?) cm/i),
    };
  }),
  page('bromont', 'https://www.bromontmontagne.com/conditions-detaillees/', bromont),
];
