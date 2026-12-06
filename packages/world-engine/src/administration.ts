/**
 * Imperial administration (campaign Phase 8): governors who rule the empire's territories in
 * Vael'Unar's name, standing orders that set what each territory (or a whole province) works for,
 * and the supply lines and granaries that keep the field army fed and fighting far from home.
 *
 * Governors are drawn from the territory's own peoples. Their skill makes a territory richer,
 * calmer, healthier or quicker to integrate; their loyalty decides whether they serve, steal or
 * defect. Pure and deterministic given the rolls, like the rest of the campaign rules.
 */
import { getCivilization, raceCivilizations } from "@aetheryon/game-config";
import { hashString } from "@aetheryon/game-engine";
import type { Roll } from "./conquest";
import { HARBOUR_UPKEEP } from "./naval";
import { hasBoon } from "./encounters";
import type { EmpireState } from "./founding";
import type { World } from "./types";

export type Governor = {
  name: string;
  /** The people the governor comes from. */
  kingdom: string;
  subrace: string;
  race: string;
  /** 0–10 each: taxes and integration; order and levies; health and harvests. */
  administration: number;
  martial: number;
  stewardship: number;
  /** 0–100: below 25 they skim the taxes, below 10 they defect. */
  loyalty: number;
  /** Gold a season. */
  salary: number;
  since: number;
};

export type Focus = "balanced" | "taxes" | "harvest" | "order" | "levy" | "integration";
export const FOCUS: Record<Focus, { name: string; detail: string }> = {
  balanced: { name: "Balanced", detail: "No single aim: the governor tends to everything." },
  taxes: { name: "Taxes", detail: "A fifth more taxes, at the cost of a little more unrest." },
  harvest: { name: "Harvest", detail: "Fields and herds first: a third more food for the army, and better health." },
  order: { name: "Order", detail: "Watches and patrols: unrest falls faster." },
  levy: { name: "Levies", detail: "Half as many recruits again from its people." },
  integration: { name: "Integration", detail: "Schools, courts and festivals: an occupied land joins the empire faster." },
};

/** Gold to build a supply depot, and to keep one each season. */
export const DEPOT_COST = 200;
export const DEPOT_UPKEEP = 15;
/** Standing orders appoint governors automatically only for territories at least this populous. */
export const AUTO_APPOINT_POPULATION = 2000;
/** Food each soldier eats in a season. */
export const SOLDIER_FOOD = 1;

export type AdministrationReport = { salaries: number; embezzled: number; defected: number[]; appointed: number[]; food: number; starving: number; attrition: number };

const clamp = (v: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, v));

function rulerNames(kingdom: string, race: string) {
  return getCivilization(kingdom)?.rulers ?? raceCivilizations[race]?.rulers ?? raceCivilizations.humans!.rulers;
}

/** Three people of the territory who could govern it this season. */
export function governorCandidates(world: World, empire: EmpireState, territory: number): Governor[] {
  const realm = empire.realm!;
  const t = world.territories[territory]!;
  const groups = (realm.demography?.[territory]?.groups ?? t.groups.map((g) => ({ ...g, count: Math.round(g.share * t.population) }))).filter((g) => g.count > 0).sort((a, b) => b.count - a.count);
  const majority = [...empire.peoples].sort((a, b) => b.count - a.count)[0]?.kingdom;
  return [0, 1, 2].map((i) => {
    let h = hashString(`governor/${territory}/${realm.season}/${i}`);
    const next = (n: number) => ((h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0), h % n);
    // Mostly the land's main people; sometimes one of its minorities.
    const g = groups[i === 2 && groups.length > 1 ? 1 : 0] ?? { kingdom: world.kingdoms[t.kingdom]!.slug, subrace: world.kingdoms[t.kingdom]!.subrace, race: world.kingdoms[t.kingdom]!.race };
    const names = rulerNames(g.kingdom, g.race);
    const administration = next(11);
    const martial = next(11);
    const stewardship = next(11);
    return {
      name: `${names.names[next(names.names.length)]} of ${names.houses[next(names.houses.length)]}`,
      kingdom: g.kingdom,
      subrace: g.subrace,
      race: g.race,
      administration,
      martial,
      stewardship,
      loyalty: clamp(35 + next(41) + (g.kingdom === majority ? 10 : 0)),
      salary: Math.round(3 + (administration + martial + stewardship) * 0.5),
      since: realm.season,
    };
  });
}

type Result = { ok: true; empire: EmpireState } | { ok: false; reasons: string[] };

export function appointGovernor(world: World, empire: EmpireState, territory: number, candidate: number): Result {
  if (!empire.realm) return { ok: false, reasons: ["this empire has no realm"] };
  if (!empire.territories.includes(territory)) return { ok: false, reasons: ["the territory is not the empire's"] };
  const c = governorCandidates(world, empire, territory)[candidate];
  if (!c) return { ok: false, reasons: ["unknown candidate"] };
  const next = structuredClone(empire);
  next.realm!.governors ??= {};
  next.realm!.governors[territory] = c;
  return { ok: true, empire: next };
}

