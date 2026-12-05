/**
 * Diplomacy and politics between the kingdoms of a game: war and peace, truces, non-aggression,
 * alliances, trade agreements, embargoes, tribute and vassalage, with opinion and reputation.
 * Hostility in every other system comes from here (`isEnemy`), never from race or ownership alone.
 */
import { BuildingState, Footprint, NATURE, Ownership, Position, type Entity } from "@aetheryon/game-engine";
import { onDeclined } from "./politics";
import type { GameSession } from "./session";

export type Stance = "war" | "peace" | "alliance";
export type TreatyKind = "non-aggression" | "trade";

export type Relation = {
  stance: Stance;
  /** Peace treaties bind both sides until this tick (breaking it costs reputation). */
  truceUntil: number;
  nonAggression: boolean;
  trade: boolean;
  /** Either side may embargo; no trade agreement until it lapses. */
  embargoUntil: number;
  since: number;
};

export type ProposalType =
  | "peace"
  | "alliance"
  | "non-aggression"
  | "trade"
  /** The proposer offers to become the recipient's vassal (surrender). */
  | "offer-vassalage"
  /** The proposer demands the recipient becomes its vassal. */
  | "demand-vassalage"
  /** The proposer demands tribute (`amount`) or threatens war. */
  | "demand-tribute";

export type Proposal = {
  id: number;
  from: number;
  to: number;
  type: ProposalType;
  amount?: Record<string, number>;
  expires: number;
};

const TRUCE_SECONDS = 180;
const PROPOSAL_SECONDS = 60;
const EMBARGO_SECONDS = 600;
export const BREAK_TREATY_REPUTATION = 30;
const TICK_EVERY = 20; // diplomacy bookkeeping once per second at 20 tps

export class Diplomacy {
  /** Relation per unordered pair (key "a:b" with a < b). */
  readonly relations = new Map<string, Relation>();
  /** opinion[a][b]: what a thinks of b (−100…100). */
  readonly opinion: number[][];
  /** Units of b killed by a (war weariness of b toward a). */
  readonly losses: number[][];
  /** Overlord of each player, or −1. */
  readonly overlord: number[];
  readonly proposals: Proposal[] = [];
  private nextProposal = 1;

  constructor(
    readonly count: number,
    startAtWar: boolean,
  ) {
    this.opinion = Array.from({ length: count }, () => Array(count).fill(0));
    this.losses = Array.from({ length: count }, () => Array(count).fill(0));
    this.overlord = Array(count).fill(-1);
    for (let a = 0; a < count; a++)
      for (let b = a + 1; b < count; b++)
        this.relations.set(`${a}:${b}`, { stance: startAtWar ? "war" : "peace", truceUntil: 0, nonAggression: false, trade: false, embargoUntil: 0, since: 0 });
  }

  rel(a: number, b: number): Relation {
    const r = this.relations.get(a < b ? `${a}:${b}` : `${b}:${a}`);
    if (!r) throw new Error(`no relation between ${a} and ${b}`);
    return r;
  }

  newProposalId() {
    return this.nextProposal++;
  }
}

/** True when a and b are at war (wild creatures are hostile to everyone). */
export function isEnemy(s: GameSession, a: number, b: number): boolean {
  if (a === b) return false;
  if (a === NATURE || b === NATURE) return true;
  if (a < 0 || b < 0 || a >= s.players.length || b >= s.players.length) return false;
  return s.diplomacy.rel(a, b).stance === "war";
}

export function isAlly(s: GameSession, a: number, b: number): boolean {
  return a !== b && a >= 0 && b >= 0 && s.diplomacy.rel(a, b).stance === "alliance";
}

/** Rough military and economic weight of a kingdom (soldiers, seats, people). */
export function strength(s: GameSession, p: number): number {
  let army = 0;
  for (const e of s.world.query(Ownership)) {
    if (s.world.get(e, Ownership)!.player !== p) continue;
    const def = s.unitDef(e);
    if (def?.combat && def.role !== "worker") army += def.populationCost;
  }
  const seats = s.world.query(Footprint, Ownership).filter((e) => s.world.get(e, Ownership)!.player === p && s.defOf(e)?.id === s.civOf(e)?.start.building).length;
  return army * 3 + seats * 15 + s.population(p).used;
}

function shiftOpinion(s: GameSession, a: number, b: number, delta: number) {
  const o = s.diplomacy.opinion;
  o[a]![b] = Math.max(-100, Math.min(100, o[a]![b]! + delta));
}

// ───────────────────────── Acts of state ─────────────────────────

