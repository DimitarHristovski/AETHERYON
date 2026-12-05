/**
 * Real-time combat: orders, target acquisition, chasing, melee and ranged attacks, projectiles,
 * healing, deaths and unit separation. Deterministic: fixed tick order, integer damage, seeded
 * critical strikes.
 */
import type { Combat } from "@aetheryon/game-config";
import {
  BuildingState,
  CombatState,
  Footprint,
  Health,
  Kind,
  LastAttacker,
  Movement,
  NATURE,
  Order,
  Ownership,
  Position,
  Projectile,
  TowerState,
  Worker,
  type Entity,
  type OrderType,
} from "@aetheryon/game-engine";
import { adjacentToRect, atTile } from "@aetheryon/pathfinding-engine";
import { captureSettlement } from "./conquest";
import { isEnemy, recordLoss } from "./diplomacy";
import { effectiveCombat, mods } from "./civilization";
import { inStillness } from "./primordial";
import { creatureDef, isAutoTarget, isCreature, onCreatureDeath } from "./creatures";
import { wardPercent } from "./magic";
import type { GameSession } from "./session";

const UNIT_RADIUS = 0.35;
const CRIT_CHANCE = 0.05;
const CRIT_PERCENT = 150;
/** Buildings shrug off arrows; siege weapons (Phase 5) will deal crushing damage. */
export const BUILDING_DEFENSE = { armor: 10, magicResist: 20, resist: { pierce: 75, slash: 30 } as Record<string, number>, tags: ["building"] };
const GUARD_RADIUS = 6;
const SEPARATION = 0.55;
const CELL = 8;

// ───────────────────────── Spatial hash ─────────────────────────

type Body = { e: Entity; x: number; y: number; owner: number; building: boolean };

/** Uniform grid of combatants, rebuilt once per tick (positions in tiles). */
export class SpatialHash {
  private cells = new Map<number, Body[]>();
  constructor(private readonly width: number) {}

  insert(b: Body) {
    const key = Math.floor(b.y / CELL) * Math.ceil(this.width / CELL) + Math.floor(b.x / CELL);
    let c = this.cells.get(key);
    if (!c) this.cells.set(key, (c = []));
    c.push(b);
  }

  /** Bodies whose centre lies within `r` tiles of (x, y), in insertion (ascending id) order. */
  near(x: number, y: number, r: number): Body[] {
    const cols = Math.ceil(this.width / CELL);
    const out: Body[] = [];
    for (let cy = Math.floor((y - r) / CELL); cy <= Math.floor((y + r) / CELL); cy++)
      for (let cx = Math.floor((x - r) / CELL); cx <= Math.floor((x + r) / CELL); cx++) {
        const c = this.cells.get(cy * cols + cx);
        if (!c) continue;
        for (const b of c) if ((b.x - x) ** 2 + (b.y - y) ** 2 <= r * r) out.push(b);
      }
    return out.sort((a, b) => a.e - b.e);
  }
}

function buildHash(s: GameSession): SpatialHash {
  const h = new SpatialHash(s.map.width);
  for (const e of s.world.query(Health, Ownership, Position)) {
    const p = s.world.get(e, Position)!;
    h.insert({ e, x: p.x / 1000, y: p.y / 1000, owner: s.world.get(e, Ownership)!.player, building: s.world.has(e, Footprint) });
  }
  return h;
}

// ───────────────────────── Stats and damage ─────────────────────────

/** Combat stats of a unit (after its owner's research) or creature. */
export function combatOf(s: GameSession, e: Entity): Combat | undefined {
  const def = s.unitDef(e);
  if (def) return effectiveCombat(s, s.world.get(e, Ownership)!.player, def);
  return creatureDef(s, e)?.combat;
}

function tagsOf(s: GameSession, e: Entity): string[] {
  if (s.world.has(e, Footprint)) return BUILDING_DEFENSE.tags;
  return s.unitDef(e)?.tags ?? creatureDef(s, e)?.tags ?? [];
}

/** Whether `e` is a legitimate target for `player` (an enemy at war, or a wild creature). */
export function isHostile(s: GameSession, player: number, e: Entity): boolean {
  const owner = s.world.get(e, Ownership)?.player;
  return owner !== undefined && isEnemy(s, player, owner);
}


/**
 * Damage of one hit from an attacker with `c` against `target`, before critical strikes.
 * physical = attack × (100 + bonus)% × (100 − resist)% − armor; magic = attack × (100 + bonus)% × (100 − magicResist)%.
 */
