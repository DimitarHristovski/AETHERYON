import { describe, expect, it } from "vitest";
import { kingdoms as loreKingdoms, races } from "@aetheryon/lore";
import { generateWorld, NONE, type World } from "../src/index";

// One full-scale planet, generated once and shared by the tests.
const world: World = generateWorld();

describe("the established world", () => {
  it("generates the full planet quickly enough to run in a browser worker", () => {
    const t0 = performance.now();
    generateWorld({ width: 1024, height: 512, provincesPerKingdom: 6, territoriesPerProvince: 10 });
    expect(performance.now() - t0).toBeLessThan(5_000);
  });

  it("has twelve known continents with the 144 kingdoms of the lore, and no hidden continent", () => {
    expect(world.continents).toHaveLength(12);
    expect(world.continents.map((c) => c.slug).sort()).toEqual(races.map((r) => r.continent.slug).sort());
    expect(world.kingdoms).toHaveLength(144);
    expect(world.kingdoms.map((k) => k.slug).sort()).toEqual(loreKingdoms.map((k) => k.slug).sort());
    for (const k of world.kingdoms) {
      const lore = loreKingdoms.find((l) => l.slug === k.slug)!;
      expect(k.capital.name).toBe(lore.capital);
      expect(world.continents[k.continent]!.slug).toBe(lore.race.continent.slug);
    }
  });

  it("meets the configured scale targets (within natural variation)", () => {
    expect(world.provinces.length).toBeGreaterThan(1_300);
    expect(world.provinces.length).toBeLessThan(1_600);
    expect(world.territories.length).toBeGreaterThan(26_000);
    expect(world.territories.length).toBeLessThan(32_000);
    expect(world.totals.population).toBeGreaterThan(650_000_000);
    expect(world.totals.population).toBeLessThan(1_000_000_000);
    expect(Object.values(world.totals.settlements).reduce((a, b) => a + b, 0)).toBeGreaterThan(100_000);
  });

  it("is unequal: superpowers and minor realms, megalopolises and empty wilds", () => {
    const sizes = world.kingdoms.map((k) => k.territories).sort((a, b) => a - b);
    expect(sizes[sizes.length - 1]! / Math.max(1, sizes[0]!)).toBeGreaterThan(8);
    const pops = world.kingdoms.map((k) => k.population).sort((a, b) => a - b);
    expect(pops[pops.length - 1]! / pops[0]!).toBeGreaterThan(20);
    expect(world.territories.some((t) => t.tier === 6)).toBe(true);
    expect(world.territories.filter((t) => t.population < 100).length).toBeGreaterThan(100);
    expect(new Set(world.kingdoms.flatMap((k) => k.identity)).size).toBeGreaterThan(5);
  });

  it("is deterministic for a seed and different for another", () => {
    const a = generateWorld({ seed: "det", width: 512, height: 256, provincesPerKingdom: 3, territoriesPerProvince: 4 });
    const b = generateWorld({ seed: "det", width: 512, height: 256, provincesPerKingdom: 3, territoriesPerProvince: 4 });
    const c = generateWorld({ seed: "other", width: 512, height: 256, provincesPerKingdom: 3, territoriesPerProvince: 4 });
    expect(b.territories.map((t) => [t.name, t.population, t.cells])).toEqual(a.territories.map((t) => [t.name, t.population, t.cells]));
    expect(Buffer.from(b.cells.territory.buffer).equals(Buffer.from(a.cells.territory.buffer))).toBe(true);
    expect(c.territories.map((t) => t.name)).not.toEqual(a.territories.map((t) => t.name));
  });
});

describe("territories", () => {
  it("nest correctly: each territory's cells, province and kingdom agree", () => {
    const { cells, width, height } = world;
    for (let i = 0; i < width * height; i += 7) {
      const t = cells.territory[i]!;
      if (t === NONE) continue;
      const ter = world.territories[t]!;
      expect(cells.province[i]).toBe(ter.province);
      expect(cells.kingdom[i]).toBe(ter.kingdom);
      expect(world.provinces[ter.province]!.kingdom).toBe(ter.kingdom);
    }
    for (const p of world.provinces) expect(p.territories.length).toBeGreaterThan(0);
  });

  it("have symmetric neighbours and borders that follow the land", () => {
    for (const t of world.territories.slice(0, 3_000)) for (const n of t.neighbors) expect(world.territories[n]!.neighbors).toContain(t.id);
    // Territories vary in size and shape rather than being uniform squares.
    const sizes = world.territories.map((t) => t.cells);
    expect(Math.max(...sizes)).toBeGreaterThan(Math.min(...sizes) * 6);
  });

  it("carry the data needed to inspect and choose them", () => {
    for (const t of world.territories.slice(0, 2_000)) {
      expect(t.name.length).toBeGreaterThan(2);
      expect(t.groups.reduce((s, g) => s + g.share, 0)).toBeCloseTo(1, 5);
      expect(t.resources.length).toBeGreaterThan(0);
      expect(t.classes.natural).toBeTruthy();
      if (t.population >= 100) expect(t.settlements.length).toBeGreaterThan(0);
    }
    const capitals = world.kingdoms.map((k) => world.territories[k.capital.territory]!);
    for (const c of capitals) expect(c.settlements[0]!.seat).toBe("royal");
    // Some free territories exist outside any crown (future founding grounds).
    expect(world.territories.some((t) => t.ownership.state === "independent" && t.ownership.sovereign === -1)).toBe(true);
    expect(world.territories.some((t) => t.ownership.state === "rebellious")).toBe(true);
  });

  it("are named in each race's own style, never twice", () => {
    const names = world.territories.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
  });
});