export function declareWar(s: GameSession, a: number, b: number): string | null {
  const d = s.diplomacy;
  if (a === b || !s.players[b]) return "choose another kingdom";
  if (s.players[a]!.defeated) return "your kingdom has fallen";
  if (s.players[b]!.defeated) return "that kingdom has already fallen";
  if (d.overlord[a] !== -1) return "a vassal cannot declare war on its own";
  const r = d.rel(a, b);
  if (r.stance === "war") return "already at war";
  const broken: string[] = [];
  if (r.truceUntil > s.tick) broken.push("truce");
  if (r.stance === "alliance") broken.push("alliance");
  if (r.nonAggression) broken.push("non-aggression pact");
  if (d.overlord[b] === a) broken.push("vassal oath");
  if (broken.length > 0) {
    const p = s.players[a]!;
    p.reputation = Math.max(0, p.reputation - BREAK_TREATY_REPUTATION);
    for (const other of s.players) if (other.index !== a) shiftOpinion(s, other.index, a, -10);
  }
  shiftOpinion(s, b, a, -50);
  r.stance = "war";
  r.trade = false;
  r.nonAggression = false;
  r.truceUntil = 0;
  r.since = s.tick;
  if (d.overlord[b] === a) d.overlord[b] = -1;
  s.emit({ type: "war-declared", tick: s.tick, player: a, target: b, broken });
  // Vassals follow their overlord into war.
  for (let v = 0; v < d.count; v++) {
    if (d.overlord[v] === a && v !== b && d.rel(v, b).stance !== "war") forceWar(s, v, b);
  }
  return null;
}

/** War without the declaring player's own choice (a vassal following its overlord). */
function forceWar(s: GameSession, a: number, b: number) {
  const r = s.diplomacy.rel(a, b);
  r.stance = "war";
  r.trade = false;
  r.nonAggression = false;
  r.since = s.tick;
  s.emit({ type: "war-declared", tick: s.tick, player: a, target: b, broken: [] });
}

function makePeace(s: GameSession, a: number, b: number) {
  const r = s.diplomacy.rel(a, b);
  r.stance = "peace";
  r.truceUntil = s.tick + TRUCE_SECONDS * s.ticksPerSecond;
  r.since = s.tick;
  s.diplomacy.losses[a]![b] = 0;
  s.diplomacy.losses[b]![a] = 0;
  s.emit({ type: "peace-made", tick: s.tick, player: a, target: b });
}

export function sendTribute(s: GameSession, from: number, to: number, amount: Record<string, number>): string | null {
  if (from === to || !s.players[to]) return "choose another kingdom";
  const entries = Object.entries(amount).filter(([, v]) => v > 0);
  if (entries.length === 0) return "choose what to send";
  if (entries.some(([, v]) => !Number.isInteger(v))) return "tribute must be whole amounts";
  const missing = s.missingResources(from, amount);
  if (missing) return `not enough ${missing}`;
  s.pay(from, amount);
  s.earn(to, amount);
  const value = entries.reduce((n, [, v]) => n + v, 0);
  shiftOpinion(s, to, from, Math.min(30, Math.ceil(value / 20)));
  s.emit({ type: "tribute", tick: s.tick, player: from, target: to, amount });
  return null;
}

export function setEmbargo(s: GameSession, a: number, b: number, on: boolean): string | null {
  if (a === b || !s.players[b]) return "choose another kingdom";
  const r = s.diplomacy.rel(a, b);
  r.embargoUntil = on ? s.tick + EMBARGO_SECONDS * s.ticksPerSecond : 0;
  if (on) {
    r.trade = false;
    shiftOpinion(s, b, a, -20);
  }
  return null;
}

export function cancelTreaty(s: GameSession, a: number, b: number, treaty: "alliance" | TreatyKind): string | null {
  if (a === b || !s.players[b]) return "choose another kingdom";
  const r = s.diplomacy.rel(a, b);
  if (treaty === "alliance") {
    if (r.stance !== "alliance") return "you are not allied";
    r.stance = "peace";
    s.players[a]!.reputation = Math.max(0, s.players[a]!.reputation - 10);
    shiftOpinion(s, b, a, -30);
  } else if (treaty === "trade") {
    if (!r.trade) return "no trade agreement";
    r.trade = false;
    shiftOpinion(s, b, a, -10);
  } else {
    if (!r.nonAggression) return "no non-aggression pact";
    r.nonAggression = false;
    shiftOpinion(s, b, a, -15);
  }
  s.emit({ type: "treaty-cancelled", tick: s.tick, player: a, target: b, treaty });
  return null;
}

