/**
 * Native creatures: herds and lairs spawned from the map climate's ecosystem (plus the sacred
 * creature of every race in the game), with simple
 * deterministic behaviour (wander, flee, defend, hunt, return home), hunting by workers, carcasses
 * that leave game or hides, and slow regrowth of depleted herds.
 */
import { creatureRegistry, ecosystemFor, type CreatureDef } from "@aetheryon/game-config";
import {
  CombatState,
  Creature,
  Footprint,
  Health,
  Kind,
  LastAttacker,
  Movement,
  NATURE,
  Order,
  Ownership,
  Position,
  Renderable,
  Selectable,
  toFixed,
  Vision,
  Worker,
  type Entity,
  type WorkerTask,
} from "@aetheryon/game-engine";
import { adjacentToRect, atTile } from "@aetheryon/pathfinding-engine";
import { DepositId, terrainDef, TerrainId } from "@aetheryon/terrain-engine";
import { applyDamage, computeDamage } from "./combat";
import type { GameSession } from "./session";

const DECISION_TICKS = 10;
const START_CLEARANCE = 16;
const REGROW_SECONDS = 120;
const HUNT_SECONDS = 3;
const SHAME = 20;

export function creatureDef(s: GameSession, e: Entity): CreatureDef | undefined {
  const k = s.world.get(e, Kind);
  if (!k || k.category !== "creature") return undefined;
  return creatureRegistry.get(k.defId);
}

export const isCreature = (s: GameSession, e: Entity) => s.world.get(e, Kind)?.category === "creature";

// ───────────────────────── Spawning ─────────────────────────

/** Populates the map with the homeland's creatures, away from every starting settlement. */
export function spawnEcosystem(s: GameSession) {
  const rng = s.rng.fork("creatures");
  const map = s.map;
  const area = (map.width * map.height) / (128 * 128);
  const eco = ecosystemFor(s.generated.config.climate);
  // Each race present brings its sacred creature (once per race, in player order).
  const sacred: CreatureDef[] = [];
  for (const p of s.players) if (p.civ.sacredCreature && !sacred.some((c) => c.id === p.civ.sacredCreature!.id)) sacred.push(p.civ.sacredCreature);
  const fauna = [...eco.creatures.map((def) => ({ def, origin: eco.climate })), ...sacred.map((def) => ({ def, origin: "sacred" }))];
  for (const { def, origin } of fauna) {
    const herds = Math.max(def.herdsPer128 > 0 ? 1 : 0, Math.round(def.herdsPer128 * area * (s.setup.wildlife ?? 1)));
    for (let h = 0; h < herds; h++) {
      const spot = findHome(s, def, rng);
      if (!spot) continue;
      const size = rng.int(def.herd.min, def.herd.max);
      for (let i = 0; i < size; i++) {
        const t = nearbyWalkable(s, spot.x, spot.y, rng);
        spawnCreature(s, origin, def, t.x, t.y, spot.x, spot.y);
      }
      s.creatureCensus[def.id] = (s.creatureCensus[def.id] ?? 0) + size;
    }
  }
}

function findHome(s: GameSession, def: CreatureDef, rng: GameSession["rng"]) {
  const map = s.map;
  const terrains = new Set(def.terrain.map((t) => TerrainId[t]));
  const lair = def.lairDeposit ? DepositId[def.lairDeposit] : undefined;
  for (let tries = 0; tries < 400; tries++) {
    const x = rng.int(2, map.width - 3);
    const y = rng.int(2, map.height - 3);
    const i = map.idx(x, y);
    if (!terrains.has(map.terrain[i]!) || s.moveCost(x, y) === 0) continue;
    if (s.generated.starts.some((st) => Math.hypot(st.x - x, st.y - y) < START_CLEARANCE)) continue;
    if (lair !== undefined) {
      let near = false;
      for (let dy = -2; dy <= 2 && !near; dy++) for (let dx = -2; dx <= 2 && !near; dx++) if (map.inBounds(x + dx, y + dy) && map.deposit[map.idx(x + dx, y + dy)] === lair) near = true;
      if (!near) continue;
    }
    return { x, y };
  }
  return null;
}

