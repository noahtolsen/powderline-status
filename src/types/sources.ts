export type AlertSeverity = 'minor' | 'moderate' | 'severe' | 'extreme';

export interface WeatherAlert {
  id: string;
  event: string;
  severity: AlertSeverity;
  headline: string;
  description: string;
  onset: number | null; // epoch seconds UTC
  expires: number | null; // epoch seconds UTC
}

export interface SnotelReading {
  triplet: string;
  stationName: string;
  date: string; // YYYY-MM-DD
  depthCm: number | null;
  sweMm: number | null;
  change24hCm: number | null;
  change72hCm: number | null;
}

export interface RadarFrame {
  time: number; // epoch seconds UTC
  tileUrlTemplate: string;
}

export type ResortOperatingState =
  | 'open'
  | 'closed_season'
  | 'scheduled'
  | 'closed_temp'
  | 'unreported';

export type ResortStatusTier = 'runs' | 'lifts' | 'season' | 'unreported';

export type ResortStatusSource =
  | 'aspen'
  | 'mtnpowder'
  | 'vail'
  | 'reportpal'
  | 'coloradoski'
  | 'skiutah'
  | 'skivermont'
  | 'skinh'
  | 'skibig3'
  | 'powdr'
  | 'rcr'
  | 'independent'
  | 'liftradar'
  | 'opendatahub'
  | 'fnugg'
  | 'japan'
  | 'yukiyama'
  | 'skiapi'
  | 'calendar';

export interface ResortStatus {
  resortId: string;
  fetchedAt: number; // epoch ms when collected
  observedAt?: number | null; // epoch ms when the resort reported
  source: ResortStatusSource;
  sourceLabel?: string;
  operatingState?: ResortOperatingState;
  tier?: ResortStatusTier;
  stale?: boolean;
  runsOpen: number | null;
  runsTotal: number | null;
  runsOpenPct: number | null; // 0–100 integer only for 0 <= open <= total and total > 0
  liftsOpen: number | null;
  liftsTotal: number | null;
  liftsOpenPct: number | null; // 0–100 integer only for 0 <= open <= total and total > 0
  baseDepthCm: number | null;
  /** Reported new snow. Zero is a measurement, absent/null means unavailable. */
  snow24hCm?: number | null;
  snow48hCm?: number | null;
  lastUpdatedLabel: string | null;
  openingDateLabel?: string | null;
}

export interface StatusSnapshot {
  version: 1;
  generatedAt: number;
  resortCount: number;
  coverage: {
    runs: number;
    lifts: number;
    season: number;
    unreported: number;
  };
  resorts: Record<string, ResortStatus>;
}
