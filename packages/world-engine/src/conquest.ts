/**
 * Territorial conquest (campaign Phase 5): the empire's field army invades neighbouring territories
 * on the territory graph. A conquered territory is first *occupied*: its people and buildings are
 * preserved, it pays tribute and resents its new masters. Under an integration policy it becomes
 * part of the empire over several seasons; when it does, its peoples join the empire and their
 * buildings and units become available to it (its cultures).
 *
 * The strategic layer advances in seasons. Pure and deterministic given the rolls, so the browser
 * previews with the same rules the game server applies; only the server rolls the dice.
 */
import { getCivilization } from "@aetheryon/game-config";
import type { EmpireState } from "./founding";
import { administrationOf, DEPOT_UPKEEP, foodProduction, seasonOfAdministration, SOLDIER_FOOD, supplyDistance, supplyPenalty, type AdministrationReport, type Focus, type Governor } from "./administration";
import { HARBOUR_UPKEEP, LANDING_PENALTY, PASSAGE_COST, seaTargets } from "./naval";
import { dominionOf, TITLES, VICTORY_TITLE } from "./victory";
import { hasBoon } from "./encounters";
import { sovereign } from "@aetheryon/lore";
import { districtsOf, ensureDemography, isSiege, seasonOfPeople, SIEGE_RINGS, type Demography, type DemographyReport } from "./demographics";
import { armyOf, controllerOf, type WorldState } from "./politics";
import type { Territory, World } from "./types";

const empireSovereign = sovereign.name;

export type HoldingPolicy = "garrison" | "integrate";

/** A territory the empire took by force. */
export type Holding = {
  status: "occupied" | "integrated";
  policy: HoldingPolicy;
  /** Season it was taken. */
  since: number;
  /** 0–100: progress towards integration. */
  progress: number;
  /** 0–100: how close its people are to revolt. */
  unrest: number;
  /** Kingdom it was taken from (null: free land, rebels or outlaws). */
  from: string | null;
  population: number;
  buildings: Record<string, number>;
  peoples: EmpireState["peoples"];
};

export type ChronicleEntry = { season: number; kind: "founding" | "conquest" | "repulse" | "integration" | "revolt" | "counterattack" | "war" | "treasury" | "siege" | "plague" | "event" | "title"; text: string; territory?: number };

/** The empire's strategic state on the planet. */
export type Realm = {
  season: number;
  /** Soldiers of the field army. */
  army: number;
  /** Invasions the army can still launch this season. */
  marches: number;
  /** Conquered territories by id (the founding territory is not among them). */
  holdings: Record<string, Holding>;
  /** Kingdoms (slugs) at war with the empire. */
  wars: string[];
  /** Peoples (kingdom slugs) whose buildings and units the empire may use, the majority first. */
  cultures: string[];
  chronicle: ChronicleEntry[];
  /** The people of each of the empire's territories (Phase 7). */
  demography?: Record<string, Demography>;
  /** Cities under siege: how many district rings have fallen, and when the army last assaulted. */
  sieges?: Record<string, { stage: number; since: number; last: number }>;
  /** What last season did to the empire's people. */
  people?: DemographyReport;
  /** Governors by territory, standing orders, whether vacancies are filled automatically, supply depots (Phase 8). */
  governors?: Record<string, Governor>;
  orders?: Record<string, Focus>;
  autoAppoint?: boolean;
  depots?: number[];
  /** What last season's administration cost and brought. */
  admin?: AdministrationReport;
  /** Harbours the fleets sail from (Phase 9). */
  harbours?: number[];
  /** Kingdoms (slugs) whose royal capitals the empire has taken. */
  humbled?: string[];
  /** The highest title the empire has earned (index into TITLES), and when it won the planet. */
  title?: number;
  victory?: { season: number };
  /** Kingdoms (slugs) sworn in the great coalition against the empire. */
  coalition?: string[];
  /** Encounters met in the empire's lands, the boons of its sanctuaries, and the titles the heavens have answered (Phase 10). */
  encounters?: Record<string, { kind: string; season: number }>;
  boons?: number[];
  reactions?: number[];
};

