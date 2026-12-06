import { describe, expect, it } from "vitest";
import { advanceSeason, assessFounding, assessInvasion, foundEmpire, frontier, generateWorld, invade, raiseTroops, seasonForecast, setHoldingPolicy, suggestIdentity, type EmpireState, type World } from "../src/index";

const world: World = generateWorld();
const all = world.territories.map((t) => assessFounding(world, t.id));
const win = () => 0;
const lose = () => 0.999999;

function empireAt(path: string, nth = 0): EmpireState {
  const a = all.filter((x) => x.path === path)[nth]!;
  const r = foundEmpire(world, a.territory, suggestIdentity(world, a.territory));
  if (!r.ok) throw new Error("not founded");
  return r.empire;
}

/** The frontier territory with the most people whose odds are at least `min`. */
function target(e: EmpireState, min = 0.5) {
  return frontier(world, e)
    .map((t) => assessInvasion(world, e, t))
    .filter((a) => a.ok && a.odds >= min)
    .sort((a, b) => world.territories[b.territory]!.population - world.territories[a.territory]!.population)[0]!;
}

describe("the empire's realm", () => {
  it("begins with an army of its recruits, its founding peoples as cultures, and the wars of its founding", () => {
    const e = empireAt("rebellion");
    expect(e.realm).toMatchObject({ season: 0, army: e.recruits, marches: 1, holdings: {} });
    const crown = world.kingdoms[world.territories[e.founding]!.kingdom]!.slug;
    expect(e.realm!.wars).toEqual([crown]);
    expect(e.realm!.cultures[0]).toBe([...e.peoples].sort((a, b) => b.count - a.count)[0]!.kingdom);
    expect(empireAt("independent").realm!.wars).toEqual([]);
  });

  it("can reach only the territories bordering it", () => {
    const e = empireAt("independent");
    const f = frontier(world, e);
    expect(f.length).toBeGreaterThan(0);
    for (const t of f) expect(world.territories[e.founding]!.neighbors).toContain(t);
    const far = world.territories.find((t) => !f.includes(t.id) && t.id !== e.founding)!;
    expect(assessInvasion(world, e, far.id)).toMatchObject({ ok: false, reasons: [expect.stringContaining("border")] });
  });

  it("judges an invasion by numbers: stronger armies have better odds", () => {
    const e = empireAt("independent");
    const a = target(e, 0);
    const strong = structuredClone(e);
    strong.realm!.army *= 10;
    expect(assessInvasion(world, strong, a.territory).odds).toBeGreaterThan(a.odds);
  });
});

describe("conquest", () => {
  it("keeps the conquered people and buildings under occupation, and declares war on a crown", () => {
    const e = empireAt("independent");
    e.realm!.army = 5000;
    const a = target(e);
    const t = world.territories[a.territory]!;
    const r = invade(world, e, a.territory, "integrate", win);
    if (!r.ok) throw new Error(r.reasons.join());
    expect(r.victory).toBe(true);
    const h = r.empire.realm!.holdings[a.territory]!;
    expect(h).toMatchObject({ status: "occupied", policy: "integrate", population: t.population });
    expect(h.peoples.reduce((s, g) => s + g.count, 0)).toBeGreaterThan(t.population * 0.95);
    expect(r.empire.territories).toContain(a.territory);
    expect(r.empire.population).toBe(e.population + t.population);
    expect(r.empire.realm!.marches).toBe(0);
    if (a.defender.kind === "crown") expect(r.empire.realm!.wars).toContain(a.defender.kingdom);
    // The original is untouched (pure rules).
    expect(e.territories).not.toContain(a.territory);
    // No second march in the same season.
    const next = frontier(world, r.empire)[0]!;
    expect(invade(world, r.empire, next, "integrate", win)).toMatchObject({ ok: false, reasons: [expect.stringContaining("marched")] });
  });

  it("costs soldiers and stability when the army is thrown back", () => {
    const e = empireAt("independent");
    const a = target(e, 0);
    const r = invade(world, e, a.territory, "integrate", lose);
    if (!r.ok) throw new Error(r.reasons.join());
    if (a.odds > 0.999) return; // an undefended territory cannot be lost
    expect(r.victory).toBe(false);
    expect(r.empire.realm!.army).toBe(e.realm!.army - a.losses.defeat);
    expect(r.empire.territories).not.toContain(a.territory);
  });

  it("integrates an occupied territory over seasons, and its peoples' cultures join the empire", () => {
    let e = empireAt("independent");
    e.realm!.army = 5000;
    e.treasury = 1_000_000;
    // A territory with a people the empire does not have yet, if there is one on the frontier.
    const a = target(e);
    const r = invade(world, e, a.territory, "integrate", win);
    if (!r.ok) throw new Error(r.reasons.join());
    e = r.empire;
    let seasons = 0;
    while (e.realm!.holdings[a.territory]?.status === "occupied" && seasons < 40) {
      e = advanceSeason(world, e, lose); // no revolts or counter-attacks
      seasons++;
    }
    const h = e.realm!.holdings[a.territory]!;
    expect(h.status).toBe("integrated");
    expect(seasons).toBeGreaterThan(2);
    for (const g of h.peoples) expect(e.peoples.some((p) => p.kingdom === g.kingdom && p.subrace === g.subrace)).toBe(true);
    const major = h.peoples.filter((g) => g.count / h.population >= 0.1).map((g) => g.kingdom);
    for (const k of major) expect(e.realm!.cultures).toContain(k);
    expect(e.realm!.chronicle[0]!.kind === "integration" || e.realm!.chronicle.some((c) => c.kind === "integration")).toBe(true);
  });

  it("garrisoned land never integrates; neglected land revolts", () => {
    let e = empireAt("independent");
    e.realm!.army = 5000;
    e.treasury = 1_000_000;
    const a = target(e);
    const r = invade(world, e, a.territory, "garrison", win);
    if (!r.ok) throw new Error(r.reasons.join());
    e = advanceSeason(world, advanceSeason(world, r.empire, lose), lose);
    expect(e.realm!.holdings[a.territory]).toMatchObject({ status: "occupied", progress: 0 });
    expect(setHoldingPolicy(e, a.territory, "integrate").ok).toBe(true);

    // Without an army to keep order, unrest climbs until the people rise (a certain roll).
    e.realm!.army = 0;
    e.realm!.holdings[a.territory]!.unrest = 95;
    const after = advanceSeason(world, e, win);
    expect(after.territories).not.toContain(a.territory);
    expect(after.realm!.chronicle[0]!.kind).toBe("revolt");
  });

  it("collects taxes, pays the army and raises recruits each season; gold hires soldiers", () => {
    const e = empireAt("contested");
    const f = seasonForecast(e);
    const next = advanceSeason(world, e, lose);
    expect(next.realm!.season).toBe(1);
    expect(next.treasury).toBe(e.treasury + f.taxes - f.upkeep - f.tribute - f.integration);
    expect(next.realm!.army).toBe(e.realm!.army + f.recruits);
    next.realm!.army = 0;
    next.treasury = 1000;
    const hired = raiseTroops(next, 3);
    expect(hired.ok && hired.empire.realm!.army).toBe(3);
    expect(hired.ok && hired.empire.treasury).toBe(1000 - 3 * 15);
    expect(raiseTroops(next, 1_000_000).ok).toBe(false);
  });
});