export function computeDamage(s: GameSession, c: Pick<Combat, "attack" | "damageType" | "bonus">, target: Entity): number {
  const tags = tagsOf(s, target);
  let bonus = 0;
  for (const t of tags) bonus = Math.max(bonus, c.bonus[t] ?? 0);
  const raw = Math.floor((c.attack * (100 + bonus)) / 100);
  const def = s.world.has(target, Footprint)
    ? { ...BUILDING_DEFENSE, armor: s.defOf(target)?.armor ?? BUILDING_DEFENSE.armor }
    : (() => {
        const tc = combatOf(s, target);
        return { armor: tc?.armor ?? 0, magicResist: tc?.magicResist ?? 0, resist: tc?.resist ?? {} };
      })();
  if (c.damageType === "magic") return Math.max(1, Math.floor((raw * (100 - def.magicResist)) / 100));
  const resisted = Math.floor((raw * (100 - (def.resist[c.damageType] ?? 0))) / 100);
  return Math.max(1, resisted - def.armor);
}

/** Distance from a unit's centre to the edge of a target (unit circle or building footprint). */
function reachDistance(s: GameSession, x: number, y: number, target: Entity): number {
  const f = s.world.get(target, Footprint);
  if (f) {
    const dx = Math.max(f.x - x, 0, x - (f.x + f.w));
    const dy = Math.max(f.y - y, 0, y - (f.y + f.h));
    return Math.hypot(dx, dy);
  }
  const p = s.world.get(target, Position)!;
  return Math.max(0, Math.hypot(p.x / 1000 - x, p.y / 1000 - y) - UNIT_RADIUS);
}

export function applyDamage(s: GameSession, target: Entity, amount: number, attackerPlayer: number, damageType?: string) {
  const hp = s.world.get(target, Health);
  if (!hp || hp.current <= 0) return;
  const ward = s.world.has(target, Footprint) ? wardPercent(s, target) : 0;
  if (ward > 0) amount = Math.max(1, Math.floor((amount * (100 - ward)) / 100));
  hp.current -= amount;
  const cs = s.world.get(target, CombatState);
  if (cs) {
    cs.lastHit = s.tick;
    if (damageType === "magic") cs.magicHit = s.tick;
  }
  s.world.add(target, LastAttacker, { player: attackerPlayer, tick: s.tick });
  const owner = s.world.get(target, Ownership)!.player;
  if (owner !== NATURE && isSeat(s, target) && hp.current <= hp.max / 4 && hp.current + amount > hp.max / 4) {
    s.emit({ type: "capital-under-siege", tick: s.tick, player: owner, attacker: attackerPlayer });
  }
}

/** Units that can damage buildings (used to decide whether a blocked path means "breach"). */
export function canAttackBuildings(s: GameSession, e: Entity): boolean {
  const c = s.unitDef(e)?.combat;
  return !!c && c.attack > 0 && s.world.has(e, Order);
}

/** A settlement seat (Town Hall): captured rather than destroyed at 0 HP. */
export function isSeat(s: GameSession, e: Entity): boolean {
  const def = s.defOf(e);
  const civ = s.civOf(e);
  return !!def && !!civ && def.id === civ.start.building;
}

// ───────────────────────── Orders ─────────────────────────

export function isMilitary(s: GameSession, e: Entity): boolean {
  return s.world.has(e, Order);
}

export function giveOrder(s: GameSession, e: Entity, order: OrderType, x?: number, y?: number, target?: Entity) {
  const o = s.world.get(e, Order);
  if (!o) return;
  const p = s.tileOf(e);
  o.type = order;
  o.x = x;
  o.y = y;
  o.target = target;
  if (order === "patrol") ((o.px = p.x), (o.py = p.y));
  const cs = s.world.get(e, CombatState)!;
  cs.target = order === "attack" && target !== undefined ? target : null;
  cs.chaseX = -1;
  cs.chaseY = -1;
  s.world.remove(e, Movement);
}

// ───────────────────────── Main combat system ─────────────────────────

