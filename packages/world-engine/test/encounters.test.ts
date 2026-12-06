import { describe, expect, it } from "vitest";
import {
  assessFounding,
  boonName,
  CAMPAIGN_BOONS,
  ensureDemography,
  foundEmpire,
  generateWorld,
  pendingEncounters,
  pendingReactions,
  resolveEncounters,
  sanctuaryBoon,
  seasonForecast,
  suggestIdentity,
  type EmpireState,
  type World,
} from "../src/index";

const world: World = generateWorld();
const win = () => 0;

function empireWith(specials: string[]): EmpireState {
  const a = world.territories.map((t) => assessFounding(world, t.id)).find((x) => x.path === "independent")!;
  const r = foundEmpire(world, a.territory, suggestIdentity(world, a.territory));
  if (!r.ok) throw new Error("not founded");
  // As if the empire had come to hold one territory of each kind.
  for (const s of specials) r.empire.territories.push(world.territories.find((t) => t.classes.special === s && t.population > 1000)!.id);
  ensureDemography(world, r.empire);
  return r.empire;
}

describe("rare encounters", () => {
  it("wait in the empire's lands that hold something old or strange, and happen once", () => {
    const e = empireWith(["Ancient ruins", "Sacred lands", "Ancient battlefield"]);
    const pending = pendingEncounters(world, e).map((x) => x.kind).sort();
    expect(pending).toEqual(expect.arrayContaining(["battlefield", "pilgrims", "relics"]));
    const before = { treasury: e.treasury, army: e.realm!.army, stability: e.stability };
    const met = resolveEncounters(world, e, win);
    expect(met.length).toBe(pending.length);
    expect(e.treasury).toBeGreaterThan(before.treasury);
    expect(e.realm!.army).toBeGreaterThan(before.army);
    expect(e.stability).toBeGreaterThanOrEqual(before.stability);
    expect(e.realm!.chronicle.filter((c) => c.kind === "event").length).toBeGreaterThanOrEqual(met.length);
    expect(pendingEncounters(world, e)).toEqual([]);
    expect(resolveEncounters(world, e, win)).toEqual([]);
  });

  it("guardians, anomalies and forbidden lands cost the empire", () => {
    const e = empireWith(["Legendary creature habitat", "Forbidden region"]);
    const army = e.realm!.army;
    const met = resolveEncounters(world, e, () => 0.9);
    expect(met.map((m) => m.kind).sort()).toEqual(["forbidden", "guardian"]);
    expect(e.realm!.army).toBeLessThan(army);
    expect(met.find((m) => m.kind === "guardian")!.text).toMatch(/Colossus|Wyrm|Roc|Watcher/);
  });

  it("give a sanctuary's boon, always the same one, with its public name and effect", () => {
    const e = empireWith(["Ancient sanctuary"]);
    const id = e.territories[e.territories.length - 1]!;
    const [met] = resolveEncounters(world, e, win).filter((m) => m.kind === "sanctuary");
    expect(met!.boon).toBe(sanctuaryBoon(id));
    expect(e.realm!.boons).toEqual([sanctuaryBoon(id)]);
    expect(met!.text).toContain(boonName(sanctuaryBoon(id)));
    expect(CAMPAIGN_BOONS).toHaveLength(12);
  });

  it("make boons count across the empire", () => {
    const e = empireWith([]);
    e.realm!.army = 200;
    const plain = seasonForecast(e);
    e.realm!.boons = [5, 11];
    const blessed = seasonForecast(e);
    expect(blessed.taxes).toBeGreaterThan(plain.taxes);
    expect(blessed.foodNeeded).toBe(150);
  });
});

describe("the heavens' answer", () => {
  it("comes only after a sanctuary has been found, once for each great title", () => {
    const e = empireWith([]);
    e.realm!.title = 4;
    expect(pendingReactions(e)).toEqual([]);
    e.realm!.encounters = { 1: { kind: "sanctuary", season: 0 } };
    expect(pendingReactions(e)).toEqual([3, 4]);
    e.realm!.reactions = [3];
    expect(pendingReactions(e)).toEqual([4]);
  });
});
