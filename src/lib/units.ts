import type { Range, UnitPrefs } from '@/types';

const CM_PER_INCH = 2.54;
const M_PER_FOOT = 0.3048;
const KPH_PER_MPH = 1.609344;

export function cmToIn(cm: number): number {
  return cm / CM_PER_INCH;
}

export function inToCm(inches: number): number {
  return inches * CM_PER_INCH;
}

export function cToF(c: number): number {
  return (c * 9) / 5 + 32;
}

export function mToFt(m: number): number {
  return m / M_PER_FOOT;
}

export function kphToMph(kph: number): number {
  return kph / KPH_PER_MPH;
}

function roundedSnow(cm: number, units: UnitPrefs, decimals?: number): number | '<1' {
  const imperial = units.snow === 'in';
  const val = imperial ? cmToIn(cm) : cm;
  if (val < (imperial ? 0.05 : 0.1)) return 0;
  if (val < 1) {
    // Never round a light accumulation up to a full inch or centimeter.
    if (!imperial || decimals === 0 || val >= 0.95) return '<1';
    return Number(val.toFixed(1));
  }
  const d = decimals ?? (val < 10 && val % 1 !== 0 ? 1 : 0);
  return d === 0 ? Math.round(val) : Number(val.toFixed(d));
}

export function formatSnow(cm: number | null | undefined, units: UnitPrefs, decimals?: number): string {
  return snowParts(cm, units, decimals).text;
}

export interface SnowParts {
  value: string;
  unit: '″' | 'cm' | null;
  text: string;
  spoken: string;
}

/** Split display glyphs from plain-text labels and screen reader copy. */
export function snowParts(cm: number | null | undefined, units: UnitPrefs, decimals?: number): SnowParts {
  if (cm == null || !Number.isFinite(cm) || cm < 0) {
    return { value: '—', unit: null, text: '—', spoken: 'unavailable' };
  }
  const rounded = roundedSnow(cm, units, decimals);
  const value = String(rounded);
  if (units.snow === 'in') {
    const spoken = rounded === '<1' ? 'less than one inch' : `${value} ${rounded === 1 ? 'inch' : 'inches'}`;
    return { value, unit: '″', text: `${value}"`, spoken };
  }
  const spoken = rounded === '<1' ? 'less than one centimeter' : `${value} ${rounded === 1 ? 'centimeter' : 'centimeters'}`;
  return { value, unit: 'cm', text: `${value} cm`, spoken };
}

export function formatSnowNumber(cm: number | null | undefined, units: UnitPrefs): string {
  const whole = cm != null && cm >= (units.snow === 'in' ? CM_PER_INCH : 1);
  return snowParts(cm, units, whole ? 0 : undefined).value;
}

export function formatSnowRange(range: Range | null | undefined, units: UnitPrefs): string {
  if (!range || !Number.isFinite(range.mid) || range.mid < 0) return '—';
  const lo = snowParts(range.low, units, 0);
  const hi = snowParts(range.high, units, 0);
  if (!lo.unit || !hi.unit) return '—';
  if (hi.value === '<1') return hi.text;
  if (lo.value === hi.value) return `${lo.value} ${units.snow}`;
  return `${lo.value}–${hi.value} ${units.snow}`;
}

export function formatTemp(c: number | null | undefined, units: UnitPrefs): string {
  if (c == null || !Number.isFinite(c)) return '—';
  const val = Math.round(units.temp === 'F' ? cToF(c) : c);
  return `${val}°${units.temp}`;
}

export function formatElevation(m: number | null | undefined, units: UnitPrefs): string {
  if (m == null || !Number.isFinite(m)) return '—';
  if (units.elevation === 'ft') {
    return `${Math.round(mToFt(m)).toLocaleString()} ft`;
  }
  return `${Math.round(m).toLocaleString()} m`;
}

export function formatWind(kph: number | null | undefined, units: UnitPrefs): string {
  if (kph == null || !Number.isFinite(kph)) return '—';
  const val = Math.round(units.wind === 'mph' ? kphToMph(kph) : kph);
  return `${val} ${units.wind === 'mph' ? 'mph' : 'km/h'}`;
}

export function formatSwe(mm: number | null | undefined, units: UnitPrefs): string {
  if (mm == null || !Number.isFinite(mm)) return '—';
  if (units.snow === 'in') {
    return `${(mm / 25.4).toFixed(2)}" SWE`;
  }
  return `${Math.round(mm)} mm SWE`;
}

export function snowUnitLabel(units: UnitPrefs): string {
  return units.snow === 'in' ? 'IN' : 'CM';
}

export function defaultUnitsForRegion(regionCode?: string | null): UnitPrefs {
  if (regionCode === 'US') {
    return { snow: 'in', temp: 'F', elevation: 'ft', wind: 'mph' };
  }
  return { snow: 'cm', temp: 'C', elevation: 'm', wind: 'kmh' };
}
