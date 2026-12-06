import { describe, expect, it } from "vitest";
import { TERRAINS } from "@aetheryon/terrain-engine";
import { countAround, generateMap, MAP_SIZES, START_MINIMUMS, START_RADIUS, validateMap, walkableComponents } from "../src/index";

describe("map generation", () => {
  it("is reproducible from a seed", () => {
    const a = generateMap({ seed: "valdoria", size: 128 });
    const b = generateMap({ seed: "valdoria", size: 128 });
    expect(a.map.checksum()).toBe(b.map.checksum());
    expect(a.starts).toEqual(b.starts);
  });

  it("produces different maps for different seeds", () => {
    expect(generateMap({ seed: "one" }).map.checksum()).not.toBe(generateMap({ seed: "two" }).map.checksum());
  });

  it.each([MAP_SIZES.outpost, MAP_SIZES.village, MAP_SIZES.town, MAP_SIZES.city])(
    "produces playable %i×%i maps across many seeds",
    (size) => {
      for (let s = 0; s < (size >= 256 ? 4 : 12); s++) {
        const g = generateMap({ seed: `seed-${s}`, size, players: size >= 64 ? 2 : 1 });
        expect(validateMap(g.map, g.starts, g.config)).toEqual([]);
      }
    },
    60_000,
  );

  it("places starts far apart on one connected landmass with guaranteed resources", () => {
    const g = generateMap({ seed: "frontier", size: 128, players: 2 });
    const { comp } = walkableComponents(g.map);
    const [p, ai] = g.starts;
    expect(comp[g.map.idx(p!.x, p!.y)]).toBe(comp[g.map.idx(ai!.x, ai!.y)]);
    expect(Math.hypot(p!.x - ai!.x, p!.y - ai!.y)).toBeGreaterThanOrEqual(128 * 0.4);
    for (const s of g.starts) {
      const r = countAround(g.map, s.x + 2, s.y + 2, START_RADIUS);
      expect(r.wood).toBeGreaterThanOrEqual(START_MINIMUMS.wood);
      expect(r.stone).toBeGreaterThanOrEqual(START_MINIMUMS.stone);
    }
  });

  it("generates varied terrain and climates change the mix", () => {
    const count = (climate: "temperate" | "cold" | "arid") => {
      const g = generateMap({ seed: "climate", size: 128, climate });
      const c = new Map<string, number>();
      for (let i = 0; i < g.map.size; i++) {
        const k = TERRAINS[g.map.terrain[i]!]!.key;
        c.set(k, (c.get(k) ?? 0) + 1);
      }
      return c;
    };
    const temperate = count("temperate");
    expect(temperate.size).toBeGreaterThanOrEqual(5);
    expect((count("cold").get("snow") ?? 0)).toBeGreaterThan(temperate.get("snow") ?? 0);
    expect((count("arid").get("desert") ?? 0)).toBeGreaterThan(temperate.get("desert") ?? 0);
  });

  // A regression guard, not a benchmark: generous enough to pass while every package's tests run in parallel.
  it("generates a 512×512 regional map in reasonable time", () => {
    const t0 = performance.now();
    const g = generateMap({ seed: "region", size: 512 });
    expect(validateMap(g.map, g.starts, g.config)).toEqual([]);
    expect(performance.now() - t0).toBeLessThan(20_000);
  }, 60_000);

  it("covers the land in the world's biomes when given them, and stays as before without", () => {
    const share = (g: ReturnType<typeof generateMap>, keys: string[]) => {
      let n = 0;
      let land = 0;
      for (let i = 0; i < g.map.size; i++) {
        const t = TERRAINS[g.map.terrain[i]!]!;
        if (t.water) continue;
        land++;
        if (keys.includes(t.key)) n++;
      }
      return n / land;
    };
    const plain = generateMap({ seed: "bramvale", size: 128 });
    expect(generateMap({ seed: "bramvale", size: 128, biomes: undefined }).map.checksum()).toBe(plain.map.checksum());
    // A snowfield is snow even where the climate alone would not make it so.
    const snowfield = generateMap({ seed: "bramvale", size: 128, biomes: [{ terrain: "snow", share: 1 }] });
    expect(validateMap(snowfield.map, snowfield.starts, snowfield.config)).toEqual([]);
    expect(share(snowfield, ["snow", "ice"])).toBeGreaterThan(0.5);
    expect(share(snowfield, ["snow", "ice"])).toBeGreaterThan(share(plain, ["snow", "ice"]) + 0.2);
    const desert = generateMap({ seed: "dunes", size: 128, climate: "arid", biomes: [{ terrain: "desert", share: 0.7 }, { terrain: "grassland", share: 0.3 }] });
    expect(validateMap(desert.map, desert.starts, desert.config)).toEqual([]);
    expect(share(desert, ["desert"])).toBeGreaterThan(0.35);
    // Mixed biomes each take land.
    const mixed = generateMap({ seed: "border", size: 128, biomes: [{ terrain: "snow", share: 0.5 }, { terrain: "forest", share: 0.5 }] });
    expect(share(mixed, ["snow"])).toBeGreaterThan(0.1);
    expect(share(mixed, ["forest"])).toBeGreaterThan(0.1);
  }, 60_000);
});
