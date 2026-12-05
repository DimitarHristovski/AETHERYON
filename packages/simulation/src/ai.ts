/**
 * AI kingdoms. A utility-driven controller that plays the same game as a human: every think cycle it
 * reads its kingdom's state and issues ordinary commands through `GameSession.execute`, so it obeys
 * every rule (costs, placement, housing, pathing). Difficulty changes how often and how well it
 * decides; it never grants resources. Deterministic: no wall-clock time, no unseeded randomness.
 *
 * Known limitation until fog of war exists: the AI can see the whole map.
 */
import type { BuildingDef } from "@aetheryon/game-config";
import { BuildingState, Construction, Footprint, Kind, Order, Ownership, Position, Production, Raider, ResearchState, Worker, type Entity } from "@aetheryon/game-engine";
import { nextAgeStatus, researchOptions } from "./civilization";
import { isEnemy } from "./diplomacy";

import { DepositId } from "@aetheryon/terrain-engine";
import { seatsOf } from "./conquest";
import { findDepositNear } from "./economy";
import type { GameSession, PlayerState } from "./session";

export type AiDifficulty = "easy" | "normal" | "hard";
export type AiAggression = "passive" | "balanced" | "aggressive";
export type AiSetup = { enabled?: boolean; difficulty?: AiDifficulty; aggression?: AiAggression };

export type AiState = {
  difficulty: AiDifficulty;
  aggression: AiAggression;
  phase: "growing" | "attacking" | "defending";
  /** Units of the current attack wave and its size when it set out. */
  wave: Entity[];
  waveSize: number;
  target: Entity | null;
  /** Army size needed before the next attack (grows after a failed wave). */
  attackAt: number;
  thinkOffset: number;
  lastThink: number;
};

const PROFILE = {
  easy: { thinkTicks: 80, workers: 10, parallelBuilds: 1, peaceSeconds: 600, armyCap: 10 },
  normal: { thinkTicks: 40, workers: 14, parallelBuilds: 1, peaceSeconds: 420, armyCap: 16 },
  hard: { thinkTicks: 20, workers: 18, parallelBuilds: 2, peaceSeconds: 300, armyCap: 24 },
} as const;

const AGGRESSION = {
  passive: { attackAt: 14, peaceShift: 300 },
  balanced: { attackAt: 9, peaceShift: 0 },
  aggressive: { attackAt: 6, peaceShift: -120 },
} as const;

const RETREAT_RATIO = 0.35;
const SPOT_CHECK_BUDGET = 1300;

export function createAiState(setup: AiSetup | undefined, index: number): AiState {
  const difficulty = setup?.difficulty ?? "normal";
  const aggression = setup?.aggression ?? "balanced";
  return {
    difficulty,
    aggression,
    phase: "growing",
    wave: [],
    waveSize: 0,
    target: null,
    attackAt: AGGRESSION[aggression].attackAt,
    thinkOffset: (index * 7) % PROFILE[difficulty].thinkTicks,
    lastThink: -1,
  };
}

export function aiSystem(s: GameSession) {
  for (const p of s.players) {
    if (!p.ai || p.defeated) continue;
    const profile = PROFILE[p.ai.difficulty];
    if ((s.tick + p.ai.thinkOffset) % profile.thinkTicks !== 0) continue;
    p.ai.lastThink = s.tick;
    think(s, p);
  }
}

// ───────────────────────── Perception ─────────────────────────

type View = {
  seat: Entity;
  seatX: number;
  seatY: number;
  workers: Entity[];
  idleWorkers: Entity[];
  army: Entity[];
  buildings: Map<string, Entity[]>;
  constructing: number;
};

function perceive(s: GameSession, p: PlayerState): View | null {
  const seat = seatsOf(s, p.index)[0];
  if (seat === undefined) return null;
  const sp = s.world.get(seat, Position)!;
  const world = s.world;
  const workers: Entity[] = [];
  const idleWorkers: Entity[] = [];
  const army: Entity[] = [];
  const buildings = new Map<string, Entity[]>();
  let constructing = 0;
  for (const e of world.query(Kind, Ownership)) {
    if (world.get(e, Ownership)!.player !== p.index) continue;
    if (world.has(e, Footprint)) {
      const id = world.get(e, Kind)!.defId;
      buildings.set(id, [...(buildings.get(id) ?? []), e]);
      if (world.has(e, Construction)) constructing++;
    } else if (world.has(e, Worker)) {
      workers.push(e);
      if (world.get(e, Worker)!.tasks.length === 0) idleWorkers.push(e);
    } else if (world.has(e, Order) && !world.has(e, Raider) && s.unitDef(e)?.role !== "scout") army.push(e);
  }
  return { seat, seatX: sp.x / 1000, seatY: sp.y / 1000, workers, idleWorkers, army, buildings, constructing };
}

