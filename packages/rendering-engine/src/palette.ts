/** Placeholder player colours until heraldry-based team colours exist. */
export const PLAYER_COLORS = [0x6a3aa0, 0xb3322a, 0x2f6fb3, 0x3a8a3a, 0xc9a227, 0x2a9a9a, 0xc96a2a, 0x8a8a8a];

export function shade(color: number, amount: number): number {
  const r = Math.max(0, Math.min(255, ((color >> 16) & 255) + amount));
  const g = Math.max(0, Math.min(255, ((color >> 8) & 255) + amount));
  const b = Math.max(0, Math.min(255, (color & 255) + amount));
  return (r << 16) | (g << 8) | b;
}

/** Small deterministic per-tile variation so placeholder terrain is not a flat colour. */
export function tileJitter(x: number, y: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h >>> 0) % 13) - 6;
}
