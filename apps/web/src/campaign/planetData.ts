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
  return { width: W, height: H, color, ids, realm, palette, labels, markers, relief: height };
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
