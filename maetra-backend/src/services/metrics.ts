/** Shared metric helpers used across all vertical sync services. */

/** Convert avg monthly volume (USD) to weight class int (0=Light, 1=Mid, 2=Heavy). */
export function computeWeightClassInt(avgVolumeUsd: number): number {
  if (avgVolumeUsd >= 500_000) return 2;
  if (avgVolumeUsd >= 100_000) return 1;
  return 0;
}

export const WEIGHT_CLASS_LABELS: Record<number, string> = {
  0: "Lightweight",
  1: "Middleweight",
  2: "Heavyweight",
};