const count = (v: View, id: string) => v.buildings.get(id)?.length ?? 0;
const complete = (s: GameSession, v: View, id: string) => (v.buildings.get(id) ?? []).filter((b) => (s.world.get(b, BuildingState)?.tier ?? 0) > 0);

// ───────────────────────── Decision cycle ─────────────────────────

function think(s: GameSession, p: PlayerState) {
  const v = perceive(s, p);
  if (!v) return;
  const ai = p.ai!;
  const profile = PROFILE[ai.difficulty];

  defend(s, p, v);
  tuneEconomy(s, p, v);
  staffSites(s, p, v);
  trainWorkers(s, p, v, profile.workers);
  if (v.constructing < profile.parallelBuilds) build(s, p, v);
  trainArmy(s, p, v, profile.armyCap);
  develop(s, p, v);
  if (ai.phase !== "defending") campaign(s, p, v, profile.peaceSeconds + AGGRESSION[ai.aggression].peaceShift);
}

/** Enemy soldiers inside our lands draw the whole army. */
function defend(s: GameSession, p: PlayerState, v: View) {
  const ai = p.ai!;
  const radius = (s.defOf(v.seat)?.territoryRadius ?? 9) + 4;
  let intruder: Entity | null = null;
  let best = Infinity;
  for (const e of s.world.query(Order, Ownership, Position)) {
    if (!isEnemy(s, p.index, s.world.get(e, Ownership)!.player)) continue;
    const q = s.world.get(e, Position)!;
    const d = Math.hypot(q.x / 1000 - v.seatX, q.y / 1000 - v.seatY);
    if (d <= radius && d < best) ((best = d), (intruder = e));
  }
  if (intruder !== null) {
    if (ai.phase === "attacking") ai.wave = [];
    ai.phase = "defending";
    const t = s.tileOf(intruder);
    if (v.army.length > 0) s.execute({ type: "order", player: p.index, units: v.army, order: "attack-move", x: t.x, y: t.y, formation: "loose" });
  } else if (ai.phase === "defending") {
    ai.phase = "growing";
    rallyHome(s, p, v);
  }
}

/** Every construction site gets builders: idle workers first, otherwise the nearest gatherers. */
function staffSites(s: GameSession, p: PlayerState, v: View) {
  for (const site of [...v.buildings.values()].flat()) {
    if (!s.world.has(site, Construction)) continue;
    const want = Math.min(2, s.defOf(site)?.maxBuilders ?? 1);
    const have = s.workersAssigned(site, "build");
    if (have >= want) continue;
    const sp = s.world.get(site, Position)!;
    const candidates = v.workers
      .filter((w) => {
        const t = s.world.get(w, Worker)!.tasks[0];
        return !t || t.type === "gather";
      })
      .sort((a, b) => {
        const idleA = s.world.get(a, Worker)!.tasks.length === 0 ? 0 : 1;
        const idleB = s.world.get(b, Worker)!.tasks.length === 0 ? 0 : 1;
        const pa = s.world.get(a, Position)!;
        const pb = s.world.get(b, Position)!;
        return idleA - idleB || Math.hypot(pa.x - sp.x, pa.y - sp.y) - Math.hypot(pb.x - sp.x, pb.y - sp.y) || a - b;
      });
    const chosen = candidates.slice(0, want - have);
    if (chosen.length > 0) s.execute({ type: "assign", player: p.index, units: chosen, target: site });
  }
}

function rallyHome(s: GameSession, p: PlayerState, v: View) {
  if (v.army.length === 0) return;
  s.execute({ type: "order", player: p.index, units: v.army, order: "guard", target: v.seat });
}

