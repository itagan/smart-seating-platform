/** Screen-space ruler ticks for the 2D canvas viewport; delegates to @itagan/venue-engine/geometry. */
export { rulerTicks } from '@itagan/venue-engine/geometry';

export type RulerTick = {
  /** World coordinate (meters) of the tick. */
  value: number;
  /** Formatted label; empty for minor ticks. */
  label: string;
  major: boolean;
};

/** Meters formatted with at most one decimal, trailing zeros trimmed ("3", "3.5"). */
export function formatMeter(value: number) {
  return String(Math.round(value * 10) / 10);
}
