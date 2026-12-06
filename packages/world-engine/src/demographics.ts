/**
 * Large-scale civilization (campaign Phase 7): who the people of a territory are (ages, professions,
 * health and loyalty by people), the districts of its towns and cities, and how the empire's own
 * population lives season by season: births and deaths, sickness, loyalty, and migration within the
 * empire and from the lands around it.
 *
 * Every territory's structure is derived from its data (the same each time); only the empire's
 * territories keep a changing demography in the campaign.
 */
import { hashString } from "@aetheryon/game-engine";
import type { EmpireState } from "./founding";
import { administrationOf } from "./administration";
import { hasBoon } from "./encounters";
import { controllerOf, type WorldState } from "./politics";
import type { Roll } from "./conquest";
import type { Territory, World } from "./types";

export type Ages = { children: number; adults: number; elders: number };
export type Profession = "farmers" | "herders" | "fishers" | "miners" | "woodcutters" | "artisans" | "merchants" | "soldiers" | "clergy" | "scholars" | "nobles" | "labourers";
export const PROFESSIONS: Record<Profession, string> = {
  farmers: "Farmers",
  herders: "Herders",
  fishers: "Fishers",
  miners: "Miners",
  woodcutters: "Woodcutters",
  artisans: "Artisans",
  merchants: "Merchants",
  soldiers: "Soldiers",
  clergy: "Clergy",
  scholars: "Scholars",
  nobles: "Nobles",
  labourers: "Labourers",
};

/** A people of a territory as the campaign tracks it. */
export type Group = { kingdom: string; subrace: string; race: string; count: number; loyalty: number };

export type Demography = {
  population: number;
  ages: Ages;
  professions: Partial<Record<Profession, number>>;
  /** 0–100 */
  health: number;
  groups: Group[];
};

/** Share of children, adults and elders by race: long-lived peoples have few children. */
const AGE_SHAPE: Record<string, [number, number, number]> = {
  humans: [0.3, 0.58, 0.12],
  elves: [0.1, 0.6, 0.3],
  dwarves: [0.16, 0.6, 0.24],
  orcs: [0.38, 0.55, 0.07],
  trolls: [0.3, 0.6, 0.1],
  goblins: [0.45, 0.5, 0.05],
  beastfolk: [0.36, 0.55, 0.09],
  dragonkin: [0.08, 0.57, 0.35],
  undead: [0.02, 0.48, 0.5],
  demons: [0.12, 0.68, 0.2],
  abyssals: [0.18, 0.62, 0.2],
  celestials: [0.06, 0.59, 0.35],
};
/** Births per person per season, by race (the undead are raised, not born). */
const BIRTHS: Record<string, number> = { humans: 0.011, elves: 0.003, dwarves: 0.005, orcs: 0.016, trolls: 0.01, goblins: 0.02, beastfolk: 0.014, dragonkin: 0.002, undead: 0.002, demons: 0.004, abyssals: 0.006, celestials: 0.002 };

const clamp = (v: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, v));

/** How the people of a territory earn their living (shares summing to 1). */
export function professionsOf(t: Territory): Partial<Record<Profession, number>> {
  const w: Partial<Record<Profession, number>> = {};
  const add = (p: Profession, v: number) => (w[p] = (w[p] ?? 0) + Math.max(0, v));
  const urban = t.tier / 6;
  add("farmers", (t.fertility / 100) * (1 - urban) * 0.7 + 0.05);
  add("herders", t.biome === "steppe" || t.biome === "grassland" || t.biome === "moor" ? 0.15 : 0.03);
  add("fishers", t.coastal ? 0.1 : t.river ? 0.04 : 0);
  add("miners", t.classes.economic === "Mining region" ? 0.2 : t.resources.some((r) => r === "iron" || r === "stone" || r === "gold" || r === "gems") ? 0.04 : 0);
  add("woodcutters", t.classes.economic === "Lumber-producing region" ? 0.18 : 0.02);
  add("artisans", 0.06 + urban * 0.18 + (t.classes.economic === "Craftsmanship region" ? 0.12 : 0));
  add("merchants", 0.02 + urban * 0.12 + (t.classes.economic === "Trading region" ? 0.12 : 0));
  add("soldiers", t.population > 0 ? Math.min(0.2, t.garrison / t.population) + (t.classes.military ? 0.03 : 0) : 0);
  add("clergy", 0.015 + (t.classes.special === "Religious center" || t.classes.special === "Sacred lands" ? 0.05 : 0));
  add("scholars", 0.005 + urban * 0.03 + (t.magic / 100) * 0.04);
  add("nobles", 0.005 + urban * 0.015 + (t.classes.population === "Royal capital" ? 0.02 : 0));
  add("labourers", 0.1 + urban * 0.15);
  const sum = Object.values(w).reduce((s, v) => s + v, 0) || 1;
  for (const k of Object.keys(w) as Profession[]) w[k] = w[k]! / sum;
  return w;
}

