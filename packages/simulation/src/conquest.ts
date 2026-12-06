/**
 * Conquest and occupation. A settlement seat (Town Hall) brought to 0 HP is captured by the
 * attacker together with the defender's territory and buildings around it. Conquered settlements
 * keep their culture (buildings remember the civilization that built them) and go through an
 * occupation: a garrison raises loyalty until the town is integrated; an ungarrisoned town loses
 * loyalty and rebels back to its former ruler.
 */
import {
  CombatState,
  Construction,
  Footprint,
  Health,
  LastAttacker,
  Occupation,
  Order,
  Ownership,
  Position,
  Production,
  type Entity,
} from "@aetheryon/game-engine";
import { spawnBeside } from "./economy";
import type { GameSession } from "./session";

/** Extra tiles beyond the seat's territory radius that change hands with it. */
const CAPTURE_MARGIN = 3;
const OCCUPATION_CHECK_TICKS = 100; // every 5 s at 20 tps
const GARRISON_RADIUS = 8;
const GARRISON_SIZE = 3;
const LOYALTY_START = 30;
const LOYALTY_STEP = 4;
const REBEL_MILITIA = 3;

/** Seats (Town Halls) a player currently owns. */
export function seatsOf(s: GameSession, player: number): Entity[] {
  return s.world.query(Footprint, Ownership).filter((e) => s.world.get(e, Ownership)!.player === player && isSeatEntity(s, e));
}

function isSeatEntity(s: GameSession, e: Entity) {
  const def = s.defOf(e);
  const civ = s.civOf(e);
  return !!def && !!civ && def.id === civ.start.building;
}

/** Transfers a seat, its surrounding territory and the defender's buildings in it to `to`. */
export function captureSettlement(s: GameSession, seat: Entity, to: number, cause: "conquest" | "rebellion" = "conquest") {
  const world = s.world;
  const from = world.get(seat, Ownership)!.player;
  const def = s.defOf(seat)!;
  const f = world.get(seat, Footprint)!;
  const cx = f.x + f.w / 2;
  const cy = f.y + f.h / 2;
  const radius = def.territoryRadius + CAPTURE_MARGIN;

  // The seat itself: repaired to a quarter of its strength under the new owner.
  world.get(seat, Ownership)!.player = to;
  const hp = world.get(seat, Health)!;
  hp.current = Math.max(1, Math.floor(hp.max / 4));
  world.remove(seat, LastAttacker);
  world.remove(seat, Construction);
  const prod = world.get(seat, Production);
  if (prod) ((prod.queue = []), (prod.work = 0), (prod.blocked = null), delete prod.rally);

  // Occupation: recapturing your own former town restores it outright.
  const prior = world.get(seat, Occupation);
  const original = prior?.originalOwner ?? from;
  if (original === to) world.remove(seat, Occupation);
  else world.add(seat, Occupation, { originalOwner: original, loyalty: LOYALTY_START, capturedTick: s.tick });

  // Territory and buildings around the seat.
  for (let y = Math.floor(cy - radius); y <= cy + radius; y++)
    for (let x = Math.floor(cx - radius); x <= cx + radius; x++) {
      if (!s.map.inBounds(x, y) || Math.hypot(x + 0.5 - cx, y + 0.5 - cy) > radius) continue;
      const i = s.map.idx(x, y);
      if (s.map.owner[i] === from) s.map.owner[i] = to;
    }
  s.territoryVersion++;
  for (const b of world.query(Footprint, Ownership, Position)) {
    if (b === seat || world.get(b, Ownership)!.player !== from) continue;
    const p = world.get(b, Position)!;
    if (Math.hypot(p.x / 1000 - cx, p.y / 1000 - cy) > radius) continue;
    world.get(b, Ownership)!.player = to;
    world.remove(b, Construction);
    const bp = world.get(b, Production);
    if (bp) ((bp.queue = []), (bp.work = 0), (bp.blocked = null), delete bp.rally);
  }
  s.releaseWorkers(seat);

  s.emit({ type: "settlement-captured", tick: s.tick, player: to, from, name: def.name, cause });
  updateDefeats(s);
}

/** Marks players without any seat as defeated (and revives players who regained one). */
export function updateDefeats(s: GameSession) {
  for (const p of s.players) {
    if (p.external) continue;
    const hasSeat = seatsOf(s, p.index).length > 0;
    if (!hasSeat && !p.defeated) {
      p.defeated = true;
      s.emit({ type: "player-defeated", tick: s.tick, player: p.index });
    } else if (hasSeat && p.defeated) {
      p.defeated = false;
      s.emit({ type: "player-restored", tick: s.tick, player: p.index });
    }
  }
  // Victory: every other kingdom has fallen or serves as a vassal.
  const standing = s.players.filter((p) => !p.external && !p.defeated && s.diplomacy.overlord[p.index] === -1);
  if (standing.length === 1 && s.players.filter((p) => !p.external).length > 1 && s.winner === null) {
    s.winner = standing[0]!.index;
    s.emit({ type: "victory", tick: s.tick, player: s.winner });
  }
}

/** Every 5 s: garrisons raise loyalty in occupied towns; empty ones drift toward rebellion. */
/** Re-checks victory periodically (vassalage can decide a war without a battle). */
export function victorySystem(s: GameSession) {
  if (s.winner === null && s.tick % (5 * s.ticksPerSecond) === 0) updateDefeats(s);
}

export function occupationSystem(s: GameSession) {
  if (s.tick % OCCUPATION_CHECK_TICKS !== 0) return;
  const world = s.world;
  for (const seat of world.query(Occupation, Ownership, Position)) {
    const occ = world.get(seat, Occupation)!;
    const owner = world.get(seat, Ownership)!.player;
    const p = world.get(seat, Position)!;
    let garrison = 0;
    for (const u of world.query(Order, CombatState, Ownership, Position)) {
      if (world.get(u, Ownership)!.player !== owner) continue;
      const q = world.get(u, Position)!;
      if (Math.hypot(q.x - p.x, q.y - p.y) / 1000 <= GARRISON_RADIUS) garrison++;
    }
    if (garrison >= GARRISON_SIZE) occ.loyalty = Math.min(100, occ.loyalty + LOYALTY_STEP);
    else if (garrison === 0) occ.loyalty = Math.max(0, occ.loyalty - LOYALTY_STEP);

    if (occ.loyalty >= 100) {
      world.remove(seat, Occupation);
      s.emit({ type: "settlement-integrated", tick: s.tick, player: owner, name: s.defOf(seat)?.name ?? "Settlement" });
    } else if (occ.loyalty === 0) {
      // Rebellion: the town returns to its former ruler and raises a militia.
      const rebelTo = occ.originalOwner;
      s.emit({ type: "rebellion", tick: s.tick, player: owner, to: rebelTo, name: s.defOf(seat)?.name ?? "Settlement" });
      captureSettlement(s, seat, rebelTo, "rebellion");
      const militia = s.players[rebelTo]?.civ.units.find((u) => u.role === "light-infantry");
      if (militia) for (let i = 0; i < REBEL_MILITIA; i++) spawnBeside(s, rebelTo, militia.id, seat);
    }
  }
}
