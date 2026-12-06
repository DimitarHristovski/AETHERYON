/**
 * The established world in motion (campaign Phase 6). Each of the 144 kingdoms keeps an aggregated
 * economy (treasury from its people and trade, an army it recruits and pays for, stability and war
 * weariness); kingdoms trade with their neighbours along routes on the territory graph, go to war
 * with weaker neighbours, take and retake border territories, annex free land, make peace when
 * exhausted and lose land to revolts when they decay. Borders move.
 *
 * Only what changed since generation is stored (territory owners, kingdom aggregates, wars, trade
 * routes, events), so a campaign's world stays small. Pure and deterministic given the rolls: the
 * server rolls the dice, the browser only shows the result.
 */
import type { Roll } from "./conquest";
import type { Territory, World } from "./types";

export type KingdomState = {
  treasury: number;
  army: number;
  /** 0–100 */
  stability: number;
  /** 0–100: weariness of war; at 60 a kingdom sues for peace. */
  exhaustion: number;
};

export type War = {
  attacker: number;
  defender: number;
  since: number;
  /** Territories the attacker has taken from the defender in this war. */
  taken: number[];
};

export type TradeRoute = { a: number; b: number; value: number };

export type WorldEvent = { season: number; kind: "war" | "peace" | "conquest" | "capitulation" | "annexation" | "revolt" | "event"; text: string; territory?: number; kingdoms: number[] };

export type WorldState = {
  version: 1;
  /** Seasons the world has lived through since the campaign began. */
  season: number;
  kingdoms: KingdomState[];
  /** Territory → kingdom now in control (−1: its own people or rebels), where it differs from the generated world. */
  owners: Record<string, number>;
  wars: War[];
  trade: TradeRoute[];
  events: WorldEvent[];
};

const EVENTS = 80;
/** Most wars at once on the planet; past this no one declares another. */
const MAX_WARS = 14;
const PEACE_AT = 60;

const clamp = (v: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, v));

/** Who controls a territory as generated (−1: no kingdom: free people, the abandoned or rebels). */
export function generatedController(t: Territory): number {
  const s = t.ownership.state;
  if (s === "contested") return t.ownership.controller;
  if (s === "independent" || s === "abandoned" || s === "rebellious") return -1;
  return t.kingdom;
}

/** Who controls a territory now. */
export function controllerOf(world: World, state: WorldState | undefined, territory: number): number {
  const own = state?.owners[territory];
  return own ?? generatedController(world.territories[territory]!);
}

/** A kingdom's standing army now. */
export function armyOf(world: World, state: WorldState | undefined, kingdom: number): number {
  return state?.kingdoms[kingdom]?.army ?? world.kingdoms[kingdom]!.army.standing;
}

export function initialWorldState(world: World): WorldState {
  return {
    version: 1,
    season: 0,
    kingdoms: world.kingdoms.map((k) => ({ treasury: k.wealth, army: k.army.standing, stability: k.stability, exhaustion: 0 })),
    owners: {},
    wars: [],
    trade: [],
    events: [],
  };
}

const aggression = (world: World, k: number) => {
  const id = world.kingdoms[k]!.identity;
  let a = 0.035;
  if (id.includes("Great army")) a += 0.04;
  if (id.includes("Ancient superpower")) a += 0.025;
  if (id.includes("Merchant power")) a -= 0.015;
  if (id.includes("Civil war") || id.includes("Famine")) a = 0;
  return Math.max(0, a);
};

/**
 * One season of the world. `empire` lists the player empire's territories, which the kingdoms do
 * not take (its own wars with them are fought by the campaign's conquest rules).
 */