export type InvasionAssessment = {
  ok: boolean;
  reasons: string[];
  territory: number;
  defender: { kind: "crown" | "rebels" | "free" | "empty"; kingdom: string | null; name: string };
  defenders: number;
  attackers: number;
  /** 0–1: chance of victory. */
  odds: number;
  /** Expected losses of the field army if it wins or loses. */
  losses: { victory: number; defeat: number };
  /** Attacking a crown's land means war with it. */
  war: boolean;
  /** A landing from the sea: the harbour the army sails from, how far, and the passage it costs. */
  landing?: { harbour: number; distance: number; cost: number };
  /** Steps from the nearest supply source, and how much the long road weakens the army (0–0.5). */
  supply: { distance: number; penalty: number };
  /** A city is taken ring by ring of districts: which ring this assault is against. */
  siege?: { stage: number; stages: number; ring: string; districts: number; walls: number };
  /** What is kept if the territory falls. */
  preserved: { population: number; buildings: number; peoples: string[] };
};

/** Rolls in [0, 1), keyed so every decision has its own die (the server supplies them). */
export type Roll = (key: string) => number;

const CHRONICLE = 40;
/** A territory's people integrate fully at 100 progress; seasons of revolt begin at this unrest. */
const REVOLT_AT = 60;

/** A people whose share of a territory reaches this joins the empire's cultures on integration. */
const CULTURE_SHARE = 0.1;
/** Share of the founding supporters a people needs to build in the capital from the start. */
const FOUNDING_CULTURE_SHARE = 0.03;

const clamp = (v: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, v));

/** The realm a newly founded empire begins with. */
export function initialRealm(world: World, empire: Omit<EmpireState, "realm">): Realm {
  const t = world.territories[empire.founding]!;
  const total = empire.peoples.reduce((s, g) => s + g.count, 0) || 1;
  const peoples = [...empire.peoples].sort((a, b) => b.count - a.count);
  const majority = peoples[0]?.kingdom ?? world.kingdoms[t.kingdom]!.slug;
  const cultures = [majority, ...peoples.slice(1).filter((g) => g.count / total >= FOUNDING_CULTURE_SHARE).map((g) => g.kingdom)];
  const wars: string[] = [];
  if (empire.path === "rebellion") wars.push(world.kingdoms[t.kingdom]!.slug);
  if (empire.path === "contested" && t.ownership.controller >= 0) wars.push(world.kingdoms[t.ownership.controller]!.slug);
  return {
    season: 0,
    army: empire.recruits,
    marches: 1,
    holdings: {},
    wars: [...new Set(wars)],
    cultures: [...new Set(cultures)],
    chronicle: [{ season: 0, kind: "founding", text: `${empire.identity.name} is founded at ${empire.identity.capitalName}.`, territory: empire.founding }],
  };
}

function realmOf(empire: EmpireState): Realm {
  if (!empire.realm) throw new Error("this empire has no realm state");
  return empire.realm;
}

/** Territories the field army can reach: every neighbour of the empire's land it does not hold. */
export function frontier(world: World, empire: EmpireState): number[] {
  const held = new Set(empire.territories);
  const out = new Set<number>();
  for (const id of empire.territories) for (const n of world.territories[id]!.neighbors) if (!held.has(n)) out.add(n);
  return [...out].sort((a, b) => a - b);
}

/** Who holds a territory, and with what. */
function defence(world: World, t: Territory, politics?: WorldState) {
  const k = world.kingdoms[t.kingdom]!;
  // Whoever holds it now: borders move as the kingdoms fight (Phase 6).
  const crownIndex = controllerOf(world, politics, t.id);
  const state = crownIndex < 0 && politics?.owners[t.id] === -1 ? "rebellious" : t.ownership.state;
  const crown = crownIndex >= 0 ? world.kingdoms[crownIndex]! : null;
  // Local fighters: the garrison and a tenth of those who could be called to arms.
  let defenders = t.garrison + t.recruits * 0.1;
  if (crown) {
    // A crown sends part of its standing army; the throne's own land is defended in strength.
    defenders += armyOf(world, politics, crown.index) * 0.0005;
    if (t.id === crown.capital.territory) defenders *= 3;
  } else if (state === "rebellious") defenders *= 0.8;
  if (world.provinces[t.province]!.seat === t.id) defenders *= 1.4;
  let quality = 1;
  if (t.classes.military) quality += 0.3;
  if (t.tier >= 3) quality += 0.25; // walls
  if (crown && (crown.identity.includes("Ancient superpower") || crown.identity.includes("Great army"))) quality += 0.2;
  const kind: InvasionAssessment["defender"]["kind"] = crown ? "crown" : state === "rebellious" ? "rebels" : t.population < 20 ? "empty" : "free";
  const name = crown ? crown.name : kind === "rebels" ? `Rebels of ${k.name}` : kind === "empty" ? "No one" : `Free people of ${t.name}`;
  return { defenders: Math.round(defenders), quality, kind, crown, name };
}

