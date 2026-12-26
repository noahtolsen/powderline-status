import type { StatusProvider } from '../types';
import { europeAndJapanProviders } from './europeAndJapan';
import { northAmericaOperatorProviders } from './northAmericaOperators';
import { northAmericaRegionalProviders } from './northAmericaRegional';
import { skiApiProvider } from './skiApi';

export const PRIMARY_PROVIDERS: StatusProvider[] = [
  ...northAmericaOperatorProviders,
  ...northAmericaRegionalProviders,
  ...europeAndJapanProviders,
];
export const FALLBACK_PROVIDERS = [skiApiProvider];

export function getFallbackProviders(skipIds?: ReadonlySet<string>): StatusProvider[] {
  if (!skipIds?.size) return [...FALLBACK_PROVIDERS];
  return FALLBACK_PROVIDERS.map(provider => ({
    ...provider,
    collect: ctx => provider.collect(ctx, skipIds),
  }));
}

export function getDefaultProviders(opts: { skipLiftFallbackIds?: ReadonlySet<string> } = {}): StatusProvider[] {
  return [...PRIMARY_PROVIDERS, ...getFallbackProviders(opts.skipLiftFallbackIds)];
}
