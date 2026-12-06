/**
 * Economy systems: gathering and transport, farming, unit training, population and automatic
 * worker assignment. Pure simulation code: deterministic, integer arithmetic, no rendering.
 */
import { SEASON_SECONDS, SEASONS, type CropDef, type Season } from "@aetheryon/game-config";
import {
  BuildingState,
  Carrying,
  Construction,
  Farming,
  Footprint,
  Kind,
  Movement,
  Ownership,
  Position,
  Production,
  Raider,
  Worker,
  type Entity,
  type WorkerTask,
} from "@aetheryon/game-engine";
import { adjacentToRect } from "@aetheryon/pathfinding-engine";
import { DEPOSITS, DepositId, TerrainId } from "@aetheryon/terrain-engine";
import { applyRally } from "./military";
import { ageName, mods, unitUpkeep } from "./civilization";
import type { GameSession } from "./session";

export const AUTO_ASSIGN_TICKS = 40;
/** Deposit kind → stored resource. */
export const DEPOSIT_RESOURCE: Record<number, string> = {
  [DepositId.wood!]: "wood",
  [DepositId.stone!]: "stone",
  [DepositId.iron!]: "iron",
  [DepositId.gold!]: "gold",
  [DepositId.crystal!]: "crystals",
  [DepositId.herbs!]: "herbs",
  [DepositId.fish!]: "food",
  [DepositId.game!]: "food",
  [DepositId.hides!]: "leather",
};
/** How far a worker looks for the next deposit of the same kind once one runs out. */
const NEXT_DEPOSIT_RADIUS = 8;
/** Renewable deposits regrow toward this amount, one unit every REGROW_TICKS ticks. */
const RENEWABLE_CAP = 160;
const REGROW_TICKS = 100;
const BLIGHT_CHANCE = 0.04;
const STORAGE_WARN_TICKS = 600;
const NATURAL_GROWTH_FOOD = 25;
const MAX_TRAINING_QUEUE = 5;

type GatherTask = Extract<WorkerTask, { type: "gather" }>;
type FarmTask = Extract<WorkerTask, { type: "farm" }>;

// ───────────────────────── Seasons and climate ─────────────────────────

export function seasonAt(s: GameSession, tick = s.tick): Season {
  return SEASONS[Math.floor(tick / (SEASON_SECONDS * s.ticksPerSecond)) % SEASONS.length]!;
}

/** Ticks until the next season begins. */
export function ticksToNextSeason(s: GameSession): number {
  const len = SEASON_SECONDS * s.ticksPerSecond;
  return len - (s.tick % len);
}

const CLIMATE_FACTOR: Record<string, number> = { temperate: 100, cold: 60, arid: 75, tropical: 110, volcanic: 80 };

/**
 * Growth per tick in millionths of full ripeness for a crop on a farm right now.
 * Depends on season, climate, soil fertility, water and the farm's irrigation tier.
 */
export function growthPerTick(s: GameSession, farm: Entity, crop: CropDef): number {
  const f = s.world.get(farm, Farming)!;
  const season = crop.seasons[seasonAt(s)];
  if (season === 0) return 0;
  const climate = s.generated.config.climate;
  let climatePct = CLIMATE_FACTOR[climate] ?? 100;
  if (climate === "cold" && crop.coldHardy) climatePct = 100;
  const fertilityPct = Math.max(40, Math.min(130, Math.round((f.fertility * 100) / 70)));
  const waterPct = 70 + Math.min(30, Math.round((f.water * 30) / 50));
  const tier = s.world.get(farm, BuildingState)?.tier ?? 1;
  const bonus = s.defOf(farm)?.tiers[tier - 1]?.cropGrowthBonus ?? 0;
  const base = 1_000_000 / (crop.growSeconds * s.ticksPerSecond);
  const owner = s.players[s.world.get(farm, Ownership)!.player];
  const research = owner ? mods(owner).cropGrowth : 0;
  return Math.max(1, Math.round((base * season * climatePct * fertilityPct * waterPct * (100 + bonus) * (100 + research)) / 100 ** 6));
}

