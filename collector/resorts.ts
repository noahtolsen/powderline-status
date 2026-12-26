import { RESORTS } from '../src/data/resorts/catalog';
import type { Resort } from '../src/types/resort';

export type CollectorResort = Pick<Resort, 'id' | 'name' | 'region' | 'country' | 'lat' | 'lon' | 'passes'>;

export const COLLECTOR_RESORTS: readonly CollectorResort[] = RESORTS.map(
  ({ id, name, region, country, lat, lon, passes }) => ({ id, name, region, country, lat, lon, passes }),
);
