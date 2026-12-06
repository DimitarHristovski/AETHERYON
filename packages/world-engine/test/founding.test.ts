import { describe, expect, it } from "vitest";
import { assessFounding, foundEmpire, generateWorld, suggestIdentity, supportFor, type World } from "../src/index";

const world: World = generateWorld();
const all = world.territories.map((t) => assessFounding(world, t.id));
const first = (path: string) => all.find((a) => a.path === path)!;

describe("where the empire may be founded", () => {
  it("allows every founding path somewhere, but only a minority of the planet", () => {
    const eligible = all.filter((a) => a.eligible);
    for (const p of ["settlement", "independent", "rebellion", "contested", "negotiated"]) expect(all.some((a) => a.path === p), p).toBe(true);
    expect(eligible.length).toBeGreaterThan(500);
    expect(eligible.length / all.length).toBeLessThan(0.3);
  });

  it("never allows a royal capital, a province seat ceded by a crown, or a city by negotiation", () => {
    for (const k of world.kingdoms) expect(all[k.capital.territory]!.eligible).toBe(false);
    for (const a of all.filter((x) => x.path === "negotiated")) {
      const t = world.territories[a.territory]!;
      expect(t.tier).toBeLessThanOrEqual(2);
      expect(world.provinces[t.province]!.seat).not.toBe(t.id);
      expect(t.classes.military).toBeNull();
    }
  });

  it("explains every decision, and lists supporters, risks, defences and connections", () => {
    for (const a of all.slice(0, 3000)) {
      expect(a.reasons.length).toBeGreaterThan(0);
      expect(a.defences.length).toBeGreaterThan(0);
      expect(a.connections.length).toBeGreaterThan(0);
      expect(a.supporterGroups.reduce((s, g) => s + g.count, 0)).toBeGreaterThanOrEqual(a.supporters - a.supporterGroups.length);
    }
    expect(first("rebellion").risks.join(" ")).toContain("rebels");
    expect(first("negotiated").risks.join(" ")).toContain("tribute");
    // Empty land: supporters arrive with him.
    expect(first("settlement").supporters).toBeGreaterThan(0);
  });

  it("does not decide support by ancestry", () => {
    // Two territories alike in every circumstance but people get the same base support; only the
    // community's temper (a per-territory seed) separates them, never a race.
    const t = world.territories.find((x) => x.population > 1000 && x.ownership.state === "integrated")!;
    const swapped = { ...t, groups: t.groups.map((g) => ({ ...g, race: "orcs", subrace: "Green Orcs", kingdom: "grom-kar" })) };
    expect(supportFor(world, swapped)).toBe(supportFor(world, t));
  });
});

describe("founding the empire", () => {
  it("starts with the territory's people, buildings and resources, shaped by the chosen policies", () => {
    const a = first("independent");
    const id = suggestIdentity(world, a.territory);
    const calm = foundEmpire(world, a.territory, { ...id, government: "divine-autocracy", policies: { ...id.policies, cultural: "imperial-unity" } });
    const open = foundEmpire(world, a.territory, { ...id, government: "council-of-peoples", policies: { ...id.policies, cultural: "pluralism" } });
    expect(calm.ok && open.ok).toBe(true);
    if (!calm.ok || !open.ok) return;
    const t = world.territories[a.territory]!;
    expect(calm.empire.population).toBe(t.population);
    expect(calm.empire.buildings).toEqual(t.buildings);
    expect(calm.empire.territories).toEqual([t.id]);
    expect(calm.empire.stability).toBeGreaterThan(open.empire.stability);
    expect(open.empire.loyalty).toBeGreaterThan(calm.empire.loyalty);
    expect(open.empire.appeal).toBeGreaterThan(calm.empire.appeal);
    // A levy raises more recruits than a defensive doctrine.
    const levy = foundEmpire(world, a.territory, { ...id, policies: { ...id.policies, military: "levy" } });
    expect(levy.ok && levy.empire.recruits).toBeGreaterThan(calm.empire.recruits);
  });

  it("owes tribute only when a crown ceded the land", () => {
    const n = first("negotiated");
    const r = foundEmpire(world, n.territory, suggestIdentity(world, n.territory));
    expect(r.ok && r.empire.tribute).toBeGreaterThan(0);
    const s = first("settlement");
    const q = foundEmpire(world, s.territory, suggestIdentity(world, s.territory));
    expect(q.ok && q.empire.tribute).toBe(0);
  });

  it("refuses ineligible land and invalid identities, with reasons", () => {
    const capital = world.kingdoms[3]!.capital.territory;
    expect(foundEmpire(world, capital, suggestIdentity(world, capital))).toMatchObject({ ok: false, reasons: [expect.stringContaining("capital")] });
    const t = first("settlement").territory;
    const bad = foundEmpire(world, t, { ...suggestIdentity(world, t), name: "", colors: { primary: "purple", secondary: "#000000" } });
    expect(bad.ok).toBe(false);
    expect(foundEmpire(world, 999_999, suggestIdentity(world, t))).toMatchObject({ ok: false });
  });
});