// ───────────────────────── Drop-off and storage ─────────────────────────

/** Nearest completed drop-off of the worker's owner that accepts `resource`. */
export function nearestDropOff(s: GameSession, worker: Entity, resource: string): Entity | undefined {
  const owner = s.world.get(worker, Ownership)!.player;
  const p = s.world.get(worker, Position)!;
  let best: Entity | undefined;
  let bestD = Infinity;
  for (const b of s.world.query(Footprint, BuildingState, Ownership)) {
    if (s.world.get(b, Ownership)!.player !== owner || s.world.get(b, BuildingState)!.tier === 0) continue;
    const accepts = s.defOf(b)?.dropOff ?? [];
    if (!accepts.includes("*") && !accepts.includes(resource)) continue;
    const q = s.world.get(b, Position)!;
    const d = Math.hypot(q.x - p.x, q.y - p.y);
    if (d < bestD) ((bestD = d), (best = b));
  }
  return best;
}

/** Storage limit per stored resource; unlimited in sandbox games. */
export function storageLimit(s: GameSession, player: number): number {
  return s.setup.sandbox ? Number.POSITIVE_INFINITY : s.storageCapacity(player);
}

/** Adds gathered resources up to the storage limit; returns how much was stored. */
function store(s: GameSession, player: number, resource: string, amount: number): number {
  const res = s.players[player]!.resources;
  const room = Math.max(0, storageLimit(s, player) - (res[resource] ?? 0));
  const stored = Math.min(room, amount);
  res[resource] = (res[resource] ?? 0) + stored;
  if (stored < amount) {
    const eco = s.players[player]!.economy;
    if ((eco.storageWarned[resource] ?? -Infinity) + STORAGE_WARN_TICKS <= s.tick) {
      eco.storageWarned[resource] = s.tick;
      s.emit({ type: "storage-full", tick: s.tick, player, resource });
    }
  }
  return stored;
}

/** Walks to the nearest suitable drop-off and unloads. Returns true while delivery is in progress. */
function deliver(s: GameSession, e: Entity, w: { state: string }): "delivering" | "done" | "no-drop-off" {
  const carry = s.world.get(e, Carrying);
  if (!carry || carry.amount === 0) return "done";
  const drop = nearestDropOff(s, e, carry.resource);
  if (drop === undefined) return "no-drop-off";
  const f = s.world.get(drop, Footprint)!;
  w.state = "delivering";
  if (s.isAdjacent(e, f)) {
    store(s, s.world.get(e, Ownership)!.player, carry.resource, carry.amount);
    s.world.remove(e, Carrying);
    return "done";
  }
  if (!s.world.has(e, Movement)) s.startPath(e, adjacentToRect(f.x, f.y, f.w, f.h));
  return "delivering";
}

// ───────────────────────── Workers: gathering and farming ─────────────────────────

export function economyWorker(s: GameSession, e: Entity, w: { tasks: WorkerTask[]; state: string }, task: GatherTask | FarmTask) {
  if (task.type === "gather") gatherStep(s, e, w, task);
  else farmStep(s, e, w, task);
}

function gatherRate(s: GameSession, e: Entity, resource: string): number {
  const base = s.unitDef(e)?.gatherPerMinute[resource] ?? 0;
  const p = s.players[s.world.get(e, Ownership)!.player];
  return p ? Math.round((base * (100 + (mods(p).gather[resource] ?? 0))) / 100) : base;
}

function carryCapacity(s: GameSession, e: Entity): number {
  const base = s.unitDef(e)?.carryCapacity ?? 0;
  const p = s.players[s.world.get(e, Ownership)!.player];
  return base > 0 && p ? base + mods(p).carry : base;
}