function armyQuality(empire: EmpireState) {
  let q = hasBoon(empire, 1) ? 1.1 : 1;
  if (empire.identity.policies.military === "standing-army") q += 0.15;
  if (empire.identity.government === "warlords-court") q += 0.1;
  return q;
}

/** Odds and stakes of sending the whole field army against territory `target`. */
export function assessInvasion(world: World, empire: EmpireState, target: number, politics?: WorldState): InvasionAssessment {
  const realm = realmOf(empire);
  const t = world.territories[target];
  const reasons: string[] = [];
  const empty: InvasionAssessment = {
    ok: false,
    reasons,
    territory: target,
    defender: { kind: "empty", kingdom: null, name: "No one" },
    defenders: 0,
    attackers: realm.army,
    odds: 0,
    losses: { victory: 0, defeat: 0 },
    war: false,
    supply: { distance: Infinity, penalty: 0.5 },
    preserved: { population: 0, buildings: 0, peoples: [] },
  };
  if (!t) return (reasons.push("unknown territory"), empty);
  const d = defence(world, t, politics);
  // A city is besieged ring by ring: each assault meets the defenders of one ring, behind its walls.
  let siege: InvasionAssessment["siege"];
  if (isSiege(t)) {
    const stage = realm.sieges?.[target]?.stage ?? 0;
    const ring = SIEGE_RINGS[stage]!;
    const districts = districtsOf(t).filter((x) => x.ring === ring.ring).length;
    siege = { stage, stages: SIEGE_RINGS.length, ring: ring.name, districts, walls: ring.walls };
    d.defenders = Math.round(d.defenders * ring.share);
    d.quality += ring.walls * (hasBoon(empire, 8) ? 0.5 : 1);
  }
  // Far from its depots and granaries the army fights hungry; landing from the sea, it fights weaker.
  const byLand = frontier(world, empire).includes(target);
  const sea = byLand ? undefined : seaTargets(world, empire).get(target);
  const landing = sea ? { harbour: sea.harbour, distance: sea.distance, cost: realm.army * PASSAGE_COST } : undefined;
  const distance = landing ? 1 : supplyDistance(world, empire, target);
  // The boon of distances: supply reaches a step further, landings cost less.
  const far = hasBoon(empire, 3);
  const penalty = landing ? (far ? 0.15 : LANDING_PENALTY) : supplyPenalty(far ? distance - 1 : distance);
  const attack = realm.army * armyQuality(empire) * (1 - penalty);
  const defend = d.defenders * d.quality;
  const ratio = attack / (defend + 1);
  const odds = d.defenders === 0 ? (realm.army > 0 ? 1 : 0) : (ratio * ratio) / (ratio * ratio + 1);
  if (empire.territories.includes(target)) reasons.push("it is already yours");
  else if (!byLand && !landing) reasons.push("the army cannot reach it: it does not border the empire, and no harbour's fleet reaches its coast");
  if (landing && empire.treasury < landing.cost) reasons.push(`shipping the army costs ${landing.cost} gold`);
  if (realm.army < 1) reasons.push("the empire has no field army");
  if (realm.marches < 1) reasons.push("the army has marched this season; end the season to march again");
  const total = t.groups.reduce((s, g) => s + g.share, 0) || 1;
  return {
    ok: reasons.length === 0,
    reasons,
    territory: target,
    defender: { kind: d.kind, kingdom: d.crown?.slug ?? null, name: d.name },
    defenders: d.defenders,
    attackers: realm.army,
    odds,
    losses: {
      victory: d.defenders === 0 ? 0 : Math.min(realm.army - 1, Math.round((realm.army * 0.35) / (ratio + 0.5))),
      defeat: Math.round(realm.army * (0.35 + 0.25 * (1 - odds))),
    },
    war: !!d.crown && !realm.wars.includes(d.crown.slug),
    supply: { distance, penalty },
    landing,
    siege,
    preserved: {
      population: t.population,
      buildings: Object.values(t.buildings).reduce((s, n) => s + n, 0),
      peoples: t.groups.filter((g) => g.share / total >= 0.02).map((g) => g.subrace),
    },
  };
}

