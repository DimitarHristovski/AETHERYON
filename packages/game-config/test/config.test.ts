import { describe, expect, it } from "vitest";
import { creatureRegistry, ecosystemFor, ecosystems, getCivilization, playableKingdoms, playableRaces, raceCivilizations, resources } from "../src/index";

describe("game config", () => {
  it("defines the foundational resources plus one racial resource per race", () => {
    expect(resources.filter((r) => !r.race)).toHaveLength(12);
    expect(resources.filter((r) => r.race)).toHaveLength(12);
    expect(resources.find((r) => r.id === "population")?.kind).toBe("capacity");
  });

  it("starts Valdoria with a Town Hall, five workers and two scouts", () => {
    const v = getCivilization("valdoria")!;
    expect(v.start.building).toBe("town-hall");
    expect(v.start.units).toEqual([
      { unit: "worker", count: 5 },
      { unit: "scout", count: 2 },
    ]);
  });
});

describe("Valdoria buildings", () => {
  const v = getCivilization("valdoria")!;
  it("defines buildable structures with 1–5 visibly distinct tiers", () => {
    expect(v.buildings.filter((b) => b.buildable).length).toBeGreaterThanOrEqual(9);
    for (const b of v.buildings) {
      expect(new Set(b.tiers.map((t) => t.visual)).size).toBe(b.tiers.length);
      expect(b.tiers.length).toBeLessThanOrEqual(5);
    }
  });

  it("keeps the Town Hall unique and out of the build menu", () => {
    const th = v.buildings.find((b) => b.id === "town-hall")!;
    expect(th.unique).toBe(true);
    expect(th.buildable).toBe(false);
  });
});

describe("Valdoria military", () => {
  const v = getCivilization("valdoria")!;
  it("covers the twelve foundational military roles", () => {
    const roles = new Set(v.units.map((u) => u.role));
    for (const r of ["light-infantry", "heavy-infantry", "shield-guardian", "spearman", "archer", "cavalry", "scout", "assassin", "battle-mage", "healer", "royal-guard", "legendary"]) {
      expect(roles).toContain(r);
    }
  });

  it("trains every military unit somewhere", () => {
    const trained = new Set(v.buildings.flatMap((b) => b.trains));
    for (const u of v.units) if (u.role !== "scout") expect(trained).toContain(u.id);
  });
});

describe("Valdoria civilization systems", () => {
  const v = getCivilization("valdoria")!;
  it("defines five ages and a research tree spanning the first three", () => {
    expect(v.ages.map((a) => a.level)).toEqual([1, 2, 3, 4, 5]);
    expect(new Set(v.research.map((r) => r.age))).toEqual(new Set([1, 2, 3]));
    expect(new Set(v.research.map((r) => r.category)).size).toBe(6);
  });

  it("gives Valdoria exclusive buildings and a racial resource source", () => {
    const producers = v.buildings.filter((b) => b.tiers.some((t) => (t.produces["royal-influence"] ?? 0) > 0)).map((b) => b.id);
    expect(producers).toEqual(expect.arrayContaining(["basilica", "royal-court"]));
  });

  it("has eight native creature species in its homeland: the temperate fauna and the sacred griffin", () => {
    const fauna = [...ecosystemFor("temperate").creatures, v.sacredCreature!];
    expect(fauna).toHaveLength(8);
    expect(v.sacredCreature!.id).toBe("golden-griffin");
  });
});

describe("world expansion: twelve races, 144 kingdoms", () => {
  it("makes every kingdom of every race playable", () => {
    expect(playableRaces).toHaveLength(12);
    expect(playableKingdoms).toHaveLength(144);
    for (const k of playableKingdoms) {
      const civ = getCivilization(k.slug)!;
      expect(civ.kingdom).toBe(k.slug);
      expect(civ.race).toBe(k.race);
      expect(civ.traits.map((t) => t.source)).toEqual(expect.arrayContaining(["race", "homeland"]));
    }
  });

  it("gives each race its own names, racial resource and sacred creature", () => {
    const capitals = new Set<string>();
    const resourcesUsed = new Set<string>();
    for (const race of playableRaces) {
      const civ = getCivilization(race.kingdoms[0]!.slug)!;
      capitals.add(civ.buildings.find((b) => b.id === "town-hall")!.name);
      resourcesUsed.add(civ.racialResource);
      expect(civ.sacredCreature!.sacredTo).toBe(race.slug);
      // The racial resource is produced and needed for the later ages.
      expect(civ.buildings.some((b) => b.tiers.some((t) => (t.produces[civ.racialResource] ?? 0) > 0))).toBe(true);
      expect(civ.ages[2]!.requires.resources[civ.racialResource]).toBeGreaterThan(0);
    }
    expect(capitals.size).toBe(12);
    expect(resourcesUsed.size).toBe(12);
  });

  it("keeps building and unit roles identical across races, so rules and AI apply to all", () => {
    const base = getCivilization("valdoria")!;
    for (const race of Object.keys(raceCivilizations)) {
      const civ = getCivilization(playableKingdoms.find((k) => k.race === race)!.slug)!;
      expect(civ.buildings.map((b) => b.id)).toEqual(base.buildings.map((b) => b.id));
      expect(civ.units.map((u) => [u.id, u.role])).toEqual(base.units.map((u) => [u.id, u.role]));
    }
  });

  it("derives a homeland trait from each kingdom's lore terrain", () => {
    const mountain = getCivilization("khazrund")!; // Mountain Dwarves
    expect(mountain.traits.find((t) => t.source === "homeland")!.name).toBe("Mountain Born");
    const nordheim = getCivilization("nordheim")!; // Northern Humans
    expect(nordheim.traits.find((t) => t.source === "homeland")!.name).toBe("Children of the Frost");
    expect(nordheim.buildings.find((b) => b.id === "town-hall")!.name).toBe("Keep");
    expect(nordheim.units[0]!.assetKey).toBe("humans/northern-humans/units/worker");
  });

  it("defines five climate ecosystems with game, predators and a lair guardian", () => {
    expect(ecosystems.map((e) => e.climate).sort()).toEqual(["arid", "cold", "temperate", "tropical", "volcanic"]);
    for (const e of ecosystems) {
      expect(e.creatures.some((c) => c.huntable)).toBe(true);
      expect(e.creatures.some((c) => c.temperament === "predator")).toBe(true);
      expect(e.creatures.some((c) => c.lairDeposit)).toBe(true);
    }
    expect(creatureRegistry.size).toBe(ecosystems.reduce((n, e) => n + e.creatures.length, 0) + 12 + 4);
  });
});