/** Idle → travel → gather → carry → deposit → repeat; moves on to nearby deposits when one runs out. */
function gatherStep(s: GameSession, e: Entity, w: { tasks: WorkerTask[]; state: string }, task: GatherTask) {
  const map = s.map;
  const resource = DEPOSIT_RESOURCE[task.deposit];
  if (!resource || gatherRate(s, e, resource) === 0 || carryCapacity(s, e) === 0) {
    s.dropTask(e, w);
    return;
  }
  const carry = s.world.get(e, Carrying);
  const full = !!carry && carry.amount >= carryCapacity(s, e);
  const wrongLoad = !!carry && carry.resource !== resource && carry.amount > 0;
  const i = map.idx(task.x, task.y);
  let available = map.deposit[i] === task.deposit && map.depositAmount[i]! > 0;

  if (!available && !task.exhausted) {
    const next = findDepositNear(s, task.x, task.y, task.deposit, NEXT_DEPOSIT_RADIUS, e);
    if (next) {
      task.x = next.x;
      task.y = next.y;
      available = true;
      s.world.remove(e, Movement);
    } else task.exhausted = true;
  }

  if (full || wrongLoad || (!available && carry && carry.amount > 0)) {
    const r = deliver(s, e, w);
    if (r === "no-drop-off") {
      s.emit({ type: "no-drop-off", tick: s.tick, player: s.world.get(e, Ownership)!.player, unit: e, resource: carry!.resource });
      s.dropTask(e, w);
    }
    return;
  }
  if (!available) {
    s.dropTask(e, w);
    return;
  }
  if (!s.isAdjacent(e, { x: task.x, y: task.y, w: 1, h: 1 })) {
    w.state = "moving";
    if (!s.world.has(e, Movement) && s.startPath(e, adjacentToRect(task.x, task.y, 1, 1)) === "unreachable") s.dropTask(e, w);
    return;
  }
  w.state = "gathering";
  let c = carry;
  if (!c) s.world.add(e, Carrying, (c = { resource, amount: 0, frac: 0 }));
  // Exact integer accounting: `frac` counts per-minute units; one resource unit per minute of ticks.
  const perUnit = 60 * s.ticksPerSecond;
  c.frac += gatherRate(s, e, resource);
  while (c.frac >= perUnit && c.amount < carryCapacity(s, e) && map.depositAmount[i]! > 0) {
    c.frac -= perUnit;
    c.amount++;
    map.depositAmount[i]!--;
  }
  if (map.depositAmount[i] === 0) depleteTile(s, i);
}

/** A deposit ran out: clear it (felled forest becomes a clearing) and mark the tile for redraw. */
function depleteTile(s: GameSession, i: number) {
  const map = s.map;
  const kind = map.deposit[i]!;
  if (DEPOSITS[kind]?.renewable && kind !== DepositId.wood) return; // herbs and fish regrow in place
  map.deposit[i] = 0;
  if (kind === DepositId.wood && (map.terrain[i] === TerrainId.forest || map.terrain[i] === TerrainId.jungle)) {
    map.terrain[i] = TerrainId.grassland!;
  }
  s.mapVersion++;
  s.dirtyTiles.add(i);
}

/** Nearest tile within `radius` holding a deposit of `kind`, scanning in a deterministic order. */
export function findDepositNear(s: GameSession, cx: number, cy: number, kind: number, radius: number, worker?: Entity) {
  const map = s.map;
  const player = worker === undefined ? -1 : s.world.get(worker, Ownership)!.player;
  let best: { x: number; y: number } | null = null;
  let bestD = Infinity;
  for (let y = cy - radius; y <= cy + radius; y++)
    for (let x = cx - radius; x <= cx + radius; x++) {
      if (!map.inBounds(x, y)) continue;
      const i = map.idx(x, y);
      if (map.deposit[i] !== kind || map.depositAmount[i] === 0) continue;
      const owner = map.owner[i]!;
      if (owner !== -1 && owner !== player && player !== -1) continue;
      const d = (x - cx) ** 2 + (y - cy) ** 2;
      if (d < bestD) ((bestD = d), (best = { x, y }));
    }
  return best;
}

