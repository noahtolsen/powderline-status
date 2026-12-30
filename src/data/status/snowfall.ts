import { inToCm } from '../../lib/units';
import type { ResortStatus } from '../../types/sources';

export function hasReportedSnow(status: ResortStatus): boolean {
  return status.snow24hCm != null || status.snow48hCm != null;
}

/** Upstream feeds often send decimal strings. Never coerce a blank, dash or trace to zero. */
export function snowAmount(value: unknown, unit: 'in' | 'cm'): number | null {
  if (typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim())) value = Number(value);
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  return unit === 'in' ? inToCm(value) : value;
}

/** Prefer the native measurement over the provider's rounded unit conversion. */
export function dualSnow(value: unknown, unit: 'in' | 'cm'): number | null {
  if (!value || typeof value !== 'object') return null;
  const fields = value as Record<string, unknown>;
  const inches = fields.inches ?? fields.Inches;
  const cm = fields.centimeters ?? fields.Centimeters;
  // A placeholder in the native field can have a synthetic zero in the other unit.
  if (unit === 'in') return inches == null ? snowAmount(cm, 'cm') : snowAmount(inches, 'in');
  return cm == null ? snowAmount(inches, 'in') : snowAmount(cm, 'cm');
}
