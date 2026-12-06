import { describe, expect, it } from "vitest";
import {
  advanceSeason,
  appointGovernor,
  assessFounding,
  assessInvasion,
  buildDepot,
  DEPOT_COST,
  dismissGovernor,
  ensureDemography,
  foundEmpire,
  frontier,
  generateWorld,
  governorCandidates,
  invade,
  seasonForecast,
  seasonOfAdministration,
  setAutoAppoint,
  setOrders,
  suggestIdentity,
  supplyDistance,
  supplyPenalty,
  type EmpireState,
  type World,
} from "../src/index";

const world: World = generateWorld();
const win = () => 0;
const lose = () => 0.999999;

function empireAt(path = "independent", nth = 0): EmpireState {
  const a = world.territories.map((t) => assessFounding(world, t.id)).filter((x) => x.path === path)[nth]!;
  const r = foundEmpire(world, a.territory, suggestIdentity(world, a.territory));
  if (!r.ok) throw new Error("not founded");
  ensureDemography(world, r.empire);
  return r.empire;
}

describe("governors", () => {
  it("are drawn from the territory's own peoples, the same within a season", () => {
    const e = empireAt();
    const c = governorCandidates(world, e, e.founding);
    expect(c).toHaveLength(3);
    const peoples = new Set(world.territories[e.founding]!.groups.map((g) => g.kingdom));
    for (const g of c) {
      expect(peoples.has(g.kingdom)).toBe(true);
      expect(g.name).toMatch(/ of /);
      for (const k of [g.administration, g.martial, g.stewardship]) expect(k).toBeGreaterThanOrEqual(0);
      expect(g.salary).toBeGreaterThan(0);
    }
    expect(governorCandidates(world, e, e.founding)).toEqual(c);
  });

  it("make a territory richer when able, and cost their salary", () => {
    const e = empireAt();
    const before = seasonForecast(e);
    const best = governorCandidates(world, e, e.founding)
      .map((g, i) => ({ g, i }))
      .sort((a, b) => b.g.administration - a.g.administration)[0]!;
    const r = appointGovernor(world, e, e.founding, best.i);
    if (!r.ok) throw new Error(r.reasons.join());
    const after = seasonForecast(r.empire);
    expect(after.salaries).toBe(best.g.salary);
    if (best.g.administration > 0) expect(after.taxes).toBeGreaterThan(before.taxes);
    expect(dismissGovernor(r.empire, e.founding).ok).toBe(true);
    expect(appointGovernor(world, e, 999_999, 0).ok).toBe(false);
  });

  it("skim the taxes when disloyal, and may defect", () => {
    const e = empireAt();
    const r = appointGovernor(world, e, e.founding, 0);
    if (!r.ok) throw new Error(r.reasons.join());
    const honest = seasonForecast(r.empire);
    r.empire.realm!.governors![e.founding]!.loyalty = 5;
    const crooked = seasonForecast(r.empire);
    expect(crooked.taxes).toBeLessThan(honest.taxes);
    expect(crooked.embezzled).toBeGreaterThan(0);
    const next = structuredClone(r.empire);
    const report = seasonOfAdministration(world, next, win);
    expect(report.defected).toEqual([e.founding]);
    expect(next.realm!.governors![e.founding]).toBeUndefined();
  });

  it("fill vacancies in populous lands under standing orders", () => {
    const e = empireAt("contested");
    const on = setAutoAppoint(e, true);
    if (!on.ok) throw new Error();
    const after = advanceSeason(world, on.empire, lose);
    const populous = (after.realm!.demography![e.founding]?.population ?? 0) >= 2000;
    expect(!!after.realm!.governors?.[e.founding]).toBe(populous);
  });
});

describe("standing orders", () => {
  it("set a territory's aim, or a whole province's", () => {
    const e = empireAt();
    const taxes = setOrders(world, e, { territory: e.founding }, "taxes");
    if (!taxes.ok) throw new Error(taxes.reasons.join());
    expect(seasonForecast(taxes.empire).taxes).toBeGreaterThan(seasonForecast(e).taxes);
    const province = setOrders(world, e, { province: world.territories[e.founding]!.province }, "levy");
    expect(province.ok && province.empire.realm!.orders![e.founding]).toBe("levy");
    expect(setOrders(world, e, { territory: e.founding }, "conjure" as never).ok).toBe(false);
  });
});

describe("supply", () => {
  it("weakens an army that marches far from its depots and integrated land", () => {
    expect(supplyPenalty(1)).toBe(0);
    expect(supplyPenalty(3)).toBeCloseTo(0.2);
    expect(supplyPenalty(Infinity)).toBe(0.5);
    // Conquer a chain of territories without integrating them: the frontier drifts out of supply.
    let e = empireAt();
    e.realm!.army = 100_000;
    for (let i = 0; i < 3; i++) {
      const front = frontier(world, e).find((t) => !world.territories[e.founding]!.neighbors.includes(t) || i === 0)!;
      e.realm!.marches = 1;
      const r = invade(world, e, front, "garrison", win);
      if (!r.ok) throw new Error(r.reasons.join());
      e = r.empire;
    }
    const far = frontier(world, e).map((t) => ({ t, d: supplyDistance(world, e, t) })).sort((a, b) => b.d - a.d)[0]!;
    e.realm!.marches = 1;
    const a = assessInvasion(world, e, far.t);
    expect(a.supply.distance).toBe(far.d);
    expect(a.supply.penalty).toBe(supplyPenalty(far.d));
  });

  it("is extended by depots, which cost gold to build and keep", () => {
    const e = empireAt();
    e.treasury = 10_000;
    const r = buildDepot(world, e, e.founding);
    expect(r.ok && r.empire.treasury).toBe(10_000 - DEPOT_COST);
    expect(r.ok && seasonForecast(r.empire).depots).toBeGreaterThan(0);
    if (!r.ok) return;
    expect(buildDepot(world, r.empire, e.founding).ok).toBe(false);
    const outside = world.territories.find((t) => !e.territories.includes(t.id))!.id;
    expect(buildDepot(world, e, outside).ok).toBe(false);
  });

  it("feeds the army from the harvest; hunger thins it", () => {
    const e = structuredClone(empireAt());
    e.food = 0;
    e.realm!.army = 1_000_000;
    const report = seasonOfAdministration(world, e, lose);
    expect(report.starving).toBeGreaterThan(0);
    expect(e.realm!.army).toBe(1_000_000 - report.starving);
    expect(e.food).toBe(0);
  });
});
