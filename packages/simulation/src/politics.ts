/**
 * AI statecraft. Every AI kingdom is led by a ruler with personality traits; the traits, the
 * balance of power, war weariness, opinion and reputation decide how it answers proposals and when
 * it makes war, peace, alliances, pacts, trade, tribute demands or breaks free of an overlord.
 * Deterministic: traits come from the seeded RNG and decisions from game state only.
 */
import { Position } from "@aetheryon/game-engine";
import {
  declareWar,
  enact,
  hasMarket,
  isAlly,
  isEnemy,
  proposalBlocker,
  queueProposal,
  strength,
  type Proposal,
  type ProposalType,
} from "./diplomacy";
import type { GameSession, PlayerState } from "./session";

export type Traits = {
  aggression: number;
  honor: number;
  greed: number;
  diplomacy: number;
  caution: number;
  loyalty: number;
  expansionism: number;
};

export type Ruler = { title: string; name: string; house: string; traits: Traits };

const POLITICS_TICKS = 200; // every 10 s at 20 tps
const ACCEPT_AT = 40;

export function createRuler(s: GameSession, p: PlayerState, temperament: "passive" | "balanced" | "aggressive"): Ruler {
  const rng = s.rng.fork(`ruler-${p.index}`);
  const names = p.civ.rulers ?? { titles: ["Ruler"], names: ["Unnamed"], houses: ["House Unknown"] };
  const band = { passive: [10, 40], balanced: [35, 70], aggressive: [65, 95] }[temperament] as [number, number];
  const t = (lo = 20, hi = 90) => rng.int(lo, hi);
  return {
    title: rng.pick(names.titles),
    name: rng.pick(names.names),
    house: names.houses[p.index % names.houses.length]!,
    traits: {
      aggression: t(band[0], band[1]),
      expansionism: t(band[0], band[1]),
      honor: t(),
      greed: t(),
      diplomacy: t(),
      caution: t(),
      loyalty: t(),
    },
  };
}

export function rulerLabel(p: PlayerState) {
  return `${p.ruler.title} ${p.ruler.name} of ${p.ruler.house}`;
}

// ───────────────────────── Answering proposals ─────────────────────────

/** How an AI ruler answers a proposal, with the reason given. */
export function evaluate(s: GameSession, ai: number, p: Omit<Proposal, "id" | "expires">): { accept: boolean; reason: string } {
  const me = s.players[ai]!;
  const them = s.players[p.from]!;
  const tr = me.ruler.traits;
  const ratio = strength(s, ai) / Math.max(1, strength(s, p.from));
  const op = s.diplomacy.opinion[ai]![p.from]!;
  const rep = them.reputation;
  const weary = s.diplomacy.losses[p.from]![ai]!;
  const commonEnemy = s.players.some((x) => x.index !== ai && x.index !== p.from && !x.defeated && isEnemy(s, ai, x.index) && isEnemy(s, p.from, x.index));
  let score: number;
  switch (p.type) {
    case "peace":
      score = (1 - Math.min(ratio, 2)) * 50 + weary * 4 + tr.diplomacy * 0.3 - tr.aggression * 0.3 + (rep - 50) * 0.3 + 20;
      break;
    case "alliance":
      score = op + tr.diplomacy * 0.3 - tr.expansionism * 0.2 + (commonEnemy ? 30 : 0) + (rep - 50) * 0.4;
      break;
    case "non-aggression":
      score = 20 + op * 0.5 + tr.caution * 0.3 - tr.aggression * 0.3 + (rep - 50) * 0.4;
      break;
    case "trade":
      score = 15 + op * 0.4 + tr.greed * 0.4 + (rep - 50) * 0.3;
      break;
    case "offer-vassalage":
      score = 45 + tr.expansionism * 0.3 + (rep - 50) * 0.2;
      break;
    case "demand-vassalage":
      score = ratio < 0.35 ? 30 + tr.caution * 0.4 - tr.honor * 0.2 : -100;
      break;
    case "demand-tribute":
      score = ratio < 0.5 && !s.missingResources(ai, p.amount ?? {}) ? 25 + tr.caution * 0.4 - tr.greed * 0.2 : -100;
      break;
  }
  const accept = score >= ACCEPT_AT;
  return { accept, reason: reasonFor(me, p.type, accept, { ratio, op, rep, weary }) };
}

function reasonFor(me: PlayerState, type: ProposalType, accept: boolean, f: { ratio: number; op: number; rep: number; weary: number }) {
  const who = rulerLabel(me);
  if (accept) {
    return {
      peace: `${who} accepts peace${f.weary > 5 ? ", weary of the dead" : ""}.`,
      alliance: `${who} clasps your hand in alliance.`,
      "non-aggression": `${who} swears not to raise a sword against you.`,
      trade: `${who} welcomes your merchants.`,
      "offer-vassalage": `${who} accepts your fealty.`,
      "demand-vassalage": `${who} bends the knee.`,
      "demand-tribute": `${who} pays the tribute, bitterly.`,
    }[type];
  }
  if (f.rep < 30) return `${who} refuses: your word is worthless (reputation ${f.rep}).`;
  if (type === "peace" && f.ratio > 1.2) return `${who} refuses: their armies are winning.`;
  if (f.op < -20) return `${who} refuses: they despise you.`;
  if (type === "demand-vassalage" || type === "demand-tribute") return `${who} laughs at your demand.`;
  return `${who} declines.`;
}

