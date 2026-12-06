import { describe, expect, it } from "vitest";
import {
  advanceSeason,
  assessFounding,
  demographicsOf,
  districtsOf,
  ensureDemography,
  foundEmpire,
  generateWorld,
  initialWorldState,
  invade,
  isSiege,
  seasonOfPeople,
  suggestIdentity,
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
  return r.empire;
}

describe("the people of a territory", () => {
  it("has ages, livelihoods and health that add up", () => {
    for (const t of world.territories.filter((x) => x.population > 1000).slice(0, 300)) {
      const d = demographicsOf(world, t);
      expect(d.ages.children + d.ages.adults + d.ages.elders).toBe(t.population);
      expect(Object.values(d.professions).reduce((s, v) => s + v!, 0)).toBeCloseTo(1, 5);
      expect(d.health).toBeGreaterThanOrEqual(15);
      expect(d.health).toBeLessThanOrEqual(95);
    }
  });

  it("differs by people and place: long-lived races have fewer children, cities more artisans", () => {
    const of = (race: string) => world.territories.find((t) => t.population > 5000 && t.groups[0]!.race === race)!;
    const elves = demographicsOf(world, of("elves"));
    const goblins = demographicsOf(world, of("goblins"));
    expect(elves.ages.children / elves.population).toBeLessThan(goblins.ages.children / goblins.population);
    const city = demographicsOf(world, world.territories.find((t) => t.tier >= 5)!);
    const village = demographicsOf(world, world.territories.find((t) => t.tier === 2 && t.fertility > 50)!);
    expect(city.professions.artisans!).toBeGreaterThan(village.professions.artisans!);
    expect(village.professions.farmers!).toBeGreaterThan(city.professions.farmers!);
  });
});

describe("districts", () => {
  it("give every town and city its districts, keep first, the same every time", () => {
    const city = world.territories.find((t) => t.tier === 6)!;
    const d = districtsOf(city);
    expect(d).toHaveLength(city.settlements[0]!.districts);
    expect(d[0]!.ring).toBe("citadel");
    expect(new Set(d.map((x) => x.name)).size).toBe(d.length);
    expect(districtsOf(city)).toEqual(d);
    const people = d.reduce((s, x) => s + x.population, 0);
    expect(Math.abs(people - city.settlements[0]!.population)).toBeLessThan(d.length);
    for (const ring of ["outer", "inner", "citadel"]) expect(d.some((x) => x.ring === ring)).toBe(true);
    const village = world.territories.find((t) => t.tier <= 1)!;
    expect(districtsOf(village)).toEqual([]);
  });
});

describe("sieges", () => {
  it("take a city ring by ring: outer wards, inner city, citadel", () => {
    const city = world.territories.find((t) => isSiege(t) && t.neighbors.length > 0 && t.ownership.state === "integrated" && world.kingdoms[t.kingdom]!.capital.territory !== t.id)!;
    let e = empireAt();
    // Place the empire beside the city (as if it had conquered its neighbour) with a great army.
    e.territories.push(city.neighbors[0]!);
    e.realm!.army = 1_000_000;
    const rings: string[] = [];
    for (let i = 0; i < 3; i++) {
      e.realm!.marches = 1;
      const r = invade(world, e, city.id, "integrate", win);
      if (!r.ok) throw new Error(r.reasons.join());
      e = r.empire;
      rings.push(r.text);
      if (i < 2) {
        expect(e.territories).not.toContain(city.id);
        expect(e.realm!.sieges![city.id]!.stage).toBe(i + 1);
      }
    }
    expect(rings[0]).toContain("outer wards");
    expect(rings[1]).toContain("inner city");
    expect(e.territories).toContain(city.id);
    expect(e.realm!.sieges?.[city.id]).toBeUndefined();
    expect(e.realm!.demography![city.id]!.population).toBe(city.population);
  });

  it("is lifted when the army does not press it", () => {
    const city = world.territories.find((t) => isSiege(t) && t.ownership.state === "integrated" && world.kingdoms[t.kingdom]!.capital.territory !== t.id)!;
    let e = empireAt();
    e.territories.push(city.neighbors[0]!);
    e.realm!.army = 1_000_000;
    const r = invade(world, e, city.id, "integrate", win);
    if (!r.ok) throw new Error(r.reasons.join());
    // The assault season, then one idle season: the siege holds.
    e = advanceSeason(world, advanceSeason(world, r.empire, lose), lose);
    expect(e.realm!.sieges?.[city.id]?.stage).toBe(1);
    // A second idle season: it is lifted.
    e = advanceSeason(world, e, lose);
    expect(e.realm!.sieges?.[city.id]).toBeUndefined();
    expect(e.realm!.chronicle.some((c) => c.kind === "siege" && c.text.includes("lifted"))).toBe(true);
  });
});

describe("the empire's people over the seasons", () => {
  it("are born, die, arrive and leave, and the totals follow", () => {
    const e = structuredClone(empireAt());
    ensureDemography(world, e);
    const before = e.population;
    const r = seasonOfPeople(world, e, lose, initialWorldState(world));
    expect(r.births).toBeGreaterThan(0);
    expect(r.deaths).toBeGreaterThan(0);
    expect(e.population).toBe(Object.values(e.realm!.demography!).reduce((s, d) => s + d.population, 0));
    expect(e.population).toBe(before + r.births - r.deaths + r.immigrants - r.emigrants);
    const d = e.realm!.demography![e.founding]!;
    expect(d.ages.children + d.ages.adults + d.ages.elders).toBe(d.population);
  });

  it("draw refugees from neighbours at war", () => {
    const e = empireAt();
    const politics = initialWorldState(world);
    const peace = structuredClone(e);
    const calm = seasonOfPeople(world, peace, lose, politics);
    // Every neighbouring crown at war.
    const crowns = new Set(world.territories[e.founding]!.neighbors.map((n) => world.territories[n]!.kingdom));
    for (const k of crowns) politics.wars.push({ attacker: k, defender: (k + 1) % world.kingdoms.length, since: 0, taken: [] });
    const war = structuredClone(e);
    const fled = seasonOfPeople(world, war, lose, politics);
    expect(fled.immigrants).toBeGreaterThan(calm.immigrants);
  });

  it("are less loyal under imperial unity when they are a minority", () => {
    const run = (cultural: "pluralism" | "imperial-unity") => {
      const e = structuredClone(empireAt());
      e.identity.policies.cultural = cultural;
      ensureDemography(world, e);
      for (let i = 0; i < 8; i++) seasonOfPeople(world, e, lose);
      const groups = e.realm!.demography![e.founding]!.groups.sort((a, b) => b.count - a.count);
      return groups[groups.length - 1]!.loyalty;
    };
    expect(run("imperial-unity")).toBeLessThan(run("pluralism"));
  });
});