export function advanceWorld(world: World, prior: WorldState, roll: Roll, empire: readonly number[] = []): WorldState {
  const s = structuredClone(prior);
  const season = s.season;
  const K = world.kingdoms.length;
  const held = new Set(empire);
  const event = (e: Omit<WorldEvent, "season">) => {
    s.events = [{ season, ...e }, ...s.events].slice(0, EVENTS);
  };
  const setOwner = (t: number, k: number) => {
    if (k === generatedController(world.territories[t]!)) delete s.owners[t];
    else s.owners[t] = k;
  };

  // Who holds what, and how many people each kingdom rules.
  const lands: number[][] = Array.from({ length: K }, () => []);
  const pop = new Float64Array(K);
  for (const t of world.territories) {
    if (held.has(t.id)) continue;
    const k = controllerOf(world, s, t.id);
    if (k < 0) continue;
    lands[k]!.push(t.id);
    pop[k] = pop[k]! + t.population;
  }
  // Kingdoms bordering each other (by territories that touch), with the length of the border.
  const borders: Map<number, number>[] = Array.from({ length: K }, () => new Map());
  for (let k = 0; k < K; k++)
    for (const id of lands[k]!)
      for (const n of world.territories[id]!.neighbors) {
        if (held.has(n)) continue;
        const o = controllerOf(world, s, n);
        if (o >= 0 && o !== k) borders[k]!.set(o, (borders[k]!.get(o) ?? 0) + 1);
      }
  const atWar = (a: number, b: number) => s.wars.some((w) => (w.attacker === a && w.defender === b) || (w.attacker === b && w.defender === a));
  const wars = (k: number) => s.wars.filter((w) => w.attacker === k || w.defender === k).length;

  // ── Trade: the most valuable routes between neighbours at peace, at most four for each kingdom.
  const candidates: TradeRoute[] = [];
  for (let a = 0; a < K; a++)
    for (const [b] of borders[a]!) {
      if (b <= a || atWar(a, b) || pop[a] === 0 || pop[b] === 0) continue;
      const merchant = (k: number) => (world.kingdoms[k]!.identity.includes("Merchant power") ? 1.5 : 1);
      candidates.push({ a, b, value: Math.round(Math.sqrt(pop[a]! * pop[b]!) * 0.002 * merchant(a) * merchant(b)) });
    }
  candidates.sort((x, y) => y.value - x.value || x.a - y.a || x.b - y.b);
  const routes = new Map<number, number>();
  s.trade = [];
  for (const r of candidates) {
    if ((routes.get(r.a) ?? 0) >= 4 || (routes.get(r.b) ?? 0) >= 4) continue;
    s.trade.push(r);
    routes.set(r.a, (routes.get(r.a) ?? 0) + 1);
    routes.set(r.b, (routes.get(r.b) ?? 0) + 1);
  }
  const tradeIncome = new Float64Array(K);
  for (const r of s.trade) {
    tradeIncome[r.a] = tradeIncome[r.a]! + r.value;
    tradeIncome[r.b] = tradeIncome[r.b]! + r.value;
  }

  // ── Economies: taxes and trade, army pay and recruits, stability settling back.
  for (let k = 0; k < K; k++) {
    const ks = s.kingdoms[k]!;
    const base = world.kingdoms[k]!;
    if (pop[k] === 0) continue;
    const income = pop[k]! * 0.02 * (0.5 + ks.stability / 200) + tradeIncome[k]!;
    ks.treasury = Math.round(ks.treasury + income - ks.army * 0.2);
    // Recruits refill the army towards what the realm can field (its strength at the start of the
    // campaign, scaled by the people it rules now).
    const cap = base.army.standing * (pop[k]! / Math.max(1, base.population));
    if (ks.army < cap) ks.army = Math.round(Math.min(cap, ks.army + Math.max(cap * 0.04, pop[k]! * 0.0004)));
    if (ks.treasury < 0) {
      ks.army = Math.round(ks.army * 0.9);
      ks.treasury = 0;
      ks.stability = clamp(ks.stability - 3);
    }
    const n = wars(k);
    ks.stability = clamp(ks.stability + Math.sign(base.stability - ks.stability) * 2 - n);
    if (n === 0) ks.exhaustion = clamp(ks.exhaustion - 5);
  }

  // ── Wars: border battles, capitulation, peace.
  for (const w of [...s.wars]) {
    const A = s.kingdoms[w.attacker]!;
    const D = s.kingdoms[w.defender]!;
    const an = world.kingdoms[w.attacker]!.name;
    const dn = world.kingdoms[w.defender]!.name;
    w.taken = w.taken.filter((t) => controllerOf(world, s, t) === w.attacker);
    const pa = (A.army * A.army) / (A.army * A.army + D.army * D.army || 1);
    // The defender's land the attacker's touches, weakest first.
    const front = lands[w.defender]!.filter((id) => world.territories[id]!.neighbors.some((n) => !held.has(n) && controllerOf(world, s, n) === w.attacker)).sort(
      (x, y) => world.territories[x]!.population - world.territories[y]!.population || x - y,
    );
    let capitulated = false;
    for (const id of front.slice(0, 2)) {
      const t = world.territories[id]!;
      if (roll(`world/${season}/battle/${w.attacker}/${id}`) < pa * 0.8) {
        setOwner(id, w.attacker);
        w.taken.push(id);
        D.army = Math.round(D.army * 0.97);
        A.army = Math.round(A.army * 0.985);
        D.exhaustion = clamp(D.exhaustion + 4);
        event({ kind: "conquest", text: `${an} took ${t.name} from ${dn}.`, territory: id, kingdoms: [w.attacker, w.defender] });
        if (id === world.kingdoms[w.defender]!.capital.territory) {
          capitulated = true;
          break;
        }
      } else {
        A.army = Math.round(A.army * 0.97);
        D.army = Math.round(D.army * 0.985);
        A.exhaustion = clamp(A.exhaustion + 3);
      }
    }
    // The defender strikes back at what it lost.
    const back = w.taken[w.taken.length - 1];
    if (!capitulated && back !== undefined && roll(`world/${season}/retake/${w.defender}/${back}`) < (1 - pa) * 0.6) {
      setOwner(back, w.defender);
      w.taken.pop();
      A.army = Math.round(A.army * 0.98);
      event({ kind: "conquest", text: `${dn} retook ${world.territories[back]!.name} from ${an}.`, territory: back, kingdoms: [w.defender, w.attacker] });
    }
    A.exhaustion = clamp(A.exhaustion + 5);
    D.exhaustion = clamp(D.exhaustion + 6);
    if (capitulated) {
      D.stability = clamp(D.stability - 20);
      s.wars = s.wars.filter((x) => x !== w);
      event({ kind: "capitulation", text: `${dn} capitulated when its throne fell to ${an}; ${w.taken.length} territories change hands.`, kingdoms: [w.attacker, w.defender] });
    } else if (A.exhaustion >= PEACE_AT || D.exhaustion >= PEACE_AT || season - w.since >= 12 || lands[w.defender]!.length === 0) {
      s.wars = s.wars.filter((x) => x !== w);
      event({ kind: "peace", text: `${an} and ${dn} made peace${w.taken.length ? `; ${an} keeps ${w.taken.length} territories` : " with nothing gained"}.`, kingdoms: [w.attacker, w.defender] });
    }
  }

  // ── New wars: ambitious, stable kingdoms march on weaker neighbours.
  for (let k = 0; k < K && s.wars.length < MAX_WARS; k++) {
    const ks = s.kingdoms[k]!;
    if (pop[k] === 0 || wars(k) > 0 || ks.stability < 35 || ks.exhaustion >= 20) continue;
    if (roll(`world/${season}/ambition/${k}`) >= aggression(world, k)) continue;
    const prey = [...borders[k]!.keys()]
      .filter((o) => !atWar(k, o) && ks.army >= s.kingdoms[o]!.army * 1.3 && wars(o) < 2)
      .sort((x, y) => s.kingdoms[x]!.army - s.kingdoms[y]!.army || x - y)[0];
    if (prey === undefined) continue;
    s.wars.push({ attacker: k, defender: prey, since: season, taken: [] });
    event({ kind: "war", text: `${world.kingdoms[k]!.name} declared war on ${world.kingdoms[prey]!.name}.`, kingdoms: [k, prey] });
  }

  // ── Free land: kingdoms at peace annex unruled neighbours; decaying kingdoms lose land to revolt.
  for (let k = 0; k < K; k++) {
    const ks = s.kingdoms[k]!;
    if (pop[k] === 0) continue;
    if (wars(k) === 0 && ks.stability >= 45 && roll(`world/${season}/annex/${k}`) < 0.12) {
      const free = [...new Set(lands[k]!.flatMap((id) => world.territories[id]!.neighbors))].filter((n) => !held.has(n) && controllerOf(world, s, n) === -1).sort((x, y) => x - y)[0];
      if (free !== undefined) {
        setOwner(free, k);
        event({ kind: "annexation", text: `${world.kingdoms[k]!.name} brought ${world.territories[free]!.name} under its rule.`, territory: free, kingdoms: [k] });
      }
    }
    if (ks.stability < 25 && lands[k]!.length > 1 && roll(`world/${season}/revolt/${k}`) < 0.2) {
      const capital = world.kingdoms[k]!.capital.territory;
      const far = lands[k]!.filter((id) => id !== capital && controllerOf(world, s, id) === k).sort((x, y) => world.territories[y]!.population - world.territories[x]!.population || x - y);
      const lost = far[Math.floor(roll(`world/${season}/revolt-site/${k}`) * far.length)];
      if (lost !== undefined) {
        setOwner(lost, -1);
        event({ kind: "revolt", text: `${world.territories[lost]!.name} rose against ${world.kingdoms[k]!.name}.`, territory: lost, kingdoms: [k] });
      }
    }
  }
  // Wars declared this season close their trade at once.
  s.trade = s.trade.filter((r) => !atWar(r.a, r.b));
  s.season = season + 1;
  return s;
}

/** Territories whose controller differs from the generated world, with who holds them now. */
export function changedOwners(state: WorldState): { territory: number; kingdom: number }[] {
  return Object.entries(state.owners).map(([t, k]) => ({ territory: Number(t), kingdom: k }));
}