export function dismissGovernor(empire: EmpireState, territory: number): Result {
  if (!empire.realm?.governors?.[territory]) return { ok: false, reasons: ["no governor rules there"] };
  const next = structuredClone(empire);
  delete next.realm!.governors![territory];
  return { ok: true, empire: next };
}

/** Standing orders for one territory, or for every territory of the empire in a province. */
export function setOrders(world: World, empire: EmpireState, scope: { territory: number } | { province: number }, focus: Focus): Result {
  if (!empire.realm) return { ok: false, reasons: ["this empire has no realm"] };
  if (!(focus in FOCUS)) return { ok: false, reasons: ["unknown orders"] };
  const ids = "territory" in scope ? [scope.territory] : empire.territories.filter((id) => world.territories[id]!.province === scope.province);
  if (ids.length === 0 || ids.some((id) => !empire.territories.includes(id))) return { ok: false, reasons: ["the empire holds no such land"] };
  const next = structuredClone(empire);
  next.realm!.orders ??= {};
  for (const id of ids) {
    if (focus === "balanced") delete next.realm!.orders[id];
    else next.realm!.orders[id] = focus;
  }
  return { ok: true, empire: next };
}

export function setAutoAppoint(empire: EmpireState, on: boolean): Result {
  if (!empire.realm) return { ok: false, reasons: ["this empire has no realm"] };
  const next = structuredClone(empire);
  next.realm!.autoAppoint = !!on;
  return { ok: true, empire: next };
}

export function buildDepot(world: World, empire: EmpireState, territory: number): Result {
  const realm = empire.realm;
  if (!realm) return { ok: false, reasons: ["this empire has no realm"] };
  if (!empire.territories.includes(territory)) return { ok: false, reasons: ["depots can only be built in the empire's own land"] };
  if (realm.depots?.includes(territory)) return { ok: false, reasons: ["there is already a depot there"] };
  const most = 1 + Math.floor(empire.territories.length / 4);
  if ((realm.depots?.length ?? 0) >= most) return { ok: false, reasons: [`the empire can keep only ${most} depots for now (one more for every four territories)`] };
  if (empire.treasury < DEPOT_COST) return { ok: false, reasons: [`a depot costs ${DEPOT_COST} gold`] };
  const next = structuredClone(empire);
  next.treasury -= DEPOT_COST;
  next.realm!.depots = [...(realm.depots ?? []), territory];
  return { ok: true, empire: next };
}

/** Steps along the empire's own land from each of its territories to the nearest supply source. */
export function supplyMap(world: World, empire: EmpireState): Map<number, number> {
  const realm = empire.realm!;
  const held = new Set(empire.territories);
  const dist = new Map<number, number>();
  const queue: number[] = [];
  for (const id of empire.territories) {
    const h = realm.holdings[id];
    if (!h || h.status === "integrated" || realm.depots?.includes(id)) {
      dist.set(id, 0);
      queue.push(id);
    }
  }
  for (let i = 0; i < queue.length; i++) {
    const c = queue[i]!;
    for (const n of world.territories[c]!.neighbors) {
      if (!held.has(n) || dist.has(n)) continue;
      dist.set(n, dist.get(c)! + 1);
      queue.push(n);
    }
  }
  return dist;
}

/** Steps from the nearest supply source to a territory the army would attack. */
export function supplyDistance(world: World, empire: EmpireState, target: number): number {
  const map = supplyMap(world, empire);
  let best = Infinity;
  for (const n of world.territories[target]!.neighbors) {
    const d = map.get(n);
    if (d !== undefined) best = Math.min(best, d + 1);
  }
  return best;
}

/** How long supply lines weaken the army: none within one step, a tenth for each step more. */
export const supplyPenalty = (distance: number) => (Number.isFinite(distance) ? Math.min(0.5, Math.max(0, distance - 1) * 0.1) : 0.5);

/** What a territory's governor and orders change. */
export function administrationOf(empire: EmpireState, territory: number) {
  const realm = empire.realm;
  const g = realm?.governors?.[territory];
  const focus: Focus = realm?.orders?.[territory] ?? "balanced";
  const groups = realm?.demography?.[territory]?.groups ?? [];
  const local = !!g && groups.length > 0 && [...groups].sort((a, b) => b.count - a.count)[0]!.kingdom === g.kingdom;
  const skim = g && g.loyalty < 25 ? 0.1 : 0;
  return {
    governor: g,
    focus,
    taxes: 1 + (g ? g.administration * 0.03 : 0) + (focus === "taxes" ? 0.2 : 0) - skim,
    unrest: -(g ? g.martial * 0.6 : 0) - (focus === "order" ? 4 : 0) + (focus === "taxes" ? 1.5 : 0) - (local ? 3 : 0),
    integration: (g ? g.administration * 0.8 : 0) + (focus === "integration" ? 5 : 0),
    health: (g ? g.stewardship * 0.4 : 0) + (focus === "harvest" ? 2 : 0),
    food: 1 + (g ? g.stewardship * 0.03 : 0) + (focus === "harvest" ? 0.33 : 0),
    recruits: 1 + (focus === "levy" ? 0.5 : 0) + (g ? g.martial * 0.02 : 0),
    skim,
  };
}