export function combatSystem(s: GameSession) {
  const hash = buildHash(s);
  const world = s.world;
  for (const e of world.query(Order, CombatState, Position)) {
    const def = s.unitDef(e);
    const c = def ? effectiveCombat(s, world.get(e, Ownership)!.player, def) : undefined;
    if (!def || !c) continue;
    const o = world.get(e, Order)!;
    const cs = world.get(e, CombatState)!;
    if (cs.cooldown > 0) cs.cooldown--;
    if (cs.healCooldown > 0) cs.healCooldown--;
    const me = world.get(e, Ownership)!.player;
    const p = world.get(e, Position)!;
    const x = p.x / 1000;
    const y = p.y / 1000;

    if (c.heal) heal(s, e, c, x, y, me, cs, hash);

    // Drop dead or invalid targets (rams only strike buildings; nothing attacks its own side).
    if (
      cs.target !== null &&
      (!world.isAlive(cs.target) ||
        (world.get(cs.target, Health)?.current ?? 0) <= 0 ||
        !isEnemy(s, me, world.get(cs.target, Ownership)?.player ?? me) ||
        (c.targets === "buildings" && !world.has(cs.target, Footprint)))
    ) {
      cs.target = null;
      if (o.type === "attack") o.type = "idle";
    }

    // Acquire targets according to the standing order.
    if (cs.target === null && c.attack > 0 && acquires(o.type)) {
      const center = o.type === "guard" && o.target !== undefined && world.isAlive(o.target) ? world.get(o.target, Position)! : p;
      const radius = o.type === "hold" ? c.range + UNIT_RADIUS : o.type === "guard" ? GUARD_RADIUS : def.visionTiles;
      cs.target = nearestEnemy(s, hash, center.x / 1000, center.y / 1000, radius, me, c);
    }

    if (cs.target !== null) {
      const dist = reachDistance(s, x, y, cs.target);
      if (dist <= c.range) {
        if (dist < c.minRange) {
          // Too close for a catapult: let the target go and look again next tick.
          cs.target = null;
          continue;
        }
        world.remove(e, Movement);
        if (cs.cooldown === 0) attack(s, e, c, cs, me);
        continue;
      }
      if (o.type === "hold") {
        cs.target = null;
        continue;
      }
      chase(s, e, cs);
      continue;
    }

    // No target: carry out the order's movement.
    followOrder(s, e, o, cs);
  }
}

const acquires = (t: OrderType) => t === "idle" || t === "attack-move" || t === "patrol" || t === "hold" || t === "guard";

function nearestEnemy(s: GameSession, hash: SpatialHash, x: number, y: number, radius: number, me: number, c: Combat): Entity | null {
  let best: Entity | null = null;
  let bestScore = Infinity;
  for (const b of hash.near(x, y, radius + 3)) {
    if (!isEnemy(s, me, b.owner) || (s.world.get(b.e, Health)?.current ?? 0) <= 0) continue;
    // Wild creatures are engaged automatically only when they are predators.
    if (b.owner === NATURE && !isAutoTarget(s, b.e)) continue;
    if (c.targets === "buildings" && !b.building) continue;
    const d = reachDistance(s, x, y, b.e);
    if (d > radius || d < c.minRange) continue;
    // Siege engines prefer structures; everyone else prefers units, then the nearest.
    const score = d + (c.targets === "buildings" || c.bonus.building ? (b.building ? 0 : 1000) : b.building ? 1000 : 0);
    if (score < bestScore) ((bestScore = score), (best = b.e));
  }
  return best;
}

function attack(s: GameSession, e: Entity, c: Combat, cs: CombatState, me: number) {
  const target = cs.target!;
  // The stillness at a sanctuary: no blow can be struck by or at anyone inside it.
  const ap = s.world.get(e, Position)!;
  const tp0 = s.world.get(target, Position);
  if (inStillness(s, ap.x, ap.y) || (tp0 && inStillness(s, tp0.x, tp0.y))) {
    cs.target = null;
    cs.cooldown = s.ticksPerSecond;
    return;
  }
  cs.cooldown = Math.max(1, Math.round(c.cooldownSeconds * s.ticksPerSecond));
  cs.lastHit = s.tick;
  // Rage: wounded units of some races strike harder.
  const hp = s.world.get(e, Health);
  const rage = me >= 0 && s.players[me] && hp && hp.current * 2 < hp.max ? mods(s.players[me]!).woundedAttack : 0;
  let dmg = computeDamage(s, rage > 0 ? { ...c, attack: Math.floor((c.attack * (100 + rage)) / 100) } : c, target);
  if (s.rng.next() < CRIT_CHANCE) dmg = Math.floor((dmg * CRIT_PERCENT) / 100);
  if (c.projectileSpeed) {
    const p = s.world.get(e, Position)!;
    const tp = s.world.get(target, Position)!;
    const proj = s.world.create();
    s.world.add(proj, Projectile, {
      owner: me,
      source: e,
      target,
      x: p.x,
      y: p.y,
      tx: tp.x,
      ty: tp.y,
      speed: Math.round((c.projectileSpeed * 1000) / s.ticksPerSecond),
      damage: dmg,
      damageType: c.damageType,
      splash: c.splash,
      bonus: c.bonus,
      kind: c.damageType === "magic" ? "bolt" : "arrow",
    });
    return;
  }
  applyDamage(s, target, dmg, me, c.damageType);
}