/** Health a territory's people tend towards. */
export function baseHealth(world: World, t: Territory): number {
  const k = world.kingdoms[t.kingdom]!;
  let h = 62 + t.fertility / 8 - t.tier * 3 + (t.river ? 3 : 0) + Math.min(8, (t.buildings.shrines ?? 0) + (t.buildings.temples ?? 0) * 2);
  if (k.identity.includes("Famine")) h -= 18;
  if (t.climate === "volcanic") h -= 5;
  return Math.round(clamp(h, 15, 95));
}

function agesOf(population: number, groups: { race: string; count: number }[]): Ages {
  const total = groups.reduce((s, g) => s + g.count, 0) || 1;
  let c = 0;
  let a = 0;
  let e = 0;
  for (const g of groups) {
    const [x, y, z] = AGE_SHAPE[g.race] ?? AGE_SHAPE.humans!;
    c += (g.count / total) * x;
    a += (g.count / total) * y;
    e += (g.count / total) * z;
  }
  return { children: Math.round(population * c), adults: Math.round(population * a), elders: Math.max(0, population - Math.round(population * c) - Math.round(population * a)) };
}

/** Loyalty of a territory's people to whoever rules it as generated. */
function generatedLoyalty(t: Territory): number {
  return { integrated: 70, allied: 60, vassalized: 50, contested: 40, occupied: 30, independent: 65, abandoned: 50, rebellious: 15 }[t.ownership.state];
}

/** The people of any territory, as generated. */
export function demographicsOf(world: World, t: Territory): Demography {
  const groups = t.groups.map((g) => ({ kingdom: g.kingdom, subrace: g.subrace, race: g.race, count: Math.round(t.population * g.share), loyalty: generatedLoyalty(t) }));
  return { population: t.population, ages: agesOf(t.population, groups), professions: professionsOf(t), health: baseHealth(world, t), groups };
}

// ───────────────────────────── Districts ─────────────────────────────

export type DistrictRing = "outer" | "inner" | "citadel";
export type District = { name: string; kind: string; ring: DistrictRing; population: number };

const DISTRICT_KINDS: { kind: string; ring: DistrictRing; names: string[]; when?: (t: Territory) => boolean; weight: number }[] = [
  { kind: "residential", ring: "outer", names: ["Lower Ward", "Hearth Quarter", "Commons", "Old Lanes", "Riverside Ward", "Hill Ward", "New Town", "Lamplighters' Quarter"], weight: 5 },
  { kind: "outskirts", ring: "outer", names: ["Field Gate", "Outer Farms", "Mill Row", "Pasture Ward"], weight: 2 },
  { kind: "slums", ring: "outer", names: ["The Warrens", "Rag Row", "Mudside", "Beggars' Hollow"], when: (t) => t.tier >= 5, weight: 2 },
  { kind: "docks", ring: "outer", names: ["The Docks", "Harbour Ward", "Saltquay", "Shipwrights' Yard"], when: (t) => t.coastal || t.river, weight: 2 },
  { kind: "market", ring: "inner", names: ["Market Ward", "Merchants' Row", "Grand Bazaar", "Exchange Quarter"], weight: 2 },
  { kind: "artisan", ring: "inner", names: ["Guild Quarter", "Smiths' Street", "Weavers' Ward", "Potters' Close"], weight: 2 },
  { kind: "temple", ring: "inner", names: ["Temple Ward", "Sanctum Hill", "Pilgrims' Quarter"], weight: 1 },
  { kind: "arcane", ring: "inner", names: ["Arcane Quarter", "Tower Ward", "Scholars' Close"], when: (t) => t.magic >= 45 || (t.buildings.academies ?? 0) > 0, weight: 1 },
  { kind: "noble", ring: "inner", names: ["Noble Quarter", "Gilded Ward", "High Terraces"], when: (t) => t.tier >= 4, weight: 1 },
  { kind: "garrison", ring: "citadel", names: ["Garrison Ward", "Barracks Row"], when: (t) => t.tier >= 4 || !!t.classes.military, weight: 1 },
];

