/**
 * The road to dominion (campaign Phase 9): how much of Aetheryon the empire rules, the titles it has
 * earned on the way, and victory when Vael'Unar is Sovereign of Aetheryon: ruler of half the
 * planet's people with a foothold on every one of its twelve continents.
 *
 * Shares are measured in the planet's people as the world was established (so the measure does not
 * drift with births and wars).
 */
import type { EmpireState } from "./founding";
import type { World } from "./types";

export type Dominion = {
  /** Share (0–1) of the planet's people the empire rules. */
  planet: number;
  territories: number;
  /** For each continent: share of its people the empire rules. */
  continents: { index: number; name: string; share: number }[];
  /** Continents where the empire holds land. */
  footholds: number;
  /** Provinces the empire holds entirely. */
  provinces: number;
  /** Kingdoms whose royal capitals have fallen to the empire. */
  humbled: number;
  /** Index into TITLES of the highest title now earned. */
  title: number;
};

export const TITLES: { name: string; requirement: string; met: (d: Dominion) => boolean }[] = [
  { name: "Founder", requirement: "Found the empire.", met: () => true },
  { name: "Lord of Lands", requirement: "Rule five territories.", met: (d) => d.territories >= 5 },
  { name: "Prince", requirement: "Hold a whole province.", met: (d) => d.provinces >= 1 },
  { name: "King", requirement: "Take a kingdom's royal capital.", met: (d) => d.humbled >= 1 },
  { name: "High King", requirement: "Rule half the people of a continent.", met: (d) => d.continents.some((c) => c.share >= 0.5) },
  { name: "Emperor of the Seas", requirement: "Hold land on three continents.", met: (d) => d.footholds >= 3 },
  { name: "Sovereign of Aetheryon", requirement: "Rule half the planet's people, with land on all twelve continents.", met: (d) => d.planet >= 0.5 && d.footholds >= 12 },
];
export const VICTORY_TITLE = TITLES.length - 1;

const continentPeople = new WeakMap<World, number[]>();

export function dominionOf(world: World, empire: EmpireState): Dominion {
  let totals = continentPeople.get(world);
  if (!totals) {
    totals = world.continents.map(() => 0);
    for (const t of world.territories) totals[t.continent] = totals[t.continent]! + t.population;
    continentPeople.set(world, totals);
  }
  const held = world.continents.map(() => 0);
  const present = new Set<number>();
  const held_ = new Set(empire.territories);
  for (const id of empire.territories) {
    const t = world.territories[id]!;
    held[t.continent] = held[t.continent]! + t.population;
    present.add(t.continent);
  }
  const provinces = new Set(empire.territories.map((id) => world.territories[id]!.province));
  const whole = [...provinces].filter((p) => world.provinces[p]!.territories.every((t) => held_.has(t))).length;
  const planetPeople = totals.reduce((s, x) => s + x, 0) || 1;
  const d: Dominion = {
    planet: held.reduce((s, x) => s + x, 0) / planetPeople,
    territories: empire.territories.length,
    continents: world.continents.map((c, i) => ({ index: i, name: c.name, share: totals![i]! > 0 ? held[i]! / totals![i]! : 0 })),
    footholds: present.size,
    provinces: whole,
    humbled: empire.realm?.humbled?.length ?? 0,
    title: 0,
  };
  d.title = TITLES.reduce((best, t, i) => (t.met(d) ? i : best), 0);
  return d;
}
