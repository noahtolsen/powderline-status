export type ElevationBand = 'summit' | 'mid' | 'base';

export type PassId =
  | 'ikon'
  | 'epic'
  | 'mountain-collective'
  | 'indy'
  | 'independent';

export type WindExposure = 'low' | 'medium' | 'high';

export interface Resort {
  id: string;
  name: string;
  country: string;
  region: string;
  range?: string;
  lat: number;
  lon: number;
  timezone: string;
  elevationM: Record<ElevationBand, number>;
  passes: PassId[];
  snotelTriplet?: string;
  windExposure: WindExposure;
}