function nearbyWalkable(s: GameSession, x: number, y: number, rng: GameSession["rng"]) {
  for (let tries = 0; tries < 20; tries++) {
    const nx = x + rng.int(-2, 2);
    const ny = y + rng.int(-2, 2);
    if (s.map.inBounds(nx, ny) && s.moveCost(nx, ny) > 0) return { x: nx, y: ny };
  }
  return { x, y };
}

/** `origin`: the ecosystem (climate) or "sacred"; it names the creature's art folder. */
export function spawnCreature(s: GameSession, origin: string, def: CreatureDef, x: number, y: number, homeX: number, homeY: number): Entity {
  const e = s.world.create();
  s.world
    .add(e, Kind, { category: "creature", defId: def.id, civ: `nature:${origin}` })
    .add(e, Position, { x: toFixed(x + 0.5), y: toFixed(y + 0.5) })
    .add(e, Ownership, { player: NATURE })
    .add(e, Health, { current: def.maxHealth, max: def.maxHealth })
    .add(e, Vision, { radiusTiles: 0 })
    .add(e, Renderable, { assetKey: `creatures/${origin}/${def.id}`, radiusTiles: def.size === "huge" ? 0.8 : def.size === "large" ? 0.45 : def.size === "medium" ? 0.35 : 0.25 })
    .add(e, Selectable, true)
    .add(e, Creature, { homeX, homeY, state: "idle", nextDecision: s.tick + (e % DECISION_TICKS) })
    .add(e, CombatState, { cooldown: 0, healCooldown: 0, target: null, chaseX: -1, chaseY: -1, lastHit: -1000 });
  return e;
}

// ───────────────────────── Behaviour ─────────────────────────

export function creatureSystem(s: GameSession) {
  const world = s.world;
  for (const e of world.query(Creature, Position, CombatState)) {
    const def = creatureDef(s, e);
    if (!def) continue;
    const c = world.get(e, Creature)!;
    const cs = world.get(e, CombatState)!;
    if (cs.cooldown > 0) cs.cooldown--;
    const p = world.get(e, Position)!;
    const x = p.x / 1000;
    const y = p.y / 1000;
    const fromHome = Math.hypot(x - c.homeX - 0.5, y - c.homeY - 0.5);

    // Recently struck: flee or fight back depending on temperament.
    const hit = world.get(e, LastAttacker);
    if (hit && s.tick - hit.tick < 3 * s.ticksPerSecond && c.state !== "return") {
      if (def.temperament === "skittish" || def.temperament === "passive" || !def.combat) {
        if (c.state !== "flee") flee(s, e, c, x, y);
        continue;
      }
      if (cs.target === null) cs.target = nearestUnitOf(s, x, y, hit.player, 6);
    }

    // Aggression: predators hunt, territorial beasts and guardians drive off intruders.
    if (cs.target === null && def.combat && def.aggroRange > 0 && (def.temperament === "predator" || def.temperament === "territorial" || def.temperament === "guardian")) {
      const cx = def.temperament === "guardian" ? c.homeX + 0.5 : x;
      const cy = def.temperament === "guardian" ? c.homeY + 0.5 : y;
      cs.target = nearestUnitOf(s, cx, cy, null, def.aggroRange);
    }

    if (cs.target !== null) {
      const t = cs.target;
      const alive = world.isAlive(t) && (world.get(t, Health)?.current ?? 0) > 0;
      if (!alive || fromHome > def.leash) {
        cs.target = null;
        c.state = "return";
        world.remove(e, Movement);
        continue;
      }
      c.state = "fight";
      const tp = world.get(t, Position)!;
      const dist = Math.hypot(tp.x / 1000 - x, tp.y / 1000 - y) - 0.35;
      if (def.combat && dist <= def.combat.range) {
        world.remove(e, Movement);
        if (cs.cooldown === 0) {
          cs.cooldown = Math.max(1, Math.round(def.combat.cooldownSeconds * s.ticksPerSecond));
          cs.lastHit = s.tick;
          applyDamage(s, t, computeDamage(s, def.combat, t), NATURE);
        }
      } else if (!world.has(e, Movement) || s.tick % 20 === 0) {
        const tt = s.tileOf(t);
        s.startPath(e, atTile(tt.x, tt.y));
      }
      continue;
    }

    if (s.tick < c.nextDecision) continue;
    c.nextDecision = s.tick + DECISION_TICKS * (3 + (e % 5));
    if (world.has(e, Movement)) continue;
    if (c.state === "return" || fromHome > def.leash) {
      c.state = "return";
      if (fromHome <= 2) c.state = "idle";
      else s.startPath(e, atTile(c.homeX, c.homeY));
      continue;
    }
    // Wander near home now and then.
    if (s.rng.next() < 0.4) {
      const tx = c.homeX + s.rng.int(-4, 4);
      const ty = c.homeY + s.rng.int(-4, 4);
      if (s.map.inBounds(tx, ty) && s.moveCost(tx, ty) > 0) {
        c.state = "wander";
        s.startPath(e, atTile(tx, ty));
      }
    } else c.state = "idle";
  }
}

