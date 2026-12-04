import { DEPOSITS, terrainDef, type TileMap } from "@aetheryon/terrain-engine";
import { PLAYER_COLORS } from "./palette";

/**
 * RGBA pixels (one per tile) for the minimap: terrain, deposits and territory tint.
 * Pure: no Pixi or DOM, so it is cheap to call and easy to test.
 */
export function minimapPixels(map: TileMap): Uint8ClampedArray {
  const out = new Uint8ClampedArray(map.size * 4);
  for (let i = 0; i < map.size; i++) {
    let c = terrainDef(map.terrain[i]!).color;
    const dep = map.deposit[i]!;
    if (dep !== 0 && dep !== 1) c = DEPOSITS[dep]!.color;
    let r = (c >> 16) & 255;
    let g = (c >> 8) & 255;
    let b = c & 255;
    const owner = map.owner[i]!;
    if (owner >= 0) {
      const pc = PLAYER_COLORS[owner % PLAYER_COLORS.length]!;
      r = Math.round(r * 0.6 + ((pc >> 16) & 255) * 0.4);
      g = Math.round(g * 0.6 + ((pc >> 8) & 255) * 0.4);
      b = Math.round(b * 0.6 + (pc & 255) * 0.4);
    }
    out[i * 4] = r;
    out[i * 4 + 1] = g;
    out[i * 4 + 2] = b;
    out[i * 4 + 3] = 255;
  }
  return out;
}