const log = (realm: Realm, e: ChronicleEntry) => {
  realm.chronicle = [e, ...realm.chronicle].slice(0, CHRONICLE);
};

/** Sends the field army against `target`; `roll` decides the battle. Returns the new empire. */
export function invade(
  world: World,
  empire: EmpireState,
  target: number,
  policy: HoldingPolicy,
  roll: Roll,
  politics?: WorldState,
): { ok: true; empire: EmpireState; victory: boolean; losses: number; text: string } | { ok: false; reasons: string[] } {
  const a = assessInvasion(world, empire, target, politics);
  if (!a.ok) return { ok: false, reasons: a.reasons };
  const next = structuredClone(empire);
  const realm = realmOf(next);
  const t = world.territories[target]!;
  realm.marches -= 1;
  if (a.landing) next.treasury -= a.landing.cost;
  if (a.war && a.defender.kingdom) {
    realm.wars.push(a.defender.kingdom);
    log(realm, { season: realm.season, kind: "war", text: `${a.defender.name} is at war with ${next.identity.name}.`, territory: target });
  }
  const victory = roll(`invade/${realm.season}/${target}`) < a.odds;
  if (!victory) {
    realm.army = Math.max(0, realm.army - a.losses.defeat);
    next.stability = clamp(next.stability - 4);
    const text = `The army was thrown back from ${t.name} by ${a.defender.name}, losing ${a.losses.defeat} soldiers.`;
    log(realm, { season: realm.season, kind: "repulse", text, territory: target });
    return { ok: true, empire: next, victory, losses: a.losses.defeat, text };
  }
  realm.army = Math.max(0, realm.army - a.losses.victory);
  // A ring of the city falls; the city itself only when its citadel does.
  if (a.siege && a.siege.stage < a.siege.stages - 1) {
    realm.sieges ??= {};
    const was = realm.sieges[target];
    realm.sieges[target] = { stage: a.siege.stage + 1, since: was?.since ?? realm.season, last: realm.season };
    const text = `The army took ${a.siege.ring} of ${t.name} (${a.siege.districts} districts)${a.losses.victory ? `, losing ${a.losses.victory} soldiers` : ""}; ${SIEGE_RINGS[a.siege.stage + 1]!.name} still hold.`;
    log(realm, { season: realm.season, kind: "siege", text, territory: target });
    return { ok: true, empire: next, victory, losses: a.losses.victory, text };
  }
  if (realm.sieges) delete realm.sieges[target];
  // The people and buildings are kept; a defended town loses a tenth of its buildings in the assault.
  const damage = a.defenders > 0 ? 0.9 : 1;
  const buildings: Record<string, number> = {};
  for (const [k, n] of Object.entries(t.buildings)) if (Math.floor(n * damage) > 0) buildings[k] = Math.floor(n * damage);
  const peoples = t.groups.map((g) => ({ kingdom: g.kingdom, subrace: g.subrace, race: g.race, count: Math.round(t.population * g.share) })).filter((g) => g.count > 0);
  realm.holdings[target] = { status: "occupied", policy, since: realm.season, progress: 0, unrest: a.defender.kind === "crown" ? 35 : 20, from: a.defender.kingdom, population: t.population, buildings, peoples };
  next.territories = [...next.territories, target];
  next.population += t.population;
  for (const [k, n] of Object.entries(buildings)) next.buildings[k] = (next.buildings[k] ?? 0) + n;
  // Spoils of the taking.
  const spoils = Math.round(t.population * 0.05);
  next.treasury += spoils;
  const text = `${t.name} fell to the army of ${next.identity.name}${a.losses.victory ? ` at the cost of ${a.losses.victory} soldiers` : ""}; ${t.population.toLocaleString("en-GB")} people are now under occupation.`;
  log(realm, { season: realm.season, kind: "conquest", text, territory: target });
  ensureDemography(world, next);
  // Taking a royal capital humbles its kingdom.
  const crown = world.kingdoms.find((k) => k.capital.territory === target);
  if (crown && !(realm.humbled ?? []).includes(crown.slug)) {
    realm.humbled = [...(realm.humbled ?? []), crown.slug];
    log(realm, { season: realm.season, kind: "conquest", text: `The royal capital of ${crown.name} has fallen: ${crown.name} is humbled before ${next.identity.name}.`, territory: target });
  }
  return { ok: true, empire: next, victory, losses: a.losses.victory, text };
}

