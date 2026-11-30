/**
 * Fits `count` waveform bars into `width` CSS pixels. Each bar gets an equal slot; the
 * 2 px design gap shrinks (to 1 px, then 0) on narrow canvases so every bar stays visible.
 * The previous fixed 2 px gap with a 2 px minimum bar pushed bars past the canvas edge on
 * phones (e.g. 140 bars need 560 px but a phone canvas is ~300 px wide).
 */
export function computeBarLayout(width: number, count: number): { slot: number; barWidth: number; gap: number } {
  if (count <= 0 || width <= 0) return { slot: 0, barWidth: 0, gap: 0 };
  const slot = width / count;
  const gap = slot >= 4 ? 2 : slot >= 2 ? 1 : 0;
  return { slot, barWidth: slot - gap, gap };
}