function tuneEconomy(s: GameSession, p: PlayerState, v: View) {
  const r = p.resources;
  const farms = count(v, "farm");
  s.execute({
    type: "set-economy",
    player: p.index,
    autoAssign: true,
    priorities: {
      food: (r.food ?? 0) < 150 || farms < 2 ? 5 : 3,
      wood: (r.wood ?? 0) < 200 ? 5 : 3,
      stone: (r.stone ?? 0) < 120 ? 3 : 2,
      iron: complete(s, v, "barracks").length > 0 ? 2 : 1,
      gold: (r.gold ?? 0) < 150 ? 2 : 1,
    },
  });
}

function queueLength(s: GameSession, b: Entity) {
  return s.world.get(b, Production)?.queue.length ?? 0;
}

function trainWorkers(s: GameSession, p: PlayerState, v: View, target: number) {
  if (v.workers.length >= target || queueLength(s, v.seat) >= 2) return;
  // Do not grow faster than the fields can feed.
  if (p.economy.starvingTicks > 0 || (p.resources.food ?? 0) < 120) return;
  const pop = s.population(p.index);
  if (pop.used >= pop.capacity) return;
  const worker = p.civ.units.find((u) => u.role === "worker");
  if (worker && !s.missingResources(p.index, worker.cost)) s.execute({ type: "train", player: p.index, building: v.seat, unit: worker.id });
}

// ───────────────────────── Construction ─────────────────────────

function build(s: GameSession, p: PlayerState, v: View) {
  const pop = s.population(p.index);
  const has = (id: string) => count(v, id) > 0;
  const near = (kind: number) => findDepositNear(s, Math.floor(v.seatX), Math.floor(v.seatY), kind, 12) !== null;
  const storage = s.storageCapacity(p.index);
  const full = ["wood", "stone", "food"].some((r) => (p.resources[r] ?? 0) >= storage * 0.9);
  const needs: [boolean, string][] = [
    [count(v, "farm") < 1 || (p.economy.starvingTicks > 0 && count(v, "farm") < 6), "farm"],
    [pop.capacity - pop.used <= 2, "house"],
    [count(v, "farm") < Math.max(2, Math.ceil(pop.used / 5)), "farm"],
    [!has("lumber-camp") && near(DepositId.wood!), "lumber-camp"],
    [!has("quarry") && near(DepositId.stone!), "quarry"],
    [!has("barracks") && v.workers.length >= 8, "barracks"],
    [!has("archery-range") && complete(s, v, "barracks").length > 0, "archery-range"],
    [!has("watchtower") && complete(s, v, "barracks").length > 0, "watchtower"],
    [!has("mine") && near(DepositId.iron!) && has("barracks"), "mine"],
    [full && count(v, "warehouse") < 2, "warehouse"],
    [!has("stables") && v.army.length >= 6 && p.ai!.difficulty !== "easy" && p.age >= 2, "stables"],
    [!has("siege-workshop") && enemyHasWalls(s, p) && has("barracks") && p.age >= 2, "siege-workshop"],
    [!has("blacksmith") && complete(s, v, "barracks").length > 0, "blacksmith"],
    [!has("basilica") && p.age >= 2, "basilica"],
    [!has("mage-tower") && p.age >= 2 && has("basilica"), "mage-tower"],
    [!has("royal-court") && p.age >= 3, "royal-court"],
  ];
  let cramped = false;
  for (const [wanted, id] of needs) {
    if (!wanted) continue;
    const def = p.civ.buildings.find((b) => b.id === id);
    if (!def || s.missingResources(p.index, def.tiers[0]!.cost)) continue;
    const spot = findSpot(s, p, v, def, true) ?? findSpot(s, p, v, def, false);
    if (!spot) {
      cramped = true;
      continue;
    }
    const r = s.execute({ type: "place", player: p.index, building: id, x: spot.x, y: spot.y });
    if (r.ok) return;
  }
  // No room for what we need: push the border out with a watchtower on unclaimed land.
  if (cramped) expand(s, p, v);
}