function heal(s: GameSession, e: Entity, c: Combat, x: number, y: number, me: number, cs: CombatState, hash: SpatialHash) {
  if (cs.healCooldown > 0 || !c.heal) return;
  let best: Entity | null = null;
  let worst = 1;
  for (const b of hash.near(x, y, c.heal.range)) {
    if (b.owner !== me || b.building || b.e === e) continue;
    const hp = s.world.get(b.e, Health)!;
    const ratio = hp.current / hp.max;
    if (hp.current > 0 && ratio < worst) ((worst = ratio), (best = b.e));
  }
  if (best === null) return;
  const hp = s.world.get(best, Health)!;
  hp.current = Math.min(hp.max, hp.current + c.heal.amount);
  cs.healCooldown = Math.round(c.heal.cooldownSeconds * s.ticksPerSecond);
  s.emit({ type: "healed", tick: s.tick, player: me, unit: best, amount: c.heal.amount });
}

/** Paths toward the target, re-planning only when it has moved away from the current goal. */
function chase(s: GameSession, e: Entity, cs: CombatState) {
  const target = cs.target!;
  const f = s.world.get(target, Footprint);
  const t = f ? { x: f.x, y: f.y } : s.tileOf(target);
  const moving = s.world.has(e, Movement);
  if (moving && Math.max(Math.abs(t.x - cs.chaseX), Math.abs(t.y - cs.chaseY)) <= 1) return;
  const r = s.startPath(e, f ? adjacentToRect(f.x, f.y, f.w, f.h) : atTile(t.x, t.y), { breach: canAttackBuildings(s, e) });
  if (r === "moving" || r === "arrived") ((cs.chaseX = t.x), (cs.chaseY = t.y));
  if (r === "unreachable") cs.target = null;
}

function followOrder(s: GameSession, e: Entity, o: { type: OrderType; x?: number; y?: number; px?: number; py?: number; target?: number }, cs: CombatState) {
  const here = s.tileOf(e);
  const moving = s.world.has(e, Movement);
  switch (o.type) {
    case "move":
    case "attack-move":
    case "retreat":
    case "patrol": {
      if (o.x === undefined || o.y === undefined) return void (o.type = "idle");
      if (here.x === o.x && here.y === o.y && !moving) {
        if (o.type === "patrol") {
          [o.x, o.y, o.px, o.py] = [o.px!, o.py!, o.x, o.y];
        } else o.type = "idle";
        return;
      }
      if (!moving) {
        const r = s.startPath(e, atTile(o.x, o.y), { breach: o.type === "attack-move" && canAttackBuildings(s, e) });
        if (r === "unreachable") o.type = "idle";
        if (r === "arrived" && o.type !== "patrol") o.type = "idle";
      }
      return;
    }
    case "follow":
    case "guard": {
      if (o.target === undefined || !s.world.isAlive(o.target)) return void (o.type = "idle");
      const f = s.world.get(o.target, Footprint);
      const t = f ? { x: f.x, y: f.y } : s.tileOf(o.target);
      const near = f ? adjacentToRect(f.x, f.y, f.w, f.h).reached(here.x, here.y) : Math.max(Math.abs(t.x - here.x), Math.abs(t.y - here.y)) <= 2;
      if (near) {
        s.world.remove(e, Movement);
        return;
      }
      if (!moving || Math.max(Math.abs(t.x - cs.chaseX), Math.abs(t.y - cs.chaseY)) > 2) {
        const r = s.startPath(e, f ? adjacentToRect(f.x, f.y, f.w, f.h) : atTile(t.x, t.y));
        if (r === "moving") ((cs.chaseX = t.x), (cs.chaseY = t.y));
      }
      return;
    }
    default:
      return;
  }
}