/** Changes how an occupied territory is ruled. */
export function setHoldingPolicy(empire: EmpireState, territory: number, policy: HoldingPolicy): { ok: true; empire: EmpireState } | { ok: false; reasons: string[] } {
  const h = empire.realm?.holdings[territory];
  if (!h) return { ok: false, reasons: ["the empire did not conquer that territory"] };
  if (h.status === "integrated") return { ok: false, reasons: ["that territory is already part of the empire"] };
  if (policy !== "garrison" && policy !== "integrate") return { ok: false, reasons: ["unknown policy"] };
  const next = structuredClone(empire);
  next.realm!.holdings[territory]!.policy = policy;
  return { ok: true, empire: next };
}

/** What a season will bring, before it is rolled (for the empire panel). */
export function seasonForecast(empire: EmpireState) {
  const realm = realmOf(empire);
  const held = Object.values(realm.holdings);
  const occupied = held.filter((h) => h.status === "occupied");
  const integratedPop = empire.population - occupied.reduce((s, h) => s + h.population, 0);
  const rate = { defensive: 0.0008, "standing-army": 0.0012, levy: 0.002 }[empire.identity.policies.military] * (empire.identity.government === "warlords-court" ? 1.3 : 1);
  const cap = Math.round(integratedPop * 0.01 + 40);
  // Taxes and recruits territory by territory, as each governor and standing order shapes them.
  const conquered = held.reduce((s, h) => s + h.population, 0);
  let taxes = 0;
  let embezzled = 0;
  let levy = 0;
  for (const id of empire.territories) {
    const h = realm.holdings[id];
    const pop = realm.demography?.[id]?.population ?? (h ? h.population : Math.max(0, empire.population - conquered));
    const a = administrationOf(empire, id);
    const due = pop * (h?.status === "occupied" ? (h.policy === "garrison" ? 0.05 : 0.02) : 0.03);
    taxes += due * a.taxes * (hasBoon(empire, 5) ? 1.1 : 1);
    embezzled += due * a.skim;
    if (h?.status !== "occupied") levy += pop * rate * a.recruits;
  }
  const recruits = Math.max(0, Math.min(Math.round(levy * (hasBoon(empire, 2) ? 1.25 : 1)) + 2, cap - realm.army));
  const upkeep = Math.round(realm.army * 0.4);
  const integration = Math.round(occupied.filter((h) => h.policy === "integrate").reduce((s, h) => s + h.population * 0.01 + 10, 0));
  const tribute = Math.round(empire.tribute / 4);
  const salaries = Object.entries(realm.governors ?? {})
    .filter(([id]) => empire.territories.includes(Number(id)))
    .reduce((s, [, g]) => s + Math.round(g.salary * (hasBoon(empire, 9) ? 2 / 3 : 1)), 0);
  const depots = (realm.depots?.length ?? 0) * DEPOT_UPKEEP + (realm.harbours?.length ?? 0) * HARBOUR_UPKEEP;
  const food = foodProduction(empire);
  const roundedTaxes = Math.round(taxes);
  return {
    recruits,
    armyCap: cap,
    taxes: roundedTaxes,
    embezzled: Math.round(embezzled),
    upkeep,
    integration,
    tribute,
    salaries,
    depots,
    food,
    foodNeeded: Math.round(realm.army * SOLDIER_FOOD * (hasBoon(empire, 11) ? 0.75 : 1)),
    net: roundedTaxes - upkeep - integration - tribute - salaries - depots,
  };
}

/**
 * One season passes: taxes and upkeep, recruits, integration of occupied lands, unrest and revolts,
 * and counter-attacks by crowns at war with the empire.
 */