/** Farmer loop: carry harvested food away, plant fallow fields, wait while crops grow, harvest when ripe. */
function farmStep(s: GameSession, e: Entity, w: { tasks: WorkerTask[]; state: string }, task: FarmTask) {
  const farm = task.target;
  const f = s.world.get(farm, Farming);
  if (!s.world.isAlive(farm) || !f || s.world.get(farm, BuildingState)!.tier === 0) {
    s.dropTask(e, w);
    return;
  }
  const carry = s.world.get(e, Carrying);
  if (carry && carry.amount > 0) {
    const r = deliver(s, e, w);
    if (r === "no-drop-off") s.dropTask(e, w);
    return;
  }
  const fp = s.world.get(farm, Footprint)!;
  if (!s.isAdjacent(e, fp)) {
    w.state = "moving";
    if (!s.world.has(e, Movement) && s.startPath(e, adjacentToRect(fp.x, fp.y, fp.w, fp.h)) === "unreachable") s.dropTask(e, w);
    return;
  }
  if (f.stock > 0) {
    const load = Math.min(f.stock, carryCapacity(s, e));
    f.stock -= load;
    s.world.add(e, Carrying, { resource: "food", amount: load, frac: 0 });
    return;
  }
  w.state = "farming";
}

// ───────────────────────── Farms ─────────────────────────

/** Initialises crop state when a farm is completed. */
export function initFarm(s: GameSession, farm: Entity) {
  if (s.world.has(farm, Farming)) return;
  const owner = s.world.get(farm, Ownership)!.player;
  const crop = s.players[owner]!.civ.crops[0]!;
  const fp = s.world.get(farm, Footprint)!;
  let fert = 0;
  let water = 0;
  for (let y = fp.y; y < fp.y + fp.h; y++)
    for (let x = fp.x; x < fp.x + fp.w; x++) {
      const i = s.map.idx(x, y);
      fert += s.map.fertility[i]!;
      water += s.map.water[i]!;
    }
  const n = fp.w * fp.h;
  s.world.add(farm, Farming, {
    crop: crop.id,
    nextCrop: crop.id,
    stage: "fallow",
    growth: 0,
    work: 0,
    stock: 0,
    blighted: false,
    fertility: Math.round(fert / n),
    water: Math.round(water / n),
  });
}

export function cropOf(s: GameSession, farm: Entity, id: string): CropDef {
  const owner = s.world.get(farm, Ownership)!.player;
  const civ = s.players[owner]!.civ;
  return civ.crops.find((c) => c.id === id) ?? civ.crops[0]!;
}

export function farmingSystem(s: GameSession) {
  const world = s.world;
  for (const farm of world.query(Farming)) {
    const f = world.get(farm, Farming)!;
    const crop = cropOf(s, farm, f.crop);
    const farmers = Math.min(s.defOf(farm)?.farming?.maxFarmers ?? 1, s.workersAt(farm, "farming"));
    if (f.stage === "fallow") {
      if (f.stock > 0 || farmers === 0) continue;
      f.crop = f.nextCrop;
      const plant = cropOf(s, farm, f.crop);
      f.work += farmers;
      if (f.work >= plant.plantSeconds * s.ticksPerSecond) {
        f.stage = "growing";
        f.work = 0;
        f.growth = 0;
        f.blighted = false;
      }
    } else if (f.stage === "growing") {
      f.growth = Math.min(1_000_000, f.growth + growthPerTick(s, farm, crop));
      if (f.growth >= 1_000_000) {
        f.stage = "ripe";
        f.blighted = s.rng.next() < BLIGHT_CHANCE;
        if (f.blighted) s.emit({ type: "blight", tick: s.tick, player: world.get(farm, Ownership)!.player, entity: farm, crop: crop.name });
      }
    } else if (f.stage === "ripe" && farmers > 0) {
      f.work += farmers;
      if (f.work >= crop.harvestSeconds * s.ticksPerSecond) {
        f.stock += f.blighted ? Math.floor(crop.yield / 2) : crop.yield;
        f.stage = "fallow";
        f.work = 0;
        f.growth = 0;
        s.emit({ type: "harvest", tick: s.tick, player: world.get(farm, Ownership)!.player, entity: farm, crop: crop.name, amount: f.stock });
      }
    }
  }

  // Renewable deposits (herbs, fish) slowly regrow.
  if (s.tick % REGROW_TICKS === 0) {
    const map = s.map;
    for (let i = 0; i < map.size; i++) {
      const d = map.deposit[i]!;
      if (d !== 0 && d !== DepositId.wood && DEPOSITS[d]!.renewable && map.depositAmount[i]! < RENEWABLE_CAP) map.depositAmount[i]!++;
    }
  }
}