/** Places a watchtower just beyond the border, where it claims new buildable land. */
function expand(s: GameSession, p: PlayerState, v: View) {
  const tower = p.civ.buildings.find((b) => b.id === "watchtower");
  if (!tower || s.missingResources(p.index, tower.tiers[0]!.cost)) return;
  const unfinished = (v.buildings.get("watchtower") ?? []).some((b) => s.world.has(b, Construction));
  if (unfinished) return;
  const cx = Math.floor(v.seatX);
  const cy = Math.floor(v.seatY);
  let best: { x: number; y: number; score: number } | null = null;
  for (let r = 8; r <= 16; r++)
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const x = cx + dx;
        const y = cy + dy;
        if (!s.checkPlacement(p.index, "watchtower", x, y).ok) continue;
        // Prefer spots that would claim the most buildable, unclaimed ground.
        let gain = 0;
        for (let yy = y - 4; yy <= y + 5; yy++)
          for (let xx = x - 4; xx <= x + 5; xx++) {
            if (!s.map.inBounds(xx, yy)) continue;
            const i = s.map.idx(xx, yy);
            if (s.map.owner[i] === -1 && s.map.isBuildable(xx, yy)) gain++;
          }
        if (!best || gain > best.score) best = { x, y, score: gain };
      }
  if (best && best.score > 8) s.execute({ type: "place", player: p.index, building: "watchtower", x: best.x, y: best.y });
}

/** Nearest valid spot around the seat; with `lanes`, keeps a one-tile path free around the building. */
function findSpot(s: GameSession, p: PlayerState, v: View, def: BuildingDef, lanes: boolean) {
  let checks = 0;
  const cx = Math.floor(v.seatX);
  const cy = Math.floor(v.seatY);
  for (let r = 3; r <= 16; r++)
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        if (++checks > SPOT_CHECK_BUDGET) return null;
        const x = cx + dx;
        const y = cy + dy;
        if (!s.checkPlacement(p.index, def.id, x, y).ok) continue;
        if (lanes && !laneClear(s, x, y, def.footprint.w, def.footprint.h)) continue;
        return { x, y };
      }
  return null;
}

function laneClear(s: GameSession, x: number, y: number, w: number, h: number) {
  for (let yy = y - 1; yy <= y + h; yy++)
    for (let xx = x - 1; xx <= x + w; xx++) {
      const inside = xx >= x && xx < x + w && yy >= y && yy < y + h;
      if (!inside && s.map.inBounds(xx, yy) && s.occupancy[s.map.idx(xx, yy)] !== 0) return false;
    }
  return true;
}

function enemyHasWalls(s: GameSession, p: PlayerState) {
  for (const e of s.world.query(Footprint, Ownership)) {
    if (s.world.get(e, Ownership)!.player === p.index) continue;
    if (s.defOf(e)?.wall) return true;
  }
  return false;
}

// ───────────────────────── Army ─────────────────────────

/** Desired share of each unit in the army, and where it is trained. */
const ARMY_MIX: [unit: string, weight: number, building: string][] = [
  ["pikeman", 3, "barracks"],
  ["militia", 2, "barracks"],
  ["man-at-arms", 2, "barracks"],
  ["longbowman", 3, "archery-range"],
  ["knight", 2, "stables"],
  ["catapult", 1, "siege-workshop"],
];

function trainArmy(s: GameSession, p: PlayerState, v: View, cap: number) {
  const queued = [...v.buildings.values()].flat().reduce((n, b) => n + (s.world.get(b, Production)?.queue.filter((u) => u !== "worker").length ?? 0), 0);
  if (v.army.length + queued >= cap) return;
  const pop = s.population(p.index);
  if (pop.used + 1 >= pop.capacity) return;
  const have = new Map<string, number>();
  for (const e of v.army) {
    const id = s.world.get(e, Kind)!.defId;
    have.set(id, (have.get(id) ?? 0) + 1);
  }
  const options = ARMY_MIX.map(([unit, weight, building]) => ({ unit, building, score: (have.get(unit) ?? 0) / weight }))
    .filter((o) => p.civ.units.some((u) => u.id === o.unit))
    .sort((a, b) => a.score - b.score || a.unit.localeCompare(b.unit));
  for (const o of options) {
    const b = complete(s, v, o.building).find((e) => queueLength(s, e) < 2);
    if (b === undefined) continue;
    const r = s.execute({ type: "train", player: p.index, building: b, unit: o.unit });
    if (r.ok) return;
  }
}

