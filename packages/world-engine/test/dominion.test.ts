import { describe, expect, it } from "vitest";
import {
  advanceSeason,
  assessFounding,
  assessInvasion,
  buildHarbour,
  campaignEvents,
  dominionOf,
  ensureDemography,
  foundEmpire,
  generateWorld,
  HARBOUR_COST,
  initialWorldState,
  invade,
  LANDING_PENALTY,
  NAVAL_RANGE,
  PASSAGE_COST,
  seaDistance,
  seaTargets,
  suggestIdentity,
  TITLES,
  VICTORY_TITLE,
  type EmpireState,
  type World,
} from "../src/index";

const world: World = generateWorld();
const win = () => 0;
const lose = () => 0.999999;

/** An empire founded on a coast (so it can build a harbour). */
function coastalEmpire(): EmpireState {
  const a = world.territories.map((t) => assessFounding(world, t.id)).find((x) => x.eligible && world.territories[x.territory]!.coastal)!;
  const r = foundEmpire(world, a.territory, suggestIdentity(world, a.territory));
  if (!r.ok) throw new Error("not founded");
  ensureDemography(world, r.empire);
  return r.empire;
}

describe("harbours and landings", () => {
  it("are built only on the empire's own coasts, for gold", () => {
    const e = coastalEmpire();
    e.treasury = 10_000;
    const r = buildHarbour(world, e, e.founding);
    expect(r.ok && r.empire.treasury).toBe(10_000 - HARBOUR_COST);
    const inland = world.territories.find((t) => !t.coastal)!.id;
    expect(buildHarbour(world, { ...e, territories: [...e.territories, inland] }, inland)).toMatchObject({ ok: false, reasons: [expect.stringContaining("coast")] });
    if (r.ok) expect(buildHarbour(world, r.empire, e.founding).ok).toBe(false);
  });

  it("let the army cross the sea to another continent, weaker and at a price", () => {
    const e = coastalEmpire();
    e.treasury = 1_000_000;
    e.realm!.army = 5_000;
    const r = buildHarbour(world, e, e.founding);
    if (!r.ok) throw new Error(r.reasons.join());
    const targets = seaTargets(world, r.empire);
    const home = world.territories[e.founding]!;
    expect(targets.size).toBeGreaterThan(0);
    for (const [id, s] of targets) {
      expect(world.territories[id]!.coastal).toBe(true);
      expect(s.distance).toBeLessThanOrEqual(NAVAL_RANGE);
      expect(seaDistance(world, home, world.territories[id]!)).toBeCloseTo(s.distance, -1);
    }
    // A coast across the sea, on another continent.
    const abroad = [...targets.keys()].find((id) => world.territories[id]!.continent !== home.continent)!;
    expect(abroad).toBeDefined();
    const a = assessInvasion(world, r.empire, abroad);
    expect(a.ok).toBe(true);
    expect(a.landing).toMatchObject({ harbour: e.founding, cost: 5_000 * PASSAGE_COST });
    expect(a.supply.penalty).toBe(LANDING_PENALTY);
    const landed = invade(world, r.empire, abroad, "garrison", win);
    if (!landed.ok) throw new Error(landed.reasons.join());
    if (landed.victory && !a.siege) expect(landed.empire.territories).toContain(abroad);
    // The passage is paid; a taken town adds its spoils.
    const spoils = landed.empire.territories.includes(abroad) ? Math.round(world.territories[abroad]!.population * 0.05) : 0;
    expect(landed.empire.treasury).toBe(r.empire.treasury - 5_000 * PASSAGE_COST + spoils);
  });
});

describe("the road to dominion", () => {
  it("measures the empire's share of the planet and its continents", () => {
    const e = coastalEmpire();
    const d = dominionOf(world, e);
    expect(d.territories).toBe(1);
    expect(d.footholds).toBe(1);
    expect(d.planet).toBeGreaterThan(0);
    expect(d.planet).toBeLessThan(0.001);
    expect(d.title).toBe(0);
  });

  it("grants titles as the empire grows, up to Sovereign of Aetheryon", () => {
    const e = coastalEmpire();
    // Every territory of the planet's twelve most populous kingdoms on each continent, until half the people.
    const total = world.territories.reduce((s, t) => s + t.population, 0);
    const sorted = [...world.territories].sort((a, b) => b.population - a.population);
    const picked = new Set<number>([e.founding]);
    for (const c of world.continents) picked.add(sorted.find((t) => t.continent === c.index)!.id);
    let sum = [...picked].reduce((s, id) => s + world.territories[id]!.population, 0);
    for (const t of sorted) {
      if (sum >= total / 2) break;
      if (!picked.has(t.id)) (picked.add(t.id), (sum += t.population));
    }
    const big = { ...e, territories: [...picked] };
    const d = dominionOf(world, big);
    expect(d.footholds).toBe(12);
    expect(d.planet).toBeGreaterThanOrEqual(0.5);
    expect(d.title).toBe(VICTORY_TITLE);
    expect(TITLES[VICTORY_TITLE]!.name).toBe("Sovereign of Aetheryon");
  });

  it("records titles and victory at the end of a season", () => {
    const e = coastalEmpire();
    const extra = world.territories.filter((t) => t.continent === world.territories[e.founding]!.continent && t.id !== e.founding).slice(0, 4).map((t) => t.id);
    const grown = structuredClone(e);
    grown.territories.push(...extra);
    const next = advanceSeason(world, grown, lose);
    expect(next.realm!.title).toBeGreaterThanOrEqual(1);
    expect(next.realm!.chronicle.some((c) => c.kind === "title")).toBe(true);
  });
});

describe("campaign events", () => {
  it("are rolled deterministically and touch the empire and the kingdoms", () => {
    const run = (roll: (k: string) => number) => {
      const e = coastalEmpire();
      const p = initialWorldState(world);
      return { events: campaignEvents(world, e, p, roll), e, p };
    };
    const quiet = run(lose);
    expect(quiet.events).toEqual([]);
    const busy = run(win);
    const kinds = busy.events.map((x) => x.kind);
    // A roll of 0 brings a harvest (not a plague), an omen, gold, a raid on the coast and a succession crisis.
    expect(kinds).toEqual(expect.arrayContaining(["harvest", "omen", "gold", "raid", "succession"]));
    expect(busy.e.realm!.chronicle[0]!.kind).toBe("event");
    expect(busy.p.events.some((x) => x.kind === "event")).toBe(true);
    expect(run(win).events).toEqual(busy.events);
  });

  it("raise a great coalition against an empire grown strong", () => {
    const e = coastalEmpire();
    const p = initialWorldState(world);
    e.realm!.humbled = ["a", "b"];
    const events = campaignEvents(world, e, p, lose);
    expect(events.map((x) => x.kind)).toContain("coalition");
    expect(e.realm!.coalition!.length).toBeGreaterThan(0);
    for (const k of e.realm!.coalition!) expect(e.realm!.wars).toContain(k);
    // Only once.
    expect(campaignEvents(world, e, p, lose).map((x) => x.kind)).not.toContain("coalition");
  });
});
