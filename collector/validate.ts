import type {
  ResortOperatingState, ResortStatus, ResortStatusSource, ResortStatusTier, StatusSnapshot,
} from '../src/types/sources';
import type { CollectorResort } from './resorts';
import { seasonCalendar } from './seasonCalendar';
import type { ProviderResult, StatusProvider } from './types';

const HOUR = 3_600_000;
const sourceLabels: Record<ResortStatusSource, string> = {
  aspen: 'Aspen Snowmass',
  mtnpowder: 'MtnPowder',
  vail: 'Vail Resorts',
  reportpal: 'ReportPal',
  coloradoski: 'Colorado Ski Country USA',
  skiutah: 'Ski Utah',
  skivermont: 'Ski Vermont',
  skinh: 'Ski NH',
  skibig3: 'SkiBig3',
  powdr: 'POWDR',
  rcr: 'Resorts of the Canadian Rockies',
  independent: 'Resort report',
  liftradar: 'LiftRadar',
  opendatahub: 'Open Data Hub',
  fnugg: 'Fnugg',
  japan: 'Japan resort report',
  yukiyama: 'Yukiyama',
  skiapi: 'SkiAPI',
  calendar: 'Season calendar',
};

export function normalizePair(open: unknown, total: unknown) {
  if (typeof open !== 'number' || !Number.isInteger(open) || open < 0 ||
      typeof total !== 'number' || !Number.isInteger(total) || total <= 0 || open > total) {
    return { open: null, total: null, pct: null };
  }
  return { open, total, pct: Math.round((open / total) * 100) };
}

/** Validate the unrounded measurement so out-of-range values cannot round back into bounds. */
export function normalizeSnowfallCm(value: unknown, hours: 24 | 48): number | null {
  const max = hours === 24 ? 250 : 400;
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= max
    ? Math.round(value * 10) / 10 : null;
}

export function deriveTier(record: Partial<ResortStatus>): ResortStatusTier {
  if (record.runsOpenPct != null) return 'runs';
  if (record.liftsOpenPct != null) return 'lifts';
  if (record.operatingState === 'closed_season' || record.operatingState === 'scheduled') return 'season';
  return 'unreported';
}

export function isStale(observedAt: number | null | undefined, fetchedAt: number, now: number): boolean {
  return now - (observedAt ?? fetchedAt) > 36 * HOUR;
}

export function isExpired(observedAt: number | null | undefined, fetchedAt: number, now: number): boolean {
  return now - (observedAt ?? fetchedAt) > 72 * HOUR;
}

function timestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function label(value: unknown): string | null {
  return typeof value === 'string' ? value.trim() || null : null;
}

function stateFor(
  state: ResortOperatingState | undefined, runs: number | null, lifts: number | null,
): ResortOperatingState {
  if (state === 'closed_season' || state === 'scheduled' || state === 'closed_temp' || state === 'open') {
    return state;
  }
  if (runs == null && lifts == null) return 'unreported';
  return runs || lifts ? 'open' : 'closed_temp';
}

type StatusInput = Pick<ResortStatus, 'resortId' | 'source' | 'fetchedAt'> & Partial<ResortStatus>;

/** Rebuild derived fields from independent count pairs, including for previously saved JSON. */
export function sanitizeStatus(raw: StatusInput, now: number): Required<ResortStatus> {
  const runs = normalizePair(raw.runsOpen, raw.runsTotal);
  const lifts = normalizePair(raw.liftsOpen, raw.liftsTotal);
  const operatingState = stateFor(raw.operatingState, runs.open, lifts.open);
  const fetchedAt = timestamp(raw.fetchedAt) ? Math.min(raw.fetchedAt, now) : 0;
  const observedAt = timestamp(raw.observedAt) && raw.observedAt <= fetchedAt ? raw.observedAt : null;
  const depth = raw.baseDepthCm;
  return {
    resortId: raw.resortId,
    fetchedAt,
    observedAt,
    source: raw.source,
    sourceLabel: label(raw.sourceLabel) ?? sourceLabels[raw.source],
    operatingState,
    tier: deriveTier({ runsOpenPct: runs.pct, liftsOpenPct: lifts.pct, operatingState }),
    stale: isStale(observedAt, fetchedAt, now),
    runsOpen: runs.open,
    runsTotal: runs.total,
    runsOpenPct: runs.pct,
    liftsOpen: lifts.open,
    liftsTotal: lifts.total,
    liftsOpenPct: lifts.pct,
    baseDepthCm: typeof depth === 'number' && depth >= 0 && depth <= 1000 ? depth : null,
    snow24hCm: normalizeSnowfallCm(raw.snow24hCm, 24),
    snow48hCm: normalizeSnowfallCm(raw.snow48hCm, 48),
    lastUpdatedLabel: label(raw.lastUpdatedLabel),
    openingDateLabel: label(raw.openingDateLabel),
  };
}

function currentReport(id: string, raw: ResortStatus | undefined, now: number) {
  if (!raw || raw.resortId !== id || !timestamp(raw.fetchedAt) ||
      raw.source === 'calendar' || !Object.hasOwn(sourceLabels, raw.source)) return null;
  const report = sanitizeStatus(raw, now);
  return isExpired(report.observedAt, report.fetchedAt, now) ? null : report;
}

function hasCounts(report: ResortStatus): boolean {
  return report.tier === 'runs' || report.tier === 'lifts';
}

function rank(report: ResortStatus): number {
  if (hasCounts(report)) return report.stale ? 2 : 3;
  return report.tier === 'season' ? 1 : 0;
}

type RecordsById = ProviderResult['records'];
type ProviderBatch = Pick<StatusProvider, 'priority'> & Pick<ProviderResult, 'records'>;

/** Accept one keyed result or all provider batches. Never splice counts from different reports. */
export function mergeWithPrevious(
  fresh: RecordsById | ProviderBatch[], previous: RecordsById | null | undefined, now: number,
): RecordsById {
  const batches = Array.isArray(fresh)
    ? [...fresh].sort((a, b) => b.priority - a.priority)
    : [{ records: fresh }];
  const merged: RecordsById = Object.create(null);
  for (const { records } of batches) {
    for (const [id, raw] of Object.entries(records)) {
      const report = currentReport(id, raw, now);
      const selected = merged[id];
      if (report && (!selected || rank(report) > rank(selected))) merged[id] = report;
    }
  }

  for (const [id, raw] of Object.entries(previous ?? {})) {
    const selected = merged[id];
    if (selected && hasCounts(selected) && !selected.stale) continue;
    const saved = currentReport(id, raw, now);
    if (!saved || !hasCounts(saved)) continue;
    if (!selected || !hasCounts(selected) ||
        (saved.observedAt ?? saved.fetchedAt) > (selected.observedAt ?? selected.fetchedAt)) {
      merged[id] = saved;
    }
  }
  return merged;
}

export function buildSnapshot(
  recordsById: RecordsById, resorts: readonly CollectorResort[], now: number,
): StatusSnapshot {
  const coverage = { runs: 0, lifts: 0, season: 0, unreported: 0 };
  const records: RecordsById = Object.create(null);
  for (const resort of resorts) {
    const report = currentReport(resort.id, recordsById[resort.id], now);
    const status = report && report.operatingState !== 'unreported' ? report : seasonCalendar(resort, now);
    records[resort.id] = status;
    coverage[status.tier]++;
  }
  return { version: 1, generatedAt: now, resortCount: resorts.length, coverage, resorts: records };
}
