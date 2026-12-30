import { z } from 'zod';

import type { ResortOperatingState, ResortStatus } from '@/types';
import { sanitizeStatus } from '../../../collector/validate';
import { SKI_API_SLUGS } from './slugs';
import { dualSnow, hasReportedSnow, snowAmount } from './snowfall';

const count = z.int().nonnegative();
const aspenCounts = z.object({ openCount: count, totalCount: count })
  .refine(({ openCount, totalCount }) => openCount <= totalCount);
const centimeters = z.union([
  z.number(),
  z.string().trim().regex(/^\d+(?:\.\d+)?$/).transform(Number),
]).pipe(z.number().nonnegative()).nullable().catch(null);
const aspenReport = z.object({
  lastUpdated: z.string().trim().nullish(),
  status: z.string().trim().toLowerCase().catch(''),
  snowBase: z.object({ centimeters }).nullish(),
  snow24Hours: z.unknown().optional(),
  snow48Hours: z.unknown().optional(),
  trails: aspenCounts,
  lifts: aspenCounts,
});
const skiApiReport = z.object({
  data: z.object({
    slug: z.string().min(1),
    updatedAt: z.iso.datetime({ offset: true }).catch('').optional(),
    units: z.enum(['imperial', 'metric']).optional().catch(undefined),
    conditions: z.object({
      twentyfour_hours: z.unknown().optional(),
      fortyeight_hours: z.unknown().optional(),
    }).optional().catch(undefined),
    lifts: z.object({
      stats: z.object({ open: count, hold: count, scheduled: count, closed: count }),
    }),
  }),
});

const months = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
const aspenHour = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Denver', hour: '2-digit', hourCycle: 'h23',
});

function aspenObservedAt(label: string | null | undefined): number | null {
  if (!label) return null;
  if (z.iso.datetime({ offset: true }).safeParse(label).success) return Date.parse(label);
  // Aspen's local-time label has no offset. Check both Mountain offsets against
  // the resort clock and leave ambiguous or nonexistent DST hours unreported.
  const match = /^(\d{1,2}):([0-5]\d) (AM|PM) ([A-Z][a-z]{2}) (\d{1,2}), (\d{4})$/.exec(label);
  if (!match) return null;
  const [, h, minute, period, monthName, day, year] = match;
  const month = months.indexOf(monthName!);
  if (month < 0 || Number(h) < 1 || Number(h) > 12) return null;
  const hour = Number(h) % 12 + (period === 'PM' ? 12 : 0);
  const local = Date.UTC(Number(year), month, Number(day), hour, Number(minute));
  if (new Date(local).getUTCDate() !== Number(day)) return null;
  const times = [6, 7].map(offset => local + offset * 3_600_000)
    .filter(time => Number(aspenHour.format(time)) === hour);
  return times.length === 1 ? times[0]! : null;
}

function aspenState(status: string): ResortOperatingState | undefined {
  switch (status) {
    case 'open': return 'open';
    case 'scheduled': return 'scheduled';
    case 'closed for season':
    case 'closed for the season': return 'closed_season';
    case 'closed':
    case 'temporarily closed': return 'closed_temp';
  }
}

export function parseAspenStatus(
  raw: unknown,
  resortId: string,
  fetchedAt = Date.now(),
): ResortStatus | null {
  const report = aspenReport.safeParse(raw);
  if (!report.success) return null;
  const { trails, lifts, snowBase, lastUpdated, status } = report.data;
  const parsed = sanitizeStatus({
    resortId,
    fetchedAt,
    observedAt: aspenObservedAt(lastUpdated),
    source: 'aspen',
    operatingState: aspenState(status),
    runsOpen: trails.openCount,
    runsTotal: trails.totalCount,
    liftsOpen: lifts.openCount,
    liftsTotal: lifts.totalCount,
    baseDepthCm: snowBase?.centimeters,
    snow24hCm: dualSnow(report.data.snow24Hours, 'in'),
    snow48hCm: dualSnow(report.data.snow48Hours, 'in'),
    lastUpdatedLabel: lastUpdated || null,
  }, fetchedAt);
  if (hasReportedSnow(parsed)) return parsed;
  if (parsed.tier === 'unreported' && parsed.baseDepthCm == null) return null;
  return { ...parsed, stale: false };
}

export function parseSkiApiStatus(
  raw: unknown,
  resortId: string,
  fetchedAt = Date.now(),
): ResortStatus | null {
  const report = skiApiReport.safeParse(raw);
  if (!report.success || report.data.data.slug !== SKI_API_SLUGS.get(resortId)) return null;
  const { lifts, updatedAt, units, conditions } = report.data.data;
  const unit = units === 'imperial' ? 'in' : units === 'metric' ? 'cm' : null;
  const { open, hold, scheduled, closed } = lifts.stats;
  // SkiAPI can publish 25% in every category when it has no lift observations.
  const total = open + hold + scheduled + closed;
  if (!Number.isSafeInteger(total) || total === 0) return null;

  const parsed = sanitizeStatus({
    resortId,
    fetchedAt,
    observedAt: updatedAt ? Date.parse(updatedAt) : null,
    source: 'skiapi',
    liftsOpen: open,
    liftsTotal: total,
    snow24hCm: unit && snowAmount(conditions?.twentyfour_hours, unit),
    snow48hCm: unit && snowAmount(conditions?.fortyeight_hours, unit),
  }, fetchedAt);
  return hasReportedSnow(parsed) ? parsed : { ...parsed, stale: false };
}