/** A human or AI proposes; AI recipients answer at once. Human recipients get a pending proposal. */
export function propose(s: GameSession, p: Omit<Proposal, "id" | "expires">): { accepted: boolean | null; reason: string } | string {
  const blocker = proposalBlocker(s, p);
  if (blocker) return blocker;
  const to = s.players[p.to]!;
  if (!to.ai) {
    queueProposal(s, p);
    return { accepted: null, reason: `Envoys carry the proposal to ${rulerLabel(to)}.` };
  }
  const answer = evaluate(s, p.to, p);
  if (answer.accept) enact(s, p);
  else s.emit({ type: "proposal-declined", tick: s.tick, player: p.from, target: p.to, proposal: p.type });
  return { accepted: answer.accept, reason: answer.reason };
}

/** A human declined an AI's demand: proud, aggressive rulers answer with war. */
export function onDeclined(s: GameSession, p: Proposal) {
  const lord = s.players[p.from];
  if (!lord?.ai || (p.type !== "demand-tribute" && p.type !== "demand-vassalage")) return;
  if (lord.ruler.traits.aggression > 50 && !isEnemy(s, p.from, p.to)) declareWar(s, p.from, p.to);
}

// ───────────────────────── AI decisions ─────────────────────────

export function politicsSystem(s: GameSession) {
  for (const p of s.players) {
    if (!p.ai || p.defeated) continue;
    if ((s.tick + p.index * 37) % POLITICS_TICKS !== 0) continue;
    decide(s, p);
  }
}

function decide(s: GameSession, p: PlayerState) {
  const d = s.diplomacy;
  const tr = p.ruler.traits;
  const me = p.index;
  const others = s.players.filter((o) => o.index !== me && !o.defeated);
  const ratio = (o: PlayerState) => strength(s, me) / Math.max(1, strength(s, o.index));
  const distance = (o: PlayerState) => {
    const a = s.world.get(p.capital, Position);
    const b = s.world.get(o.capital, Position);
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : Infinity;
  };

  // A vassal that has outgrown its overlord breaks free.
  const lord = d.overlord[me]!;
  if (lord >= 0) {
    if (ratio(s.players[lord]!) >= 1.3 && tr.honor < 40) {
      d.overlord[me] = -1;
      p.reputation = Math.max(0, p.reputation - 20);
      d.opinion[lord]![me] = Math.max(-100, d.opinion[lord]![me]! - 40);
      s.emit({ type: "independence", tick: s.tick, player: me, target: lord });
    }
    return;
  }

  for (const o of others) {
    if (!isEnemy(s, me, o.index)) continue;
    const r = ratio(o);
    const weary = d.losses[o.index]![me]!;
    // Losing badly: surrender as a vassal; losing or weary: sue for peace.
    if (r < 0.25 && tr.caution > 60) {
      act(s, { from: me, to: o.index, type: "offer-vassalage" });
      return;
    }
    if (r < 0.6 || (weary >= 10 && r < 1)) {
      act(s, { from: me, to: o.index, type: "peace" });
      return;
    }
  }

  // Loyal rulers join their allies' wars.
  for (const ally of others) {
    if (!isAlly(s, me, ally.index) || tr.loyalty < 50) continue;
    for (const foe of others) {
      if (foe.index === ally.index || !isEnemy(s, ally.index, foe.index) || isEnemy(s, me, foe.index) || isAlly(s, me, foe.index)) continue;
      const rel = d.rel(me, foe.index);
      if ((rel.truceUntil > s.tick || rel.nonAggression) && tr.honor >= 50) continue;
      declareWar(s, me, foe.index);
      return;
    }
  }

  // Ambition: war on the nearest kingdom it can beat.
  const atWar = others.some((o) => isEnemy(s, me, o.index));
  if (!atWar && tr.aggression + tr.expansionism > 110 && s.tick > 300 * s.ticksPerSecond) {
    const target = others
      .filter((o) => !isAlly(s, me, o.index) && d.overlord[o.index] !== me && ratio(o) > 1.3 && d.opinion[me]![o.index]! < 10)
      .filter((o) => {
        const rel = d.rel(me, o.index);
        return (rel.truceUntil <= s.tick && !rel.nonAggression) || tr.honor < 30;
      })
      .sort((a, b) => distance(a) - distance(b))[0];
    if (target) {
      declareWar(s, me, target.index);
      return;
    }
  }

  // Friendship and commerce.
  for (const o of others) {
    if (isEnemy(s, me, o.index)) continue;
    const rel = d.rel(me, o.index);
    const op = d.opinion[me]![o.index]!;
    const commonEnemy = others.some((x) => x.index !== o.index && isEnemy(s, me, x.index) && isEnemy(s, o.index, x.index));
    if (rel.stance === "peace" && op >= 20 && commonEnemy) return void act(s, { from: me, to: o.index, type: "alliance" });
    if (!rel.trade && tr.greed > 40 && op >= 0 && rel.embargoUntil <= s.tick && hasMarket(s, me) && hasMarket(s, o.index)) {
      return void act(s, { from: me, to: o.index, type: "trade" });
    }
    if (!rel.nonAggression && rel.stance === "peace" && op >= 10 && tr.caution > 60) return void act(s, { from: me, to: o.index, type: "non-aggression" });
    // The mighty and greedy demand tribute from the weak.
    if (rel.stance === "peace" && ratio(o) > 2 && tr.greed > 60 && !o.ai) {
      return void act(s, { from: me, to: o.index, type: "demand-tribute", amount: { gold: 100, food: 50 } });
    }
  }
}

/** Proposes to a human (queued) or to another AI (answered immediately). */
function act(s: GameSession, p: Omit<Proposal, "id" | "expires">) {
  if (proposalBlocker(s, p)) return;
  propose(s, p);
}