export function advanceSeason(world: World, empire: EmpireState, roll: Roll, politics?: WorldState): EmpireState {
  const next = structuredClone(empire);
  const realm = realmOf(next);
  const f = seasonForecast(next);
  const season = realm.season;
  // Treasury. Integration is paid for only while there is money.
  next.treasury += f.taxes - f.upkeep - f.tribute;
  const canIntegrate = next.treasury >= f.integration;
  if (canIntegrate) next.treasury -= f.integration;
  else if (f.integration > 0) log(realm, { season, kind: "treasury", text: "The treasury could not pay for integration this season; it stalled." });
  if (next.treasury < 0) {
    const deserters = Math.ceil(realm.army * 0.1);
    realm.army -= deserters;
    next.treasury = 0;
    next.stability = clamp(next.stability - 3);
    log(realm, { season, kind: "treasury", text: `Unpaid, ${deserters} soldiers deserted the army.` });
  }
  realm.army += f.recruits;

  const cultural = { pluralism: 6, tolerance: 3, "imperial-unity": -3 }[next.identity.policies.cultural];
  const occupiedPop = Object.values(realm.holdings).filter((h) => h.status === "occupied").reduce((s, h) => s + h.population, 0);
  // The army keeps order in proportion to the occupied people it must watch over.
  const suppression = Math.min(10, (realm.army * 40) / Math.max(1, occupiedPop));
  for (const [key, h] of Object.entries(realm.holdings)) {
    if (h.status !== "occupied") continue;
    const id = Number(key);
    const t = world.territories[id]!;
    const adm = administrationOf(next, id);
    h.unrest = clamp(h.unrest + 8 - cultural / 2 - suppression - (h.policy === "garrison" ? 4 : 0) + adm.unrest - (hasBoon(next, 6) ? 2 : 0));
    // Integration takes seasons, more of them for a populous land.
    const size = 1 + Math.max(0, Math.log10(h.population / 1000));
    if (h.policy === "integrate" && canIntegrate) h.progress = clamp(h.progress + (6 + next.loyalty / 20 + next.appeal / 40 + cultural * 0.7 + adm.integration + (hasBoon(next, 0) ? 3 : 0)) / size);
    if (h.progress >= 100) {
      h.status = "integrated";
      h.unrest = 0;
      // Its peoples join the empire; those with a real community there bring their crafts and arms.
      const groups = realm.demography?.[id]?.groups ?? h.peoples;
      for (const g of groups) {
        const same = next.peoples.find((p) => p.kingdom === g.kingdom && p.subrace === g.subrace);
        if (same) same.count += g.count;
        else next.peoples.push({ kingdom: g.kingdom, subrace: g.subrace, race: g.race, count: g.count });
      }
      const joined = [...new Set(groups.filter((g) => g.count / Math.max(1, h.population) >= CULTURE_SHARE && getCivilization(g.kingdom) && !realm.cultures.includes(g.kingdom)).map((g) => g.kingdom))];
      realm.cultures.push(...joined);
      const names = joined.map((k) => groups.find((g) => g.kingdom === k)!.subrace);
      log(realm, { season, kind: "integration", text: `${t.name} is now part of the empire${names.length ? `; the ${names.join(", ")} may build and train in its towns` : ""}.`, territory: id });
      continue;
    }
    // Revolt: past the threshold, each season risks losing the territory to its own people.
    if (h.unrest >= REVOLT_AT && roll(`revolt/${season}/${id}`) < (h.unrest - 50) / 100) {
      lose(next, id);
      log(realm, { season, kind: "revolt", text: `${t.name} rose in revolt and threw off the empire's rule.`, territory: id });
      continue;
    }
    // Counter-attack by the crown it was taken from, while at war, or by a coalition member on its border.
    const coalitionNeighbour = realm.coalition?.length
      ? t.neighbors.map((n) => controllerOf(world, politics, n)).find((k) => k >= 0 && realm.coalition!.includes(world.kingdoms[k]!.slug))
      : undefined;
    const avenger = h.from && realm.wars.includes(h.from) ? world.kingdoms.find((k) => k.slug === h.from)! : coalitionNeighbour !== undefined ? world.kingdoms[coalitionNeighbour]! : null;
    if (avenger) {
      const crown = avenger;
      const strike = armyOf(world, politics, crown.index) * 0.0004 * (realm.coalition?.includes(crown.slug) ? 1.5 : 1);
      const hold = realm.army / Math.max(1, Object.values(realm.holdings).filter((x) => x.status === "occupied").length) + h.population * 0.01;
      const chance = ((strike * strike) / (strike * strike + hold * hold)) * 0.5 * (hasBoon(next, 7) ? 0.7 : 1);
      if (roll(`counter/${season}/${id}`) < chance) {
        realm.army = Math.max(0, realm.army - Math.round(Math.min(realm.army, hold) * 0.3));
        lose(next, id);
        log(realm, { season, kind: "counterattack", text: `${crown.name} took back ${t.name}.`, territory: id });
      }
    }
  }
  // A siege the army does not press for two seasons is lifted, and the city's rings are retaken.
  for (const [key, sg] of Object.entries(realm.sieges ?? {})) {
    if (season - sg.last >= 2) {
      delete realm.sieges![key];
      log(realm, { season, kind: "siege", text: `The siege of ${world.territories[Number(key)]!.name} was lifted; its defenders retook their walls.`, territory: Number(key) });
    }
  }
  // The empire's people: births, deaths, sickness, loyalty and migration.
  realm.people = seasonOfPeople(world, next, roll, politics);
  for (const id of realm.people.plague) log(realm, { season, kind: "plague", text: `Plague struck ${world.territories[id]!.name}.`, territory: id });
  // Governors, depots and the army's bread.
  realm.admin = seasonOfAdministration(world, next, roll);
  realm.admin.embezzled = f.embezzled;
  for (const id of realm.admin.defected) log(realm, { season, kind: "revolt", text: `The governor of ${world.territories[id]!.name} defected and fled with the treasury's keys.`, territory: id });
  if (realm.admin.starving) log(realm, { season, kind: "treasury", text: `The granaries ran dry: ${realm.admin.starving} hungry soldiers left the army.` });
  if (realm.admin.attrition) log(realm, { season, kind: "siege", text: `Far from its depots, the besieging army lost ${realm.admin.attrition} soldiers to hunger and sickness.` });
  // Titles earned on the road to dominion, and victory.
  const dominion = dominionOf(world, next);
  if (dominion.title > (realm.title ?? 0)) {
    realm.title = dominion.title;
    log(realm, { season, kind: "title", text: `${empireSovereign} is hailed ${TITLES[dominion.title]!.name}.` });
    if (dominion.title === VICTORY_TITLE && !realm.victory) realm.victory = { season };
  }
  realm.season = season + 1;
  realm.marches = realm.army >= 400 ? 2 : 1;
  return next;
}

