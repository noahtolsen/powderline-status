import type { ResortStatus } from '../src/types/sources';
import type { CollectorResort } from './resorts';

const southernCountries = new Set(['NZ', 'CL', 'AR']);
const summerSkiing = new Set(['timberline', 'hintertux', 'zermatt']);
const lateOpeners = new Set(['silverton', 'mount-bohemia']);

// Use inclusive UTC calendar days so the collector's host timezone has no effect.
// These are broad season windows. Only a provider can confirm an opening date.
export function seasonCalendar(resort: Pick<CollectorResort, 'id' | 'country'>, now: number) {
  const date = new Date(now);
  const monthDay = (date.getUTCMonth() + 1) * 100 + date.getUTCDate();
  const southern = southernCountries.has(resort.country);
  const late = lateOpeners.has(resort.id);
  const inSeason = southern
    ? monthDay >= 601 && monthDay <= 1015
    : summerSkiing.has(resort.id) || monthDay >= (late ? 1201 : 1115) || monthDay <= 501;
  const window = southern ? 'Jun–Oct' : late ? 'Dec–May' : 'Nov–May';

  return {
    resortId: resort.id,
    fetchedAt: now,
    observedAt: null,
    source: 'calendar',
    sourceLabel: 'Season calendar',
    operatingState: inSeason ? 'unreported' : 'closed_season',
    tier: inSeason ? 'unreported' : 'season',
    stale: false,
    runsOpen: null,
    runsTotal: null,
    runsOpenPct: null,
    liftsOpen: null,
    liftsTotal: null,
    liftsOpenPct: null,
    baseDepthCm: null,
    lastUpdatedLabel: null,
    openingDateLabel: inSeason ? null : `Winter season (${window})`,
  } satisfies ResortStatus;
}
