import { describe, expect, it } from "vitest";
import { civilizations, resources } from "../src/index";

describe("game config", () => {
  it("defines the foundational resources plus one racial resource per race", () => {
    expect(resources.filter((r) => !r.race)).toHaveLength(12);
    expect(resources.filter((r) => r.race)).toHaveLength(12);
    expect(resources.find((r) => r.id === "population")?.kind).toBe("capacity");
  });

  it("starts Valdoria with a Town Hall, five workers and two scouts", () => {
    const v = civilizations.valdoria!;
    expect(v.start.building).toBe("town-hall");
    expect(v.start.units).toEqual([
      { unit: "worker", count: 5 },
      { unit: "scout", count: 2 },
    ]);
  });
});

describe("Valdoria buildings", () => {
  const v = civilizations.valdoria!;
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
  const v = civilizations.valdoria!;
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
  const v = civilizations.valdoria!;
  it("defines five ages and a research tree spanning the first three", () => {
    expect(v.ages.map((a) => a.level)).toEqual([1, 2, 3, 4, 5]);
    expect(new Set(v.research.map((r) => r.age))).toEqual(new Set([1, 2, 3]));
    expect(new Set(v.research.map((r) => r.category)).size).toBe(6);
  });

  it("gives Valdoria exclusive buildings and a racial resource source", () => {
    const producers = v.buildings.filter((b) => b.tiers.some((t) => (t.produces["royal-influence"] ?? 0) > 0)).map((b) => b.id);
    expect(producers).toEqual(expect.arrayContaining(["basilica", "royal-court"]));
  });

  it("describes eight native creature species with strategic roles", () => {
    expect(v.creatures).toHaveLength(8);
    expect(v.creatures.some((c) => c.huntable)).toBe(true);
    expect(v.creatures.some((c) => c.temperament === "predator")).toBe(true);
    expect(v.creatures.some((c) => c.lairDeposit)).toBe(true);
  });
});
