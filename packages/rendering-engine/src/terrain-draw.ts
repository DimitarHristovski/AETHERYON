import type { Graphics } from "pixi.js";
import { DepositId, terrainDef, type TileMap } from "@aetheryon/terrain-engine";
import { shade, tileJitter } from "./palette";

export const TILE_PX = 16;

/** Draws one terrain tile with autotiled edges and its deposit marker into a chunk. */
export function drawTile(g: Graphics, map: TileMap, x: number, y: number, px: number, py: number) {
  const i = map.idx(x, y);
  const def = terrainDef(map.terrain[i]!);
  const base = shade(def.color, tileJitter(x, y));
  g.rect(px, py, TILE_PX, TILE_PX).fill(base);

  // Autotile edges: where a neighbour differs, draw a transition strip (shoreline for land next to water).
  const mask = map.autotileMask(x, y);
  const strip = 2;
  const edgeColor = def.water ? shade(def.color, 25) : shade(def.color, -28);
  const shore = 0xcdb98a;
  const sides: [number, number, number, number, number, number][] = [
    [1, px, py, TILE_PX, strip, y - 1],
    [2, px + TILE_PX - strip, py, strip, TILE_PX, x + 1],
    [4, px, py + TILE_PX - strip, TILE_PX, strip, y + 1],
    [8, px, py, strip, TILE_PX, x - 1],
  ];
  for (const [bit, rx, ry, rw, rh] of sides) {
    if (mask & bit) continue;
    const nx = bit === 2 ? x + 1 : bit === 8 ? x - 1 : x;
    const ny = bit === 1 ? y - 1 : bit === 4 ? y + 1 : y;
    const neighbourWater = map.inBounds(nx, ny) && terrainDef(map.terrain[map.idx(nx, ny)]!).water;
    g.rect(rx, ry, rw, rh).fill(!def.water && neighbourWater ? shore : edgeColor);
  }

  // Terrain texture hints (placeholder): mountain ridges and hill contours.
  if (def.key === "mountains") {
    g.poly([px + 3, py + 13, px + 8, py + 3, px + 13, py + 13]).fill(shade(def.color, 30));
  } else if (def.key === "hills") {
    g.moveTo(px + 3, py + 10).quadraticCurveTo(px + 8, py + 4, px + 13, py + 10).stroke({ width: 1, color: shade(def.color, -25) });
  }

  // Deposits.
  const dep = map.deposit[i]!;
  const cx = px + TILE_PX / 2;
  const cy = py + TILE_PX / 2;
  if (dep === DepositId.wood) {
    g.circle(cx - 3, cy - 2, 4).fill(0x1f4a24);
    g.circle(cx + 3, cy + 2, 4.5).fill(0x255a2a);
    g.circle(cx + 1, cy - 4, 3).fill(0x2f6a33);
  } else if (dep === DepositId.stone) {
    g.poly([cx - 5, cy + 3, cx - 2, cy - 4, cx + 4, cy - 3, cx + 5, cy + 4]).fill(0xb8b2a6).stroke({ width: 1, color: 0x6a655e });
  } else if (dep === DepositId.iron) {
    g.poly([cx - 5, cy + 3, cx - 1, cy - 4, cx + 5, cy + 2]).fill(0x7a4a3a).stroke({ width: 1, color: 0x3a2018 });
  } else if (dep === DepositId.gold) {
    g.poly([cx - 4, cy + 3, cx, cy - 4, cx + 4, cy + 3]).fill(0xe2b93b).stroke({ width: 1, color: 0x7a5a10 });
  } else if (dep === DepositId.crystal) {
    g.poly([cx, cy - 6, cx + 3, cy, cx, cy + 5, cx - 3, cy]).fill(0x9b7bd8).stroke({ width: 1, color: 0xe0d0ff });
  } else if (dep === DepositId.herbs) {
    g.circle(cx - 2, cy, 2).fill(0x9ccf5a);
    g.circle(cx + 2, cy + 1, 2).fill(0xb8e07a);
  } else if (dep === DepositId.game) {
    g.ellipse(cx, cy + 1, 5, 3).fill(0x9a4a3a).stroke({ width: 1, color: 0x4a2018 });
  } else if (dep === DepositId.hides) {
    g.rect(cx - 4, cy - 3, 8, 6).fill(0x8a6a4a).stroke({ width: 1, color: 0x3a2a1a });
  } else if (dep === DepositId.fish) {
    g.ellipse(cx, cy, 4, 2).fill({ color: 0xcfe6f0, alpha: 0.8 });
  }
}
