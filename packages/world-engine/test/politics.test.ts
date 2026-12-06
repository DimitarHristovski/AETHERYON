import { describe, expect, it } from "vitest";
import { hashString } from "@aetheryon/game-engine";
import { advanceWorld, assessFounding, assessInvasion, controllerOf, foundEmpire, frontier, generatedController, generateWorld, initialWorldState, suggestIdentity, type World, type WorldState } from "../src/index";

const world: World = generateWorld();
const dice = (salt: string) => (key: string) => (hashString(`${salt}/${key}`) % 1_000_003) / 1_000_003;

function run(seasons: number, salt = "politics", empire: number[] = []): WorldState {
  let s = initialWorldState(world);
  for (let i = 0; i < seasons; i++) s = advanceWorld(world, s, dice(salt), empire);
  return s;
}
const later = run(30);

describe("the living world", () => {
  it("starts as generated: no border moved, every kingdom at its own strength", () => {
    const s = initialWorldState(world);
    expect(s.owners).toEqual({});
    expect(s.kingdoms[5]).toEqual({ treasury: world.kingdoms[5]!.wealth, army: world.kingdoms[5]!.army.standing, stability: world.kingdoms[5]!.stability, exhaustion: 0 });
    for (const t of world.territories.slice(0, 500)) expect(controllerOf(world, s, t.id)).toBe(generatedController(t));
  });

  it("is deterministic for the same dice and different for others", () => {
    expect(run(8)).toEqual(run(8));
    expect(run(8, "other").events).not.toEqual(run(8).events);
  });

  it("trades only between neighbours at peace, a few routes each", () => {
    expect(later.trade.length).toBeGreaterThan(50);
    const perKingdom = new Map<number, number>();
    for (const r of later.trade) {
      expect(r.value).toBeGreaterThan(0);
      expect(later.wars.some((w) => (w.attacker === r.a && w.defender === r.b) || (w.attacker === r.b && w.defender === r.a))).toBe(false);
      // The two realms touch somewhere on the territory graph.
      const touches = world.territories.some((t) => controllerOf(world, later, t.id) === r.a && t.neighbors.some((n) => controllerOf(world, later, n) === r.b));
      expect(touches).toBe(true);
      for (const k of [r.a, r.b]) perKingdom.set(k, (perKingdom.get(k) ?? 0) + 1);
    }
    expect(Math.max(...perKingdom.values())).toBeLessThanOrEqual(4);
  });

  it("goes to war, moves borders and makes peace", () => {
    const kinds = new Set(later.events.map((e) => e.kind));
    expect(kinds.has("war")).toBe(true);
    expect(kinds.has("conquest")).toBe(true);
    expect(Object.keys(later.owners).length).toBeGreaterThan(50);
    // Every recorded change really differs from the generated world, and conquests are of neighbours.
    for (const [t, k] of Object.entries(later.owners)) expect(k).not.toBe(generatedController(world.territories[Number(t)]!));
    for (const w of later.wars) {
      expect(w.attacker).not.toBe(w.defender);
      for (const t of w.taken) expect(controllerOf(world, later, t)).toBe(w.attacker);
    }
    const sixty = run(60);
    expect(sixty.events.some((e) => e.kind === "peace" || e.kind === "capitulation")).toBe(true);
    expect(sixty.wars.length).toBeLessThanOrEqual(14);
  });

  it("keeps armies near what each realm can field", () => {
    for (let k = 0; k < world.kingdoms.length; k++) {
      const base = world.kingdoms[k]!.army.standing;
      expect(later.kingdoms[k]!.army).toBeLessThan(base * 1.6 + 100);
      expect(later.kingdoms[k]!.stability).toBeGreaterThanOrEqual(0);
    }
  });

  it("never takes the player empire's land, and the empire meets whoever holds its frontier now", () => {
    const a = world.territories.map((t) => assessFounding(world, t.id)).find((x) => x.path === "independent")!;
    const r = foundEmpire(world, a.territory, suggestIdentity(world, a.territory));
    if (!r.ok) throw new Error("not founded");
    const mine = run(30, "politics", r.empire.territories);
    for (const t of r.empire.territories) expect(t in mine.owners).toBe(false);

    // Hand a frontier territory to another kingdom: the invasion now faces that kingdom.
    const target = frontier(world, r.empire).find((t) => generatedController(world.territories[t]!) >= 0)!;
    const before = assessInvasion(world, r.empire, target, initialWorldState(world));
    const other = (generatedController(world.territories[target]!) + 1) % world.kingdoms.length;
    const moved = initialWorldState(world);
    moved.owners[target] = other;
    const after = assessInvasion(world, r.empire, target, moved);
    expect(before.defender.kingdom).toBe(world.kingdoms[generatedController(world.territories[target]!)]!.slug);
    expect(after.defender.kingdom).toBe(world.kingdoms[other]!.slug);
    // A rising revolt leaves it to rebels.
    moved.owners[target] = -1;
    expect(assessInvasion(world, r.empire, target, moved).defender.kind).toBe("rebels");
  });
});