export function releaseVassal(s: GameSession, overlord: number, vassal: number): string | null {
  if (s.diplomacy.overlord[vassal] !== overlord) return "not your vassal";
  s.diplomacy.overlord[vassal] = -1;
  shiftOpinion(s, vassal, overlord, 40);
  s.emit({ type: "vassal-released", tick: s.tick, player: overlord, target: vassal });
  return null;
}

/** Validates a proposal before it is answered. */
export function proposalBlocker(s: GameSession, p: Omit<Proposal, "id" | "expires">): string | null {
  const d = s.diplomacy;
  if (p.from === p.to || !s.players[p.to]) return "choose another kingdom";
  if (s.players[p.from]!.defeated || s.players[p.to]!.defeated) return "that kingdom has fallen";
  const r = d.rel(p.from, p.to);
  switch (p.type) {
    case "peace":
      return r.stance === "war" ? null : "you are not at war";
    case "alliance":
      return r.stance === "alliance" ? "already allied" : r.stance === "war" ? "make peace first" : null;
    case "non-aggression":
      return r.nonAggression ? "a pact already exists" : r.stance === "war" ? "make peace first" : null;
    case "trade":
      if (r.trade) return "a trade agreement already exists";
      if (r.stance === "war") return "make peace first";
      if (r.embargoUntil > s.tick) return "an embargo is in force";
      if (!hasMarket(s, p.from) || !hasMarket(s, p.to)) return "both kingdoms need a marketplace";
      return null;
    case "offer-vassalage":
      return d.overlord[p.from] !== -1 ? "already a vassal" : null;
    case "demand-vassalage":
      return d.overlord[p.to] !== -1 ? "they already serve an overlord" : null;
    case "demand-tribute":
      return !p.amount || Object.values(p.amount).every((v) => v <= 0) ? "name the tribute" : null;
  }
}

/** Puts an accepted proposal into effect. */
export function enact(s: GameSession, p: Omit<Proposal, "id" | "expires">) {
  const d = s.diplomacy;
  const r = d.rel(p.from, p.to);
  switch (p.type) {
    case "peace":
      makePeace(s, p.from, p.to);
      break;
    case "alliance":
      r.stance = "alliance";
      r.since = s.tick;
      shiftOpinion(s, p.from, p.to, 20);
      shiftOpinion(s, p.to, p.from, 20);
      break;
    case "non-aggression":
      r.nonAggression = true;
      shiftOpinion(s, p.from, p.to, 10);
      shiftOpinion(s, p.to, p.from, 10);
      break;
    case "trade":
      r.trade = true;
      break;
    case "offer-vassalage":
    case "demand-vassalage": {
      const vassal = p.type === "offer-vassalage" ? p.from : p.to;
      const lord = p.type === "offer-vassalage" ? p.to : p.from;
      d.overlord[vassal] = lord;
      if (r.stance === "war") makePeace(s, p.from, p.to);
      r.stance = "alliance";
      s.emit({ type: "vassalized", tick: s.tick, player: lord, target: vassal });
      break;
    }
    case "demand-tribute":
      s.pay(p.to, p.amount ?? {});
      s.earn(p.from, p.amount ?? {});
      break;
  }
  s.emit({ type: "treaty-signed", tick: s.tick, player: p.from, target: p.to, proposal: p.type });
}

/** A proposal waiting for a human answer (AI → human). */
export function queueProposal(s: GameSession, p: Omit<Proposal, "id" | "expires">) {
  const d = s.diplomacy;
  if (d.proposals.some((x) => x.from === p.from && x.to === p.to && x.type === p.type)) return;
  const full: Proposal = { ...p, id: d.newProposalId(), expires: s.tick + PROPOSAL_SECONDS * s.ticksPerSecond };
  d.proposals.push(full);
  s.emit({ type: "proposal", tick: s.tick, player: p.to, from: p.from, proposal: p.type, id: full.id });
}

/** A human answers a pending proposal. Declining a tribute demand may provoke war (decided by the AI). */
export function respond(s: GameSession, player: number, id: number, accept: boolean): string | null {
  const d = s.diplomacy;
  const i = d.proposals.findIndex((p) => p.id === id && p.to === player);
  if (i < 0) return "no such proposal";
  const p = d.proposals[i]!;
  d.proposals.splice(i, 1);
  if (accept) {
    const blocker = proposalBlocker(s, p);
    if (blocker) return blocker;
    if (p.type === "demand-tribute") {
      const missing = s.missingResources(player, p.amount ?? {});
      if (missing) return `not enough ${missing}`;
    }
    enact(s, p);
    shiftOpinion(s, p.from, p.to, 10);
    return null;
  }
  shiftOpinion(s, p.from, p.to, p.type === "demand-tribute" || p.type === "demand-vassalage" ? -25 : -5);
  s.emit({ type: "proposal-declined", tick: s.tick, player: p.from, target: p.to, proposal: p.type });
  onDeclined(s, p);
  return null;
}

