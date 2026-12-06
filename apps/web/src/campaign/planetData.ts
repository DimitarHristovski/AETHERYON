/**
 * Turns the generated world into what the planet renderer draws: shaded terrain colours, region
 * id textures, a palette, names and settlement markers. Runs in the world worker.
 */
import type { PlanetData, PlanetLabel, PlanetMarker } from "@aetheryon/rendering-engine/planet";
import { BIOMES, NONE, type World } from "@aetheryon/world-engine";

export const STATE_CODES = ["integrated", "independent", "contested", "rebellious", "occupied", "abandoned", "vassalized", "allied"] as const;
export const STATE_COLORS: Record<string, number> = {
  integrated: 0x000000,
  independent: 0xf2efe6,
  contested: 0xe0a63a,
  rebellious: 0xc0392b,
  occupied: 0x8e44ad,
  abandoned: 0x5a5a5a,
  vassalized: 0x3a7bd5,
  allied: 0x5fbf4a,
};

export function buildPlanetData(world: World): PlanetData {
  const { width: W, height: H, cells } = world;
  const N = W * H;
  const color = new Uint8Array(N * 4);
  const ids = new Uint8Array(N * 4);
  const realm = new Uint8Array(N * 4);
  // Land elevation for the 3D globe's relief (0 = sea).
  const height = new Uint8Array(N);
  // The biome of every cell, for the land around a town seen from the ground.
  const biome = new Uint8Array(N);
  // How settled every cell's land is (0–255): the chance of a hamlet in each stretch of it.
  const people = new Uint8Array(N);
  const stateOf = new Uint8Array(world.territories.length);
  world.territories.forEach((t, i) => (stateOf[i] = Math.max(0, STATE_CODES.indexOf(t.ownership.state as (typeof STATE_CODES)[number]))));

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const b = BIOMES[cells.biome[i]!]!;
      const e = cells.elevation[i]!;
      let r = (b.color >> 16) & 255;
      let g = (b.color >> 8) & 255;
      let bl = b.color & 255;
      if (b.water) {
        // Deeper water is darker; shallows near land are lighter.
        const depth = Math.min(1, e / 40);
        r = r * (0.75 + depth * 0.5);
        g = g * (0.75 + depth * 0.5);
        bl = bl * (0.8 + depth * 0.4);
      } else {
        // Relief shading lit from the north-west: the planet reads as raised land, top-down.
        const xl = x === 0 ? W - 1 : x - 1;
        const xr = x === W - 1 ? 0 : x + 1;
        const yu = Math.max(0, y - 1);
        const yd = Math.min(H - 1, y + 1);
        const slope = (cells.elevation[yu * W + xl]! - cells.elevation[yd * W + xr]!) / 255;
        const shade = Math.max(0.55, Math.min(1.45, 1 + slope * 5));
        const height = 0.9 + (e / 255) * 0.25;
        r = r * shade * height;
        g = g * shade * height;
        bl = bl * shade * height;
      }
      // Land colour is stored premultiplied by a land mask (alpha), so the shader can draw smooth
      // coastlines and never blend land colour into the sea.
      const landMask = b.water ? 0 : 1;
      color[i * 4] = Math.min(255, r) * landMask;
      color[i * 4 + 1] = Math.min(255, g) * landMask;
      color[i * 4 + 2] = Math.min(255, bl) * landMask;
      color[i * 4 + 3] = landMask * 255;
      height[i] = b.water ? 0 : Math.max(1, e);
      biome[i] = b.id;
      const own = cells.territory[i]!;
      if (!b.water && own !== NONE) {
        const t = world.territories[own]!;
        const perCell = t.population / Math.max(1, t.cells);
        // A hamlet every few kilometres in farmland, closer together about the great cities.
        people[i] = perCell < 60 ? 0 : Math.round(Math.sqrt(Math.min(1, perCell / 25_000)) * 255);
      }

      const t = cells.territory[i]!;
      const p = cells.province[i]!;
      ids[i * 4] = t & 255;
      ids[i * 4 + 1] = t >> 8;
      ids[i * 4 + 2] = p & 255;
      ids[i * 4 + 3] = p >> 8;
      const k = cells.kingdom[i]!;
      realm[i * 4] = k === NONE ? 255 : k;
      // Sea depth (land: 255).
      realm[i * 4 + 1] = b.water ? Math.min(254, e * 4) : 255;
      realm[i * 4 + 2] = t === NONE ? 0 : stateOf[t]!;
      realm[i * 4 + 3] = cells.river[i] ? 255 : 0;
    }
  }

  const palette = new Uint8Array(256 * 2 * 4);
  world.kingdoms.forEach((k, i) => {
    palette[i * 4] = (k.color >> 16) & 255;
    palette[i * 4 + 1] = (k.color >> 8) & 255;
    palette[i * 4 + 2] = k.color & 255;
    palette[i * 4 + 3] = 255;
  });
  STATE_CODES.forEach((s, i) => {
    const c = STATE_COLORS[s]!;
    const o = (256 + i) * 4;
    palette[o] = (c >> 16) & 255;
    palette[o + 1] = (c >> 8) & 255;
    palette[o + 2] = c & 255;
    palette[o + 3] = 255;
  });

  const labels: PlanetLabel[] = [];
  for (const c of world.continents) labels.push({ text: c.name.toUpperCase(), x: c.cx, y: c.cy, level: "continent", minZoom: 0, maxZoom: 2.2 });
  for (const k of world.kingdoms) {
    const centre = centroidOf(world, world.territories.filter((t) => t.kingdom === k.index).map((t) => [t.cx, t.cy, t.cells] as const));
    labels.push({ text: k.name, x: centre.x, y: centre.y, level: "kingdom", minZoom: 1.1, maxZoom: 9 });
  }
  for (const p of world.provinces) {
    const seat = world.territories[p.seat];
    if (seat) labels.push({ text: p.name, x: seat.cx, y: seat.cy + 1.2, level: "province", minZoom: 5, maxZoom: 18 });
  }
  for (const t of world.territories) labels.push({ text: t.name, x: t.cx, y: t.cy + 0.8, level: "territory", minZoom: 13, maxZoom: Infinity });

  const markers: PlanetMarker[] = [];
  const minZoomFor = [Infinity, 26, 16, 8, 3.5, 1.4, 0.5];
  for (const t of world.territories) {
    const s = t.settlements[0];
    if (!s) continue;
    const royal = s.seat === "royal";
    const minZoom = royal ? 0 : minZoomFor[s.tier]!;
    if (!Number.isFinite(minZoom)) continue;
    markers.push({ x: t.cx, y: t.cy, tier: s.tier, royal, minZoom, name: s.name });
  }
  return { width: W, height: H, color, ids, realm, palette, labels, markers, relief: height, biome, people, biomes: BIOMES.map((x) => ({ color: x.color, water: x.water, wood: WOOD[x.key] ?? 0, cold: COLD.has(x.key), rock: ROCK[x.key] ?? 0.05, shrub: SHRUB[x.key] ?? 0.1, herd: HERD[x.key] ?? 0 })), radiusKm: (world.totals.kmPerCell * W) / (2 * Math.PI) };
}

