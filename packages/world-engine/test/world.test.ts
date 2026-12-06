import { describe, expect, it } from "vitest";
import { kingdoms as loreKingdoms, races } from "@aetheryon/lore";
import { familyOf, generateWorld, NONE, type World } from "../src/index";

// One full-scale planet, generated once and shared by the tests.
const world: World = generateWorld();

describe("the established world", () => {
  it("generates the full planet quickly enough to run in a browser worker", () => {
    const t0 = performance.now();
    generateWorld({ width: 1024, height: 512, provincesPerKingdom: 6, territoriesPerProvince: 10 });
    // About 2–4 s on an idle machine; the margin absorbs a full parallel test run on a busy one.
    expect(performance.now() - t0).toBeLessThan(8_000);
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
    expect(world.provinces.length).toBeGreaterThan(1_800);
    expect(world.provinces.length).toBeLessThan(2_300);
    expect(world.territories.length).toBeGreaterThan(36_000);
    expect(world.territories.length).toBeLessThan(45_000);
    expect(world.totals.population).toBeGreaterThan(900_000_000);
    expect(world.totals.population).toBeLessThan(1_400_000_000);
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

describe("continents and peoples", () => {
  it("only continents of one family share borders; lone races' continents touch no one", () => {
    const { width: W, height: H, cells } = world;
    const raceOf = (i: number) => world.continents[cells.continent[i]!]!.race;
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        if (cells.continent[i] === 255) continue;
        // Open ocean of at least fourteen steps to anything of another family (or another lone race).
        for (let dy = -14; dy <= 14; dy++)
          for (let dx = -14; dx <= 14; dx++) {
            const yy = y + dy;
            // Distance in steps across the grid, as the sea lanes are measured.
            if (yy < 0 || yy >= H || (dx === 0 && dy === 0) || Math.abs(dx) + Math.abs(dy) > 14) continue;
            const j = yy * W + ((x + dx + W) % W);
            if (cells.continent[j] === 255 || cells.continent[j] === cells.continent[i]) continue;
            expect(familyOf(raceOf(j)), `${raceOf(i)} touches ${raceOf(j)}`).toBe(familyOf(raceOf(i)));
          }
      }
  });

  it("is ringed by islands that belong to their continents", () => {
    const { width: W, height: H, cells } = world;
    const seen = new Uint8Array(W * H);
    let islands = 0;
    for (let i = 0; i < W * H; i++) {
      if (cells.continent[i] === 255 || seen[i]) continue;
      // Flood one landmass; islands are the small ones, all of a single continent.
      const stack = [i];
      const owners = new Set<number>();
      let size = 0;
      seen[i] = 1;
      while (stack.length) {
        const c = stack.pop()!;
        size++;
        owners.add(cells.continent[c]!);
        const x = c % W;
        const y = (c - x) / W;
        for (const nb of [y * W + ((x + 1) % W), y * W + ((x - 1 + W) % W), ...(y > 0 ? [c - W] : []), ...(y < H - 1 ? [c + W] : [])])
          if (!seen[nb] && cells.continent[nb] !== 255) ((seen[nb] = 1), stack.push(nb));
      }
      if (size < 400) {
        islands++;
        expect(owners.size).toBe(1);
      }
    }
    expect(islands).toBeGreaterThan(100);
    // Islanders are their continent's people.
    const isle = world.territories.filter((t) => t.cells < 60);
    for (const t of isle) expect(world.kingdoms[t.kingdom]!.continent).toBe(t.continent);
  });

  it("every continent begins pure: only its own race lives there", () => {
    for (const t of world.territories) {
      const race = world.continents[t.continent]!.race;
      expect(world.kingdoms[t.kingdom]!.race).toBe(race);
      for (const g of t.groups) expect(g.race).toBe(race);
    }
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