function flee(s: GameSession, e: Entity, c: { state: string }, x: number, y: number) {
  const hit = s.world.get(e, LastAttacker)!;
  // Run away from the nearest unit of whoever struck us.
  const threat = nearestUnitOf(s, x, y, hit.player, 12);
  const tp = threat === null ? null : s.world.get(threat, Position)!;
  const dx = tp ? x - tp.x / 1000 : 1;
  const dy = tp ? y - tp.y / 1000 : 0;
  const d = Math.hypot(dx, dy) || 1;
  const tx = Math.round(x + (dx / d) * 7);
  const ty = Math.round(y + (dy / d) * 7);
  c.state = "flee";
  if (s.map.inBounds(tx, ty) && s.moveCost(tx, ty) > 0) s.startPath(e, atTile(tx, ty));
}

/** Nearest living unit (not building, not creature) within `r`, optionally of one player. */
function nearestUnitOf(s: GameSession, x: number, y: number, player: number | null, r: number): Entity | null {
  let best: Entity | null = null;
  let bestD = Infinity;
  for (const u of s.world.query(Health, Ownership, Position)) {
    const owner = s.world.get(u, Ownership)!.player;
    if (owner === NATURE || (player !== null && owner !== player) || s.world.has(u, Footprint)) continue;
    if ((s.world.get(u, Health)!.current ?? 0) <= 0) continue;
    const q = s.world.get(u, Position)!;
    const d = Math.hypot(q.x / 1000 - x, q.y / 1000 - y);
    if (d <= r && d < bestD) ((bestD = d), (best = u));
  }
  return best;
}

// ───────────────────────── Hunting, carcasses, regrowth ─────────────────────────

/** Worker hunting: walk to the animal, work a few seconds, then butcher the carcass. */
export function huntStep(s: GameSession, e: Entity, w: { tasks: WorkerTask[]; state: string }, task: Extract<WorkerTask, { type: "hunt" }>) {
  const prey = task.target;
  const def = s.world.isAlive(prey) ? creatureDef(s, prey) : undefined;
  if (!def || !def.huntable || (s.world.get(prey, Health)?.current ?? 0) <= 0) {
    s.dropTask(e, w);
    return;
  }
  const p = s.world.get(e, Position)!;
  const q = s.world.get(prey, Position)!;
  const dist = Math.hypot(p.x - q.x, p.y - q.y) / 1000;
  if (dist > 1.5) {
    w.state = "moving";
    const t = s.tileOf(prey);
    if (!s.world.has(e, Movement) || s.tick % 20 === 0) s.startPath(e, adjacentToRect(t.x, t.y, 1, 1));
    return;
  }
  s.world.remove(e, Movement);
  w.state = "hunting";
  task.work = (task.work ?? 0) + 1;
  if (task.work < HUNT_SECONDS * s.ticksPerSecond) return;
  // The kill: the carcass appears where the animal fell and the hunter starts butchering it.
  const t = s.tileOf(prey);
  const owner = s.world.get(e, Ownership)!.player;
  s.world.add(prey, LastAttacker, { player: owner, tick: s.tick });
  s.world.get(prey, Health)!.current = 0;
  const spot = carcassSpot(s, t.x, t.y);
  if (spot && def.yields) {
    w.tasks[0] = { type: "gather", x: spot.x, y: spot.y, deposit: DepositId[def.yields.deposit]! };
  } else s.dropTask(e, w);
}