/** Mean position of points on a planet that wraps east–west. */
function centroidOf(world: World, points: (readonly [number, number, number])[]) {
  if (points.length === 0) return { x: 0, y: 0 };
  const W = world.width;
  const ref = points[0]![0];
  let sx = 0;
  let sy = 0;
  let n = 0;
  for (const [x, y, w] of points) {
    let ux = x;
    if (ux - ref > W / 2) ux -= W;
    else if (ref - ux > W / 2) ux += W;
    sx += ux * w;
    sy += y * w;
    n += w;
  }
  return { x: (((sx / n) % W) + W) % W, y: sy / n };
}

/** How wooded each biome's land is (the share of it under trees), seen from the ground. */
const WOOD: Record<string, number> = {
  forest: 0.55,
  jungle: 0.7,
  "enchanted-forest": 0.55,
  swamp: 0.25,
  hills: 0.12,
  tundra: 0.06,
  grassland: 0.05,
  moor: 0.04,
  riftland: 0.05,
  mountains: 0.05,
  snow: 0.03,
  coast: 0.03,
  steppe: 0.02,
  volcanic: 0.02,
};
/** Biomes whose trees are conifers. */
const COLD = new Set(["tundra", "snow", "mountains", "peaks", "moor"]);
/** How strewn with rocks and boulders each biome's land is (0–1). */
const ROCK: Record<string, number> = { mountains: 0.6, peaks: 0.7, hills: 0.35, volcanic: 0.5, ashlands: 0.3, riftland: 0.35, tundra: 0.25, snow: 0.15, desert: 0.2, steppe: 0.12, moor: 0.3, coast: 0.1, grassland: 0.06, forest: 0.08, "enchanted-forest": 0.08, jungle: 0.03, swamp: 0.02 };
/** How covered in shrubs and bushes (0–1). */
const SHRUB: Record<string, number> = { grassland: 0.25, steppe: 0.3, forest: 0.35, jungle: 0.6, swamp: 0.45, "enchanted-forest": 0.4, moor: 0.45, hills: 0.25, tundra: 0.15, coast: 0.15, desert: 0.04, snow: 0.03, mountains: 0.06, volcanic: 0.02, ashlands: 0.05, riftland: 0.15 };
/** The colour of the beasts that graze each biome (0: none): deer, sheep, reindeer, antelope. */
const HERD: Record<string, number> = { grassland: 0xe8e2d4, steppe: 0xb08a5a, forest: 0x8a5a36, "enchanted-forest": 0xd8d2f0, hills: 0xe8e2d4, moor: 0x6a5a4a, tundra: 0x9a8a78, snow: 0x9a8a78, desert: 0xc8a46a, coast: 0xe8e2d4, swamp: 0x5a4a3a, riftland: 0x7a6a9a };