function lose(empire: EmpireState, id: number) {
  const realm = empire.realm!;
  const h = realm.holdings[id]!;
  delete realm.holdings[id];
  if (realm.demography) delete realm.demography[id];
  empire.territories = empire.territories.filter((x) => x !== id);
  empire.population = Math.max(0, empire.population - h.population);
  for (const [k, n] of Object.entries(h.buildings)) {
    const left = (empire.buildings[k] ?? 0) - n;
    if (left > 0) empire.buildings[k] = left;
    else delete empire.buildings[k];
  }
  empire.stability = clamp(empire.stability - 3);
}

/** Gold for each soldier hired into the field army. */
export const SOLDIER_COST = 15;

/** Hires `count` soldiers with gold, up to what the empire's people can field. */
export function raiseTroops(empire: EmpireState, count: number): { ok: true; empire: EmpireState } | { ok: false; reasons: string[] } {
  const realm = realmOf(empire);
  const room = seasonForecast(empire).armyCap - realm.army;
  if (!Number.isInteger(count) || count < 1) return { ok: false, reasons: ["choose how many soldiers to hire"] };
  if (count > room) return { ok: false, reasons: [room > 0 ? `the empire's people can field only ${room} more soldiers` : "the empire's people can field no more soldiers; integrate more land"] };
  if (count * SOLDIER_COST > empire.treasury) return { ok: false, reasons: ["the treasury cannot pay them"] };
  const next = structuredClone(empire);
  next.treasury -= count * SOLDIER_COST;
  next.realm!.army += count;
  return { ok: true, empire: next };
}