// ───────────────────────── Projectiles, deaths, separation ─────────────────────────

export function projectileSystem(s: GameSession) {
  const world = s.world;
  for (const pe of world.query(Projectile)) {
    const p = world.get(pe, Projectile)!;
    const alive = world.isAlive(p.target) && (world.get(p.target, Health)?.current ?? 0) > 0;
    if (alive) {
      const tp = world.get(p.target, Position)!;
      p.tx = tp.x;
      p.ty = tp.y;
    }
    const dx = p.tx - p.x;
    const dy = p.ty - p.y;
    const dist = Math.hypot(dx, dy);
    if (dist > p.speed) {
      p.x += Math.round((dx * p.speed) / dist);
      p.y += Math.round((dy * p.speed) / dist);
      continue;
    }
    // Impact.
    if (alive) applyDamage(s, p.target, p.damage, p.owner, p.damageType);
    if (p.splash > 0) {
      const r = p.splash;
      for (const e of world.query(Health, Ownership, Position)) {
        if (e === p.target || !isEnemy(s, p.owner, world.get(e, Ownership)!.player)) continue;
        const q = world.get(e, Position)!;
        if (Math.hypot(q.x - p.tx, q.y - p.ty) / 1000 > r) continue;
        const dmg = computeDamage(s, { attack: Math.floor(p.damage / 2), damageType: p.damageType as Combat["damageType"], bonus: p.bonus }, e);
        applyDamage(s, e, dmg, p.owner, p.damageType);
      }
    }
    world.destroy(pe);
  }
}

export function deathSystem(s: GameSession) {
  const world = s.world;
  for (const e of world.query(Health, Ownership)) {
    const hp = world.get(e, Health)!;
    if (hp.current > 0) continue;
    const owner = world.get(e, Ownership)!.player;
    const name = world.has(e, Footprint) ? (s.defOf(e)?.name ?? "Building") : (s.unitDef(e)?.name ?? creatureDef(s, e)?.name ?? "Unit");
    const attacker = world.get(e, LastAttacker)?.player;
    if (isSeat(s, e) && attacker !== undefined && attacker !== owner) {
      captureSettlement(s, e, attacker);
      continue;
    }
    if (isCreature(s, e)) {
      onCreatureDeath(s, e);
      world.destroy(e);
      s.emit({ type: "creature-slain", tick: s.tick, player: attacker ?? NATURE, name });
      continue;
    }
    if (world.has(e, Footprint)) {
      s.removeBuilding(e);
      s.emit({ type: "building-destroyed", tick: s.tick, player: owner, name });
    } else {
      if (attacker !== undefined) recordLoss(s, e, attacker);
      world.destroy(e);
      s.emit({ type: "unit-killed", tick: s.tick, player: owner, name });
    }
  }
}

/** Pushes overlapping ground units apart so groups do not collapse onto one point. */
export function separationSystem(s: GameSession) {
  const world = s.world;
  const hash = new SpatialHash(s.map.width);
  const units = world.query(Position, Ownership, Health).filter((e) => !world.has(e, Footprint));
  for (const e of units) {
    const p = world.get(e, Position)!;
    hash.insert({ e, x: p.x / 1000, y: p.y / 1000, owner: 0, building: false });
  }
  for (const e of units) {
    if (s.unitDef(e)?.movement === "flying") continue;
    const p = world.get(e, Position)!;
    let px = 0;
    let py = 0;
    for (const b of hash.near(p.x / 1000, p.y / 1000, SEPARATION)) {
      if (b.e === e || s.unitDef(b.e)?.movement === "flying") continue;
      const q = world.get(b.e, Position)!;
      let dx = p.x - q.x;
      let dy = p.y - q.y;
      if (dx === 0 && dy === 0) ((dx = e < b.e ? -1 : 1), (dy = 0));
      const d = Math.hypot(dx, dy);
      const push = Math.round(((SEPARATION * 1000 - d) * 0.25));
      px += Math.round((dx / d) * push);
      py += Math.round((dy / d) * push);
    }
    if (px === 0 && py === 0) continue;
    const nx = p.x + Math.max(-60, Math.min(60, px));
    const ny = p.y + Math.max(-60, Math.min(60, py));
    if (s.moveCost(Math.floor(nx / 1000), Math.floor(ny / 1000), world.get(e, Ownership)!.player) > 0) ((p.x = nx), (p.y = ny));
  }
}