/** Attack when strong enough; retreat when the wave is broken. */
function campaign(s: GameSession, p: PlayerState, v: View, peaceSeconds: number) {
  const ai = p.ai!;
  if (ai.phase === "attacking") {
    const alive = ai.wave.filter((e) => s.world.isAlive(e));
    ai.wave = alive;
    const targetOwner = ai.target === null ? undefined : s.world.get(ai.target, Ownership)?.player;
    const targetGone = ai.target === null || !s.world.isAlive(ai.target) || targetOwner === undefined || !isEnemy(s, p.index, targetOwner);
    if (alive.length < ai.waveSize * RETREAT_RATIO || targetGone) {
      if (!targetGone) ai.attackAt += 2; // learn: come back stronger
      ai.phase = "growing";
      ai.target = null;
      if (alive.length > 0) s.execute({ type: "order", player: p.index, units: alive, order: "retreat" });
      return;
    }
    // Keep idle wave members pressing the attack.
    const idle = alive.filter((e) => s.world.get(e, Order)!.type === "idle");
    const t = s.world.get(ai.target!, Footprint)!;
    if (idle.length > 0) s.execute({ type: "order", player: p.index, units: idle, order: "attack-move", x: t.x, y: t.y, formation: "loose" });
    return;
  }
  if (s.tick < peaceSeconds * s.ticksPerSecond || v.army.length < ai.attackAt) return;
  const target = nearestEnemySeat(s, p, v);
  if (target === null) return;
  const t = s.world.get(target, Footprint)!;
  const r = s.execute({ type: "order", player: p.index, units: v.army, order: "attack-move", x: t.x, y: t.y, formation: "square" });
  if (!r.ok) return;
  ai.phase = "attacking";
  ai.wave = [...v.army];
  ai.waveSize = v.army.length;
  ai.target = target;
  s.emit({ type: "ai-attack", tick: s.tick, player: s.world.get(target, Ownership)!.player, attacker: p.index, size: v.army.length });
}

function nearestEnemySeat(s: GameSession, p: PlayerState, v: View): Entity | null {
  let best: Entity | null = null;
  let bestD = Infinity;
  for (const other of s.players) {
    if (other.index === p.index || other.defeated || !isEnemy(s, p.index, other.index)) continue;
    for (const seat of seatsOf(s, other.index)) {
      const q = s.world.get(seat, Position)!;
      const d = Math.hypot(q.x / 1000 - v.seatX, q.y / 1000 - v.seatY);
      if (d < bestD) ((bestD = d), (best = seat));
    }
  }
  return best;
}

// ───────────────────────── Ages and research ─────────────────────────

const RESEARCH_ORDER = ["agriculture", "craft", "administration", "military", "magic", "religion"];

/** Advance ages when ready, upgrade the seat for the next age, and research what it can afford. */
function develop(s: GameSession, p: PlayerState, v: View) {
  if (p.economy.starvingTicks > 0) return;
  const status = nextAgeStatus(s, p.index);
  if (status && status.ready && !p.ageProgress) {
    s.execute({ type: "advance-age", player: p.index });
    return;
  }
  // The Kingdom age needs an Established Town Hall.
  const seatTier = s.world.get(v.seat, BuildingState)?.tier ?? 1;
  if (p.age >= 2 && seatTier < 2 && !s.world.has(v.seat, Construction) && s.upgradeInfo(v.seat).available) {
    s.execute({ type: "upgrade", player: p.index, building: v.seat });
    return;
  }
  // Essentials first: no research until a barracks stands, and keep a reserve after paying.
  if (complete(s, v, "barracks").length === 0) return;
  const RESERVE = 100;
  const leavesReserve = (cost: Record<string, number>) => Object.entries(cost).every(([k, n]) => (p.resources[k] ?? 0) - n >= RESERVE);
  const buildings = [...v.buildings.values()].flat().filter((b) => (s.world.get(b, BuildingState)?.tier ?? 0) > 0 && !s.world.has(b, ResearchState));
  const options = buildings
    .flatMap((b) => researchOptions(s, b).filter((r) => !r.reason && leavesReserve(r.cost)).map((r) => ({ b, r })))
    .sort((a, b) => RESEARCH_ORDER.indexOf(a.r.category) - RESEARCH_ORDER.indexOf(b.r.category) || a.r.id.localeCompare(b.r.id));
  const pick = options[0];
  if (pick) s.execute({ type: "research", player: p.index, building: pick.b, research: pick.r.id });
}