describe("opening the capital", () => {
  it("raises the territory's town in its peoples' styles, the same every time", async () => {
    const { settlementPlan } = await import("../src/index");
    const { GameSession } = await import("@aetheryon/simulation");
    const a = all.find((x) => x.path === "negotiated" && x.supporterGroups.length > 1)!;
    const r = foundEmpire(world, a.territory, suggestIdentity(world, a.territory));
    if (!r.ok) throw new Error("not founded");
    const plan = settlementPlan(world, r.empire, a.territory);
    expect(plan.cultures[0]).toBe([...r.empire.peoples].sort((x, y) => y.count - x.count)[0]!.kingdom);
    expect(plan.setup).toEqual(settlementPlan(world, r.empire, a.territory).setup);
    expect(plan.setup.map.climate).toBe(world.territories[a.territory]!.climate);
    const g = new GameSession(plan.setup);
    expect(g.players[0]!.cultures).toEqual(plan.cultures);
    const standing = g.world.query().map((e) => g.describe(e)).filter((d) => d?.category === "building");
    expect(standing.length).toBeGreaterThan(3);
    expect(plan.peoplePerWorker).toBeGreaterThan(0);
  });
});

describe("threats to the capital", () => {
  it("come from the crown it rebelled against, or outlaws for a ceded frontier", async () => {
    const { settlementPlan, threatFor } = await import("../src/index");
    const reb = all.find((x) => x.path === "rebellion")!;
    const r = foundEmpire(world, reb.territory, suggestIdentity(world, reb.territory));
    if (!r.ok) throw new Error("not founded");
    const t = world.territories[reb.territory]!;
    const threat = threatFor(world, r.empire, t)!;
    expect(threat).toMatchObject({ kind: "crown", kingdom: world.kingdoms[t.kingdom]!.slug });
    expect(threat.waves).toBe({ low: 2, moderate: 3, high: 4, severe: 5 }[reb.risk]);
    const plan = settlementPlan(world, r.empire, reb.territory);
    expect(plan.setup.players[1]).toMatchObject({ kingdom: threat.kingdom, external: true });
    expect(plan.setup.invasions).toHaveLength(threat.waves);
    // Later waves are larger.
    const size = (i: number) => plan.setup.invasions![i]!.units.reduce((n, u) => n + u.count, 0);
    expect(size(threat.waves - 1)).toBeGreaterThan(size(0));

    const neg = all.find((x) => x.path === "negotiated")!;
    const n = foundEmpire(world, neg.territory, suggestIdentity(world, neg.territory));
    if (!n.ok) throw new Error("not founded");
    const nt = threatFor(world, n.empire, world.territories[neg.territory]!);
    expect(nt?.kind === "outlaws" || nt?.reason.includes("border")).toBe(true);
  });
});

describe("any territory on the ground", () => {
  it("is raised from its own data: played in the empire, watched elsewhere, the same every time", async () => {
    const { groundPlan } = await import("../src/index");
    const { GameSession } = await import("@aetheryon/simulation");
    const t = world.territories.find((x) => x.tier === 3)!;
    const play = groundPlan(world, t.id, "play");
    expect(groundPlan(world, t.id, "play")).toEqual(play);
    expect(play.players[0]).toMatchObject({ controller: "human", kingdom: [...t.groups].sort((a, b) => b.share - a.share)[0]!.kingdom });
    expect(play.ai).toEqual({ enabled: false });
    const watch = groundPlan(world, t.id, "watch", (t.kingdom + 1) % world.kingdoms.length);
    expect(watch.players[0]).toMatchObject({ controller: "ai", kingdom: world.kingdoms[(t.kingdom + 1) % world.kingdoms.length]!.slug });
    expect(watch.ai).toEqual({ enabled: true });
    // The town stands, its people work, and the land's creatures roam.
    const g = new GameSession(play);
    g.runTicks(100);
    const kinds = g.world.query().map((e) => g.describe(e)?.category);
    expect(kinds.filter((k) => k === "building").length).toBeGreaterThan(3);
    expect(kinds.filter((k) => k === "unit").length).toBeGreaterThan(3);
    expect(kinds.filter((k) => k === "creature").length).toBeGreaterThan(0);
    expect(g.players[0]!.defeated).toBe(false);
    // Even empty wilderness can be visited.
    const wild = world.territories.find((x) => x.population < 50)!;
    expect(new GameSession(groundPlan(world, wild.id, "watch")).players[0]!.defeated).toBe(false);
  });

  it("lies in the biomes the world map has there: a snowfield's ground is snow", async () => {
    const { groundPlan, groundBiomes } = await import("../src/index");
    const { GameSession } = await import("@aetheryon/simulation");
    const cold = world.territories.find((x) => x.biome === "snow" && x.population >= 100)!;
    expect(groundBiomes(cold)[0]).toMatchObject({ terrain: "snow" });
    const plan = groundPlan(world, cold.id, "watch");
    expect(plan.map.biomes).toEqual(groundBiomes(cold));
    const m = new GameSession(plan).map;
    let snow = 0;
    let land = 0;
    for (let i = 0; i < m.size; i++) {
      // Terrain ids: 0–2 are ocean, lake and river; 11 and 12 snow and ice.
      const k = m.terrain[i]!;
      if (k <= 2) continue;
      land++;
      if (k === 11 || k === 12) snow++;
    }
    expect(snow / land).toBeGreaterThan(0.4);
  });
});