/** The districts of a territory's chief settlement (none for villages and smaller). */
export function districtsOf(t: Territory): District[] {
  const s = t.settlements[0];
  if (!s || s.districts < 2) return [];
  const n = s.districts;
  const options = DISTRICT_KINDS.filter((d) => !d.when || d.when(t));
  const out: District[] = [];
  // The keep is always there: the castle, palace or citadel at the heart of the town.
  out.push({ name: s.seat === "royal" ? "Royal Palace" : t.tier >= 4 ? "Citadel" : "Keep", kind: "citadel", ring: "citadel", population: 0 });
  const used = new Map<string, number>();
  let seed = hashString(`districts/${t.id}`);
  const next = () => ((seed = Math.imul(seed ^ (seed >>> 15), 2246822519) >>> 0), seed / 4294967296);
  const totalWeight = options.reduce((x, d) => x + d.weight, 0);
  for (let i = 1; i < n; i++) {
    // Every kind appears once before any repeats (in a big city, many residential wards).
    let d = i <= options.length ? options[i - 1]! : undefined;
    if (!d) {
      let r = next() * totalWeight;
      d = options.find((o) => (r -= o.weight) < 0) ?? options[0]!;
    }
    const k = used.get(d.kind) ?? 0;
    used.set(d.kind, k + 1);
    const base = d.names[k % d.names.length]!;
    out.push({ name: k >= d.names.length ? `${base} ${Math.floor(k / d.names.length) + 1}` : base, kind: d.kind, ring: d.ring, population: 0 });
  }
  // People live mostly in the outer wards.
  const weight = (d: District) => ({ residential: 3, slums: 4, outskirts: 1.5, docks: 1.5, market: 1, artisan: 1.2, temple: 0.5, arcane: 0.5, noble: 0.6, garrison: 0.4, citadel: 0.2 })[d.kind] ?? 1;
  const total = out.reduce((x, d) => x + weight(d), 0);
  for (const d of out) d.population = Math.round((s.population * weight(d)) / total);
  return out;
}

/** The rings of a city an army must take in turn, with their share of the defenders and their walls. */
export const SIEGE_RINGS: { ring: DistrictRing; name: string; share: number; walls: number }[] = [
  { ring: "outer", name: "the outer wards", share: 0.3, walls: 0 },
  { ring: "inner", name: "the inner city", share: 0.35, walls: 0.2 },
  { ring: "citadel", name: "the citadel", share: 0.35, walls: 0.4 },
];

/** Cities and greater are taken district ring by district ring. */
export const isSiege = (t: Territory) => t.tier >= 4 && districtsOf(t).length >= 3;

// ───────────────────────────── The empire's people ─────────────────────────────

/** The demography of each of the empire's territories, created when it first joins the empire. */
export function ensureDemography(world: World, empire: EmpireState): void {
  const realm = empire.realm;
  if (!realm) return;
  realm.demography ??= {};
  for (const id of empire.territories) {
    if (realm.demography[id]) continue;
    const t = world.territories[id]!;
    const h = realm.holdings[id];
    // The founding territory holds whoever is not in a conquered one.
    const conquered = Object.values(realm.holdings).reduce((x, y) => x + y.population, 0);
    const population = h ? h.population : Math.max(0, empire.population - conquered);
    const groups: Group[] = (h ? h.peoples : t.groups.map((g) => ({ kingdom: g.kingdom, subrace: g.subrace, race: g.race, count: Math.round(population * g.share) }))).map((g) => ({
      ...g,
      loyalty: h ? (h.status === "occupied" ? 30 : 55) : empire.loyalty,
    }));
    realm.demography[id] = { population, ages: agesOf(population, groups), professions: professionsOf(t), health: baseHealth(world, t), groups };
  }
}

/** Loyalty a people of the empire tends towards under its policies (the majority people first). */
function loyaltyTarget(empire: EmpireState, g: Group, majority: string, occupied: boolean): number {
  const cultural = empire.identity.policies.cultural;
  const minority = g.kingdom !== majority;
  let v = empire.loyalty;
  if (cultural === "pluralism" && minority) v += 8;
  if (cultural === "tolerance" && minority) v += 4;
  if (cultural === "imperial-unity") v += minority ? -10 : 6;
  if (empire.identity.policies.administrative === "local-autonomy") v += 4;
  if (occupied) v -= 25;
  return clamp(v);
}

export type DemographyReport = { births: number; deaths: number; immigrants: number; emigrants: number; plague: number[] };

/**
 * One season of the empire's people: births and deaths, health, loyalty, emigration of the
 * disaffected and immigration from the lands around (refugees from war and revolt above all).
 * Mutates `empire` (called from the season on a copy).
 */