// ───────────────────────── Training ─────────────────────────

export function trainingInfo(s: GameSession, b: Entity) {
  const def = s.defOf(b);
  const owner = s.world.get(b, Ownership)?.player ?? 0;
  const civ = s.players[owner]!.civ;
  const prod = s.world.get(b, Production);
  return {
    options: (def?.trains ?? []).map((id) => {
      const u = civ.units.find((x) => x.id === id)!;
      const tier = s.world.get(b, BuildingState)?.tier ?? 0;
      const missing = s.missingResources(owner, u.cost);
      const age = s.players[owner]!.age;
      const reason =
        tier < u.requiresTier
          ? `requires ${def!.name} tier ${u.requiresTier}`
          : age < u.requiresAge
            ? `requires the ${ageName(civ, u.requiresAge)} age`
            : missing
              ? `not enough ${missing}`
              : undefined;
      return { id, name: u.name, cost: u.cost, seconds: u.trainSeconds, available: !reason, reason, populationCost: u.populationCost };
    }),
    queue: (prod?.queue ?? []).map((id) => civ.units.find((x) => x.id === id)?.name ?? id),
    progress: prod && prod.queue.length > 0 ? prod.work / (civ.units.find((x) => x.id === prod.queue[0])!.trainSeconds * s.ticksPerSecond) : 0,
    blocked: prod?.blocked ?? null,
  };
}

export function enqueueTraining(s: GameSession, player: number, b: Entity, unit: string): string | null {
  const def = s.defOf(b);
  if (!def || !def.trains.includes(unit)) return "this building cannot train that unit";
  if ((s.world.get(b, BuildingState)?.tier ?? 0) === 0) return "finish construction first";
  // Each people trains its own soldiers: the building's culture decides the unit.
  const u = (s.civOf(b) ?? s.players[player]!.civ).units.find((x) => x.id === unit)!;
  if ((s.world.get(b, BuildingState)?.tier ?? 0) < u.requiresTier) return `requires ${def.name} tier ${u.requiresTier}`;
  if (s.players[player]!.age < u.requiresAge) return `requires the ${ageName(s.players[player]!.civ, u.requiresAge)} age`;
  let prod = s.world.get(b, Production);
  if (!prod) s.world.add(b, Production, (prod = { queue: [], work: 0, blocked: null }));
  if (prod.queue.length >= MAX_TRAINING_QUEUE) return `the queue is full (${MAX_TRAINING_QUEUE})`;
  const missing = s.missingResources(player, u.cost);
  if (missing) return `not enough ${missing}`;
  s.pay(player, u.cost);
  prod.queue.push(unit);
  return null;
}

export function cancelTraining(s: GameSession, player: number, b: Entity, index: number): string | null {
  const prod = s.world.get(b, Production);
  if (!prod || index < 0 || index >= prod.queue.length) return "nothing to cancel";
  const [unit] = prod.queue.splice(index, 1);
  s.earn(player, (s.civOf(b) ?? s.players[player]!.civ).units.find((x) => x.id === unit)!.cost);
  if (index === 0) prod.work = 0;
  return null;
}