/** Military stats for the HUD. */
export function unitCard(s: GameSession, e: Entity) {
  const def = s.unitDef(e);
  const c = def ? effectiveCombat(s, s.world.get(e, Ownership)!.player, def) : undefined;
  if (!def || !c) return null;
  const order = s.world.get(e, Order);
  const strong = Object.entries(c.bonus).map(([tag, pct]) => `${tag} +${pct}%`);
  return {
    role: def.role,
    attack: c.attack,
    damageType: c.damageType,
    range: c.range,
    cooldown: c.cooldownSeconds,
    armor: c.armor,
    magicResist: c.magicResist,
    resist: c.resist,
    strongAgainst: strong,
    heal: c.heal ?? null,
    splash: c.splash,
    speed: def.speed / 1000,
    tags: def.tags,
    flying: def.movement === "flying",
    order: order?.type ?? null,
    military: !!order,
    isWorker: s.world.has(e, Worker),
    kind: s.world.get(e, Kind)!.defId,
  };
}

// ───────────────────────── Towers ─────────────────────────

/**
 * Completed towers shoot the nearest enemy unit in range. Each unit of ammunition (e.g. wood)
 * pays for several shots; towers fall silent when the owner runs out.
 */
export function towerSystem(s: GameSession) {
  const world = s.world;
  let hash: SpatialHash | null = null;
  for (const b of world.query(Footprint, BuildingState, Ownership)) {
    const tier = world.get(b, BuildingState)!.tier;
    if (tier === 0) continue;
    const def = s.defOf(b)?.tiers[tier - 1]?.defense;
    if (!def) continue;
    let ts = world.get(b, TowerState);
    if (!ts) world.add(b, TowerState, (ts = { cooldown: 0, shotsLeft: 0, target: null, warnedTick: -100_000 }));
    if (ts.cooldown > 0) {
      ts.cooldown--;
      continue;
    }
    hash ??= buildHash(s);
    const me = world.get(b, Ownership)!.player;
    const p = world.get(b, Position)!;
    const f = world.get(b, Footprint)!;
    const cx = p.x / 1000;
    const cy = p.y / 1000;
    const reach = def.range + Math.max(f.w, f.h) / 2;
    let target: Entity | null = null;
    let best = Infinity;
    for (const o of hash.near(cx, cy, reach + 1)) {
      if (o.building || !isEnemy(s, me, o.owner) || (world.get(o.e, Health)?.current ?? 0) <= 0) continue;
      if (o.owner === NATURE && !isAutoTarget(s, o.e)) continue;
      const d = Math.hypot(o.x - cx, o.y - cy);
      if (d <= reach && d < best) ((best = d), (target = o.e));
    }
    ts.target = target;
    if (target === null) continue;
    const tpos = world.get(target, Position);
    if (tpos && inStillness(s, tpos.x, tpos.y)) continue;
    if (def.ammo && ts.shotsLeft === 0) {
      const res = s.players[me]!.resources;
      if ((res[def.ammo.resource] ?? 0) < 1) {
        if (s.tick - ts.warnedTick > 30 * s.ticksPerSecond) {
          ts.warnedTick = s.tick;
          s.emit({ type: "tower-no-ammo", tick: s.tick, player: me, entity: b, resource: def.ammo.resource });
        }
        continue;
      }
      res[def.ammo.resource]! -= 1;
      ts.shotsLeft = def.ammo.shotsPerUnit;
    }
    if (def.ammo) ts.shotsLeft--;
    ts.cooldown = Math.max(1, Math.round(def.cooldownSeconds * s.ticksPerSecond));
    const towerBonus = s.players[me] ? mods(s.players[me]!).towerAttack : 0;
    let dmg = computeDamage(s, { attack: def.attack + towerBonus, damageType: def.damageType, bonus: def.bonus }, target);
    if (s.rng.next() < CRIT_CHANCE) dmg = Math.floor((dmg * CRIT_PERCENT) / 100);
    const tp = world.get(target, Position)!;
    const proj = world.create();
    world.add(proj, Projectile, {
      owner: me,
      source: b,
      target,
      x: p.x,
      y: p.y,
      tx: tp.x,
      ty: tp.y,
      speed: Math.round((def.projectileSpeed * 1000) / s.ticksPerSecond),
      damage: dmg,
      damageType: def.damageType,
      splash: 0,
      bonus: def.bonus,
      kind: def.damageType === "magic" ? "bolt" : "arrow",
    });
  }
}