function carcassSpot(s: GameSession, x: number, y: number) {
  for (let r = 0; r <= 2; r++)
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        const nx = x + dx;
        const ny = y + dy;
        if (!s.map.inBounds(nx, ny)) continue;
        const i = s.map.idx(nx, ny);
        if (s.map.deposit[i] === 0 && s.occupancy[i] === 0 && !terrainDef(s.map.terrain[i]!).water && s.moveCost(nx, ny) > 0) return { x: nx, y: ny };
      }
  return null;
}

/** Called when a creature dies: leaves its carcass and shames whoever killed a sacred beast. */
export function onCreatureDeath(s: GameSession, e: Entity) {
  const def = creatureDef(s, e);
  if (!def) return;
  const t = s.tileOf(e);
  if (def.yields) {
    const spot = carcassSpot(s, t.x, t.y);
    if (spot) {
      const i = s.map.idx(spot.x, spot.y);
      s.map.deposit[i] = DepositId[def.yields.deposit]!;
      s.map.depositAmount[i] = def.yields.amount;
      s.mapVersion++;
      s.dirtyTiles.add(i);
    }
  }
  const killer = s.world.get(e, LastAttacker)?.player;
  if (def.sacredTo && killer !== undefined && killer >= 0) {
    const kp = s.players[killer];
    if (kp && kp.civ.race === def.sacredTo) {
      const res = kp.civ.racialResource;
      kp.resources[res] = Math.max(0, (kp.resources[res] ?? 0) - SHAME);
      s.emit({ type: "sacred-slain", tick: s.tick, player: killer, name: def.name, lost: SHAME, resource: res });
    }
  }
}

/** Every two minutes, species below their original numbers breed one young near a survivor. */
export function regrowthSystem(s: GameSession) {
  if (s.tick === 0 || s.tick % (REGROW_SECONDS * s.ticksPerSecond) !== 0) return;
  const alive = new Map<string, Entity[]>();
  for (const e of s.world.query(Creature, Kind)) {
    const id = s.world.get(e, Kind)!.defId;
    alive.set(id, [...(alive.get(id) ?? []), e]);
  }
  for (const [id, initial] of Object.entries(s.creatureCensus)) {
    const living = alive.get(id) ?? [];
    if (living.length === 0 || living.length >= initial) continue;
    const parent = living[s.rng.int(0, living.length - 1)]!;
    const def = creatureDef(s, parent)!;
    const home = s.world.get(parent, Creature)!;
    const t = s.tileOf(parent);
    spawnCreature(s, s.world.get(parent, Kind)!.civ!.replace(/^nature:/, ""), def, t.x, t.y, home.homeX, home.homeY);
    s.emit({ type: "creature-born", tick: s.tick, player: NATURE, name: def.name });
  }
}

/** Creature info for the HUD. */
export function creatureCard(s: GameSession, e: Entity) {
  const def = creatureDef(s, e);
  if (!def) return null;
  return {
    id: def.id,
    name: def.name,
    description: def.description,
    habitat: def.habitat,
    diet: def.diet,
    size: def.size,
    temperament: def.temperament,
    rarity: def.rarity,
    lifespanYears: def.lifespanYears,
    huntable: def.huntable,
    yields: def.yields ?? null,
    culturalSignificance: def.culturalSignificance,
    sacredTo: def.sacredTo ?? null,
    state: s.world.get(e, Creature)!.state,
    attack: def.combat?.attack ?? 0,
  };
}

/** Units that should automatically fight a creature (predators only). */
export function isAutoTarget(s: GameSession, e: Entity): boolean {
  return creatureDef(s, e)?.temperament === "predator";
}

export const hasOrder = (s: GameSession, e: Entity) => s.world.has(e, Order) || s.world.has(e, Worker);