export function productionSystem(s: GameSession) {
  for (const b of s.world.query(Production, Ownership)) {
    const prod = s.world.get(b, Production)!;
    if (prod.queue.length === 0 || s.world.has(b, Construction)) continue;
    const owner = s.world.get(b, Ownership)!.player;
    const civ = s.civOf(b) ?? s.players[owner]!.civ;
    const u = civ.units.find((x) => x.id === prod.queue[0])!;
    const pop = s.population(owner);
    if (pop.used + u.populationCost > pop.capacity) {
      if (prod.blocked !== "population") s.emit({ type: "housing-needed", tick: s.tick, player: owner });
      prod.blocked = "population";
      continue;
    }
    prod.blocked = null;
    prod.work++;
    // Research such as royal charters speeds training.
    if (prod.work * (100 + mods(s.players[owner]!).trainSpeed) >= u.trainSeconds * s.ticksPerSecond * 100) {
      prod.queue.shift();
      prod.work = 0;
      const kind = s.world.get(b, Kind)?.civ;
      const spawned = spawnBeside(s, owner, u.id, b, kind && s.players[owner]!.cultures.includes(kind) ? kind : undefined);
      applyRally(s, b, spawned);
      s.emit({ type: "unit-trained", tick: s.tick, player: owner, unit: spawned, name: u.name });
    }
  }
}

/** Spawns a unit on the first free walkable tile around a building (clockwise from the top-left). */
export function spawnBeside(s: GameSession, player: number, unit: string, b: Entity, culture?: string): Entity {
  const f = s.world.get(b, Footprint)!;
  for (let ring = 1; ring < 6; ring++)
    for (let y = f.y - ring; y < f.y + f.h + ring; y++)
      for (let x = f.x - ring; x < f.x + f.w + ring; x++) {
        const edge = x === f.x - ring || y === f.y - ring || x === f.x + f.w + ring - 1 || y === f.y + f.h + ring - 1;
        if (edge && s.moveCost(x, y) > 0) return s.spawnUnit(player, unit, x + 0.5, y + 0.5, culture);
      }
  const c = s.world.get(b, Position)!;
  return s.spawnUnit(player, unit, c.x / 1000, c.y / 1000, culture);
}

// ───────────────────────── Population ─────────────────────────

/** Food upkeep, starvation, and natural growth when food and housing allow. */
export function populationSystem(s: GameSession) {
  for (const p of s.players) {
    const eco = p.economy;
    let perMinute = 0;
    let workers: Entity[] = [];
    for (const e of s.world.query(Kind, Ownership)) {
      if (s.world.get(e, Ownership)!.player !== p.index || s.world.get(e, Kind)!.category !== "unit" || s.world.has(e, Raider)) continue;
      const def = s.unitDef(e);
      if (def) perMinute += unitUpkeep(s, p.index, def);
      if (s.world.has(e, Worker)) workers.push(e);
    }
    // Exact integer accounting: owed accumulates per-minute rates each tick.
    const perUnit = 60 * s.ticksPerSecond;
    eco.foodOwed += perMinute;
    const due = Math.floor(eco.foodOwed / perUnit);
    // Starvation counts every tick from the first unpaid meal until a meal is paid in full.
    let fed: boolean | null = null;
    if (due > 0) {
      const food = p.resources.food ?? 0;
      const paid = Math.min(food, due);
      p.resources.food = food - paid;
      eco.foodOwed -= due * perUnit;
      fed = paid >= due;
    }
    if (fed === false || (fed === null && eco.starvingTicks > 0)) eco.starvingTicks++;
    else if (fed === true) eco.starvingTicks = 0;

    const rules = p.civ.population;
    if (eco.starvingTicks > 0 && eco.starvingTicks % (rules.starvationLeaveSeconds * s.ticksPerSecond) === 0 && workers.length > 0) {
      // Hunger drives an inhabitant away: prefer an idle worker, then the newest.
      workers = workers.sort((a, b) => b - a);
      const leaver = workers.find((e) => s.world.get(e, Worker)!.tasks.length === 0) ?? workers[0]!;
      s.world.destroy(leaver);
      s.emit({ type: "inhabitant-left", tick: s.tick, player: p.index });
    }

    // Natural growth.
    const pop = s.population(p.index);
    const canGrow = rules.growthSeconds > 0 && p.taxLevel !== "high" && eco.starvingTicks === 0 && (p.resources.food ?? 0) >= rules.growthFoodThreshold && pop.used < pop.capacity;
    if (!canGrow) {
      eco.growthTicks = 0;
      continue;
    }
    if (++eco.growthTicks >= rules.growthSeconds * s.ticksPerSecond) {
      eco.growthTicks = 0;
      const worker = p.civ.units.find((u) => u.role === "worker");
      if (!worker) continue;
      p.resources.food = (p.resources.food ?? 0) - NATURAL_GROWTH_FOOD;
      const e = spawnBeside(s, p.index, worker.id, p.capital);
      s.emit({ type: "newcomer", tick: s.tick, player: p.index, unit: e });
    }
  }
}