/** Food the empire's lands can spare for the army in a season (occupied land is requisitioned at half). */
export function foodProduction(empire: EmpireState): number {
  const realm = empire.realm!;
  let food = 0;
  for (const id of empire.territories) {
    const d = realm.demography?.[id];
    if (!d) continue;
    const p = d.professions;
    const workers = d.population * ((p.farmers ?? 0) + 0.8 * (p.herders ?? 0) + 0.8 * (p.fishers ?? 0));
    const occupied = realm.holdings[id]?.status === "occupied";
    food += workers * 0.12 * (d.health / 100) * administrationOf(empire, id).food * (occupied ? 0.5 : 1);
  }
  return Math.round(food * (hasBoon(empire, 10) ? 1.1 : 1));
}

/**
 * The administration's season: salaries and depots, governors' loyalty, skimming and defection,
 * vacancies filled under standing orders, and the army fed from the granaries. Mutates `empire`.
 */
export function seasonOfAdministration(world: World, empire: EmpireState, roll: Roll): AdministrationReport {
  const realm = empire.realm!;
  const season = realm.season;
  const report: AdministrationReport = { salaries: 0, embezzled: 0, defected: [], appointed: [], food: 0, starving: 0, attrition: 0 };
  // Vacancies filled with the ablest candidate, when the empire has ordered it (only where a land is
  // populous enough to repay a governor's salary).
  if (realm.autoAppoint) {
    for (const id of empire.territories) {
      if (realm.governors?.[id]) continue;
      if ((realm.demography?.[id]?.population ?? 0) < AUTO_APPOINT_POPULATION) continue;
      const best = governorCandidates(world, empire, id).sort((a, b) => b.administration + b.martial + b.stewardship + b.loyalty / 10 - (a.administration + a.martial + a.stewardship + a.loyalty / 10))[0]!;
      realm.governors ??= {};
      realm.governors[id] = best;
      report.appointed.push(id);
    }
  }
  for (const [key, g] of Object.entries(realm.governors ?? {})) {
    const id = Number(key);
    if (!empire.territories.includes(id)) {
      delete realm.governors![key];
      continue;
    }
    report.salaries += Math.round(g.salary * (hasBoon(empire, 9) ? 2 / 3 : 1));
    // A governor who began the season this disloyal may defect.
    if (g.loyalty < 10 && roll(`defect/${season}/${id}`) < 0.5) {
      delete realm.governors![key];
      report.defected.push(id);
      const h = realm.holdings[id];
      if (h && h.status === "occupied") h.unrest = clamp(h.unrest + 30);
      empire.stability = clamp(empire.stability - 3);
      continue;
    }
    // A governor's loyalty follows the empire's, and their own people's.
    const people = realm.demography?.[id]?.groups.find((x) => x.kingdom === g.kingdom)?.loyalty ?? empire.loyalty;
    const unpaid = empire.treasury < g.salary ? -6 : 0;
    g.loyalty = Math.round(clamp(g.loyalty + ((empire.loyalty + people) / 2 - g.loyalty) * 0.15 + unpaid));
  }
  empire.treasury -= report.salaries + (realm.depots?.length ?? 0) * DEPOT_UPKEEP + (realm.harbours?.length ?? 0) * HARBOUR_UPKEEP;
  if (empire.treasury < 0) {
    // Unpaid officials: the debt is written off at the cost of the realm's order.
    empire.treasury = 0;
    empire.stability = clamp(empire.stability - 2);
  }
  // The army eats; hunger thins it.
  report.food = foodProduction(empire);
  empire.food = Math.round(empire.food + report.food - realm.army * SOLDIER_FOOD * (hasBoon(empire, 11) ? 0.75 : 1));
  const cap = (realm.army * SOLDIER_FOOD * 10 + 1000) * (hasBoon(empire, 10) ? 1.5 : 1);
  if (empire.food > cap) empire.food = cap;
  if (empire.food < 0) {
    report.starving = Math.ceil(realm.army * 0.08);
    realm.army -= report.starving;
    empire.food = 0;
  }
  // A siege far from supply wears the army down.
  for (const key of Object.keys(realm.sieges ?? {})) {
    const far = supplyDistance(world, empire, Number(key));
    if (far > 2) {
      const lost = Math.ceil(realm.army * 0.04);
      realm.army -= lost;
      report.attrition += lost;
    }
  }
  return report;
}