export function seasonOfPeople(world: World, empire: EmpireState, roll: Roll, politics?: WorldState): DemographyReport {
  const realm = empire.realm!;
  ensureDemography(world, empire);
  const report: DemographyReport = { births: 0, deaths: 0, immigrants: 0, emigrants: 0, plague: [] };
  const season = realm.season;
  const all = Object.values(realm.demography!).flatMap((d) => d.groups);
  const byPeople = new Map<string, number>();
  for (const g of all) byPeople.set(g.kingdom, (byPeople.get(g.kingdom) ?? 0) + g.count);
  const majority = [...byPeople.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
  const held = new Set(empire.territories);
  const atWar = (k: number) => !!politics && politics.wars.some((w) => w.attacker === k || w.defender === k);

  for (const id of empire.territories) {
    const d = realm.demography![id]!;
    const t = world.territories[id]!;
    const h = realm.holdings[id];
    const occupied = h?.status === "occupied";
    // Health drifts towards what the land, its shrines and the times allow.
    const target = baseHealth(world, t) - (occupied ? 6 : 0) - (h ? h.unrest / 8 : 0) - (empire.treasury <= 0 ? 5 : 0) + administrationOf(empire, id).health + (hasBoon(empire, 4) ? 4 : 0);
    d.health = Math.round(clamp(d.health + (target - d.health) * 0.3));
    if (d.health < 35 && d.population > 200 && roll(`plague/${season}/${id}`) < 0.15) {
      for (const g of d.groups) g.count = Math.round(g.count * 0.92);
      report.plague.push(id);
    }
    // Births, ageing and deaths, per people.
    let born = 0;
    let died = 0;
    for (const g of d.groups) {
      const b = Math.round(g.count * (BIRTHS[g.race] ?? 0.01) * (0.6 + d.health / 250));
      const x = Math.round(g.count * (0.004 + ((100 - d.health) / 100) * 0.008));
      g.count = Math.max(0, g.count + b - x);
      born += b;
      died += x;
      g.loyalty = Math.round(clamp(g.loyalty + (loyaltyTarget(empire, g, majority, occupied) - g.loyalty) * 0.25));
      // The disaffected leave.
      if (g.loyalty < 30 && g.count > 20) {
        const gone = Math.round(g.count * 0.02);
        g.count -= gone;
        report.emigrants += gone;
      }
    }
    report.births += born;
    report.deaths += died;
    // Newcomers from neighbouring lands not under the empire: refugees from wars and revolts, and
    // others drawn by the empire's reputation.
    for (const n of t.neighbors) {
      if (held.has(n)) continue;
      const nt = world.territories[n]!;
      if (nt.population < 50) continue;
      const owner = controllerOf(world, politics, n);
      const fleeing = owner < 0 ? nt.ownership.state === "rebellious" || politics?.owners[n] === -1 : atWar(owner);
      const rate = (fleeing ? 0.004 : 0.0004) * (empire.appeal / 100);
      const come = Math.round(nt.population * rate);
      if (come <= 0) continue;
      const g0 = nt.groups[0]!;
      const same = d.groups.find((g) => g.kingdom === g0.kingdom && g.subrace === g0.subrace);
      if (same) same.count += come;
      else d.groups.push({ kingdom: g0.kingdom, subrace: g0.subrace, race: g0.race, count: come, loyalty: clamp(empire.loyalty + 5) });
      report.immigrants += come;
    }
    d.groups = d.groups.filter((g) => g.count > 0);
    d.population = d.groups.reduce((s, g) => s + g.count, 0);
    // Births join the children and the years move people on; then the bands are fitted to the
    // population (deaths, plague and migration change it too).
    const grown = Math.round(d.ages.children * 0.06);
    const aged = Math.round(d.ages.adults * 0.02);
    let children = Math.max(0, d.ages.children + born - grown);
    let adults = Math.max(0, d.ages.adults + grown - aged);
    let elders = Math.max(0, d.ages.elders + aged - Math.round(d.ages.elders * 0.08));
    const scale = d.population / Math.max(1, children + adults + elders);
    children = Math.round(children * scale);
    adults = Math.round(adults * scale);
    elders = Math.max(0, d.population - children - adults);
    d.ages = { children, adults, elders };
    if (h) h.population = d.population;
  }
  // The empire's totals follow its people.
  empire.population = empire.territories.reduce((s, id) => s + realm.demography![id]!.population, 0);
  return report;
}