// ───────────────────────── Automatic assignment ─────────────────────────

const AUTO_KINDS: { key: keyof GameSession["players"][number]["economy"]["priorities"]; deposit?: number }[] = [
  { key: "food" },
  { key: "wood", deposit: DepositId.wood },
  { key: "stone", deposit: DepositId.stone },
  { key: "iron", deposit: DepositId.iron },
  { key: "gold", deposit: DepositId.gold },
];

/** Workers per job right now (for the HUD and auto-assignment). */
export function workforce(s: GameSession, player: number) {
  const out = { idle: 0, building: 0, repairing: 0, farming: 0, wood: 0, stone: 0, iron: 0, gold: 0, other: 0, moving: 0 };
  for (const e of s.world.query(Worker, Ownership)) {
    if (s.world.get(e, Ownership)!.player !== player) continue;
    const t = s.world.get(e, Worker)!.tasks[0];
    if (!t) out.idle++;
    else if (t.type === "build") out.building++;
    else if (t.type === "repair") out.repairing++;
    else if (t.type === "farm") out.farming++;
    else if (t.type === "move") out.moving++;
    else if (t.type === "hunt") out.other++;
    else {
      const r = DEPOSIT_RESOURCE[t.deposit];
      if (r === "wood" || r === "stone" || r === "iron" || r === "gold") out[r]++;
      else out.other++;
    }
  }
  return out;
}

export function autoAssignSystem(s: GameSession) {
  for (const p of s.players) {
    if (!p.economy.autoAssign) continue;
    const idle = s.world
      .query(Worker, Ownership)
      .filter((e) => s.world.get(e, Ownership)!.player === p.index && s.world.get(e, Worker)!.tasks.length === 0);
    if (idle.length === 0) continue;
    const counts = workforce(s, p.index);
    for (const e of idle) {
      const options = AUTO_KINDS.filter((k) => p.economy.priorities[k.key] > 0)
        .map((k) => ({ k, score: p.economy.priorities[k.key] / ((k.key === "food" ? counts.farming : counts[k.key]) + 1) }))
        .sort((a, b) => b.score - a.score);
      for (const { k } of options) {
        const task = jobFor(s, e, k.key, k.deposit);
        if (!task) continue;
        s.giveTask(e, task);
        if (k.key === "food") counts.farming++;
        else counts[k.key]++;
        break;
      }
    }
  }
}

function jobFor(s: GameSession, worker: Entity, key: string, deposit?: number): WorkerTask | null {
  const owner = s.world.get(worker, Ownership)!.player;
  if (key === "food") {
    for (const farm of s.world.query(Farming, Ownership)) {
      if (s.world.get(farm, Ownership)!.player !== owner) continue;
      const max = s.defOf(farm)?.farming?.maxFarmers ?? 1;
      if (s.workersAssigned(farm, "farm") < max) return { type: "farm", target: farm };
    }
    return null;
  }
  if (deposit === undefined) return null;
  const resource = DEPOSIT_RESOURCE[deposit]!;
  if (nearestDropOff(s, worker, resource) === undefined) return null;
  const { x, y } = s.tileOf(worker);
  const found = findDepositNear(s, x, y, deposit, 20, worker);
  return found ? { type: "gather", x: found.x, y: found.y, deposit } : null;
}