export function hasMarket(s: GameSession, p: number): boolean {
  return s.world
    .query(Footprint, Ownership, BuildingState)
    .some((e) => s.world.get(e, Ownership)!.player === p && s.world.get(e, BuildingState)!.tier > 0 && !!s.defOf(e)?.market);
}

function capitalDistance(s: GameSession, a: number, b: number): number {
  const pa = s.world.get(s.players[a]!.capital, Position);
  const pb = s.world.get(s.players[b]!.capital, Position);
  if (!pa || !pb) return 0;
  return Math.hypot(pa.x - pb.x, pa.y - pb.y) / 1000;
}

/** Gold per minute a trade agreement earns each partner: longer routes pay more. */
export function tradeIncome(s: GameSession, a: number, b: number): number {
  return 5 + Math.floor(capitalDistance(s, a, b) / 8);
}

/** Income summary per minute for the HUD. */
export function incomeSummary(s: GameSession, p: number) {
  const d = s.diplomacy;
  let trade = 0;
  for (const o of s.players) {
    if (o.index === p) continue;
    const r = d.rel(p, o.index);
    if (r.trade && r.stance !== "war" && hasMarket(s, p) && hasMarket(s, o.index)) trade += tradeIncome(s, p, o.index);
  }
  const player = s.players[p]!;
  const tax = Math.floor((player.civ.taxes[player.taxLevel] * s.population(p).used) / 10);
  return { trade, tax };
}

// ───────────────────────── Per-second bookkeeping ─────────────────────────

export function diplomacySystem(s: GameSession) {
  if (s.tick % TICK_EVERY !== 0) return;
  const d = s.diplomacy;

  // Expire unanswered proposals.
  for (let i = d.proposals.length - 1; i >= 0; i--) {
    if (d.proposals[i]!.expires <= s.tick) {
      const p = d.proposals[i]!;
      d.proposals.splice(i, 1);
      s.emit({ type: "proposal-expired", tick: s.tick, player: p.to, from: p.from, proposal: p.type });
    }
  }

  for (const a of s.players) {
    // Reputation recovers slowly (one point a minute).
    if (s.tick % (60 * s.ticksPerSecond) === 0) a.reputation = Math.min(100, a.reputation + 1);
    for (const b of s.players) {
      if (a.index === b.index) continue;
      const r = d.rel(a.index, b.index);
      // Opinion drifts toward what the relationship deserves, one point every ten seconds.
      if (s.tick % (10 * s.ticksPerSecond) === 0) {
        let target = a.civ.race === b.civ.race ? 5 : 0;
        if (r.stance === "war") target -= 40;
        if (r.stance === "alliance") target += 35;
        if (r.trade) target += 15;
        if (r.nonAggression) target += 10;
        target += Math.round((b.reputation - 50) / 5);
        const cur = d.opinion[a.index]![b.index]!;
        if (cur !== target) d.opinion[a.index]![b.index] = cur + Math.sign(target - cur);
      }
    }
  }

  // Money flows once a minute: trade, taxes, vassal tribute.
  if (s.tick % (60 * s.ticksPerSecond) !== 0) return;
  for (const a of s.players) {
    if (a.defeated) continue;
    const income = incomeSummary(s, a.index);
    a.resources.gold = (a.resources.gold ?? 0) + income.trade + income.tax;
    const lord = d.overlord[a.index]!;
    if (lord >= 0 && !s.players[lord]!.defeated) {
      const tribute: Record<string, number> = {};
      for (const res of ["gold", "food"]) {
        const n = Math.floor((a.resources[res] ?? 0) / 10);
        if (n > 0) tribute[res] = n;
      }
      if (Object.keys(tribute).length > 0) {
        s.pay(a.index, tribute);
        s.earn(lord, tribute);
        s.emit({ type: "vassal-tribute", tick: s.tick, player: a.index, target: lord, amount: tribute });
      }
    }
  }
}

/** Records a kill for war weariness (called when a unit dies). */
export function recordLoss(s: GameSession, victim: Entity, killer: number) {
  const owner = s.world.get(victim, Ownership)?.player;
  if (owner === undefined || owner < 0 || killer < 0 || owner === killer) return;
  s.diplomacy.losses[killer]![owner]! += 1;
}
