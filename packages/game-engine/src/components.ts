import { defineComponent } from "./ecs";

/** Tile-space position of an entity's centre, in thousandths of a tile (fixed-point). */
export type Position = { x: number; y: number };
export const Position = defineComponent<Position>("Position");

/** Building footprint in tiles; origin is the top-left tile. */
export type Footprint = { x: number; y: number; w: number; h: number };
export const Footprint = defineComponent<Footprint>("Footprint");

export type Ownership = { player: number };
export const Ownership = defineComponent<Ownership>("Ownership");

export type Health = { current: number; max: number };
export const Health = defineComponent<Health>("Health");

export type Vision = { radiusTiles: number };
export const Vision = defineComponent<Vision>("Vision");

/**
 * Which definition (from game-config) this entity instantiates, and the civilization that made it.
 * `civ` keeps captured buildings and units culturally intact when ownership changes.
 */
export type Kind = { category: "building" | "unit" | "creature" | "site"; defId: string; civ?: string };
export const Kind = defineComponent<Kind>("Kind");

/** Asset to render; placeholder art is drawn when the asset manifest has no entry. */
export type Renderable = { assetKey: string; radiusTiles: number };
export const Renderable = defineComponent<Renderable>("Renderable");

export const Selectable = defineComponent<true>("Selectable");

export const FIXED = 1000;
export const toFixed = (tiles: number) => Math.round(tiles * FIXED);
export const fromFixed = (v: number) => v / FIXED;

/** Completed tier of a building (0 while first being built) and everything spent on it. */
export type BuildingState = { tier: number; invested: Record<string, number> };
export const BuildingState = defineComponent<BuildingState>("BuildingState");

/** Work in progress on a building: first construction or an upgrade to `targetTier`. */
export type Construction = {
  kind: "build" | "upgrade";
  targetTier: number;
  /** Builder-ticks of work done / required. */
  work: number;
  total: number;
  /** Resources paid for this work (refunded proportionally on cancel). */
  paid: Record<string, number>;
};
export const Construction = defineComponent<Construction>("Construction");

export type WorkerTask =
  | { type: "build"; target: number }
  | { type: "repair"; target: number }
  | { type: "move"; x: number; y: number }
  /** Gather from the deposit at (x, y); `deposit` is the deposit kind id. */
  | { type: "gather"; x: number; y: number; deposit: number; exhausted?: boolean }
  | { type: "farm"; target: number }
  /** Hunt a creature: walk up to it, work `hunt` ticks, then butcher the carcass. */
  | { type: "hunt"; target: number; work?: number };

export type WorkerState =
  | "idle"
  | "moving"
  | "building"
  | "repairing"
  | "waiting"
  | "gathering"
  | "delivering"
  | "farming"
  | "hunting";

/** Worker behaviour: an ordered task queue processed by the worker system. */
export type Worker = { tasks: WorkerTask[]; state: WorkerState };
export const Worker = defineComponent<Worker>("Worker");

/** Active path in tiles; `next` indexes the waypoint being walked to. Flying units ignore terrain. */
export type Movement = { path: [number, number][]; next: number; speed: number; flying?: boolean };
export const Movement = defineComponent<Movement>("Movement");

/** Fractional repair costs carried between ticks (thousandths of a resource unit). */
export type RepairLedger = { owed: Record<string, number>; stalled: boolean };
export const RepairLedger = defineComponent<RepairLedger>("RepairLedger");

/** Resources a worker is carrying, plus progress toward the next unit (in per-minute-rate ticks). */
export type Carrying = { resource: string; amount: number; frac: number };
export const Carrying = defineComponent<Carrying>("Carrying");

export type FarmStage = "fallow" | "growing" | "ripe";

/** Crop state of a farm. Growth is in millionths of full ripeness. */
export type Farming = {
  crop: string;
  /** Crop to plant next (player choice), applied at the next planting. */
  nextCrop: string;
  stage: FarmStage;
  growth: number;
  /** Builder-style work toward planting (fallow) or harvesting (ripe), in farmer-ticks. */
  work: number;
  /** Harvested food waiting to be carried away. */
  stock: number;
  blighted: boolean;
  /** Cached site quality: average fertility and water of the footprint (0–100). */
  fertility: number;
  water: number;
};
export const Farming = defineComponent<Farming>("Farming");

/** Unit training queue of a building. */
export type Production = { queue: string[]; work: number; blocked: "population" | null; rally?: { x: number; y: number } };
export const Production = defineComponent<Production>("Production");

export type OrderType = "idle" | "move" | "attack" | "attack-move" | "patrol" | "hold" | "guard" | "follow" | "retreat";

/**
 * Standing order of a military unit. `x/y` is the destination tile; `px/py` the patrol origin;
 * `target` the entity to attack, guard or follow.
 */
export type Order = { type: OrderType; x?: number; y?: number; px?: number; py?: number; target?: number };
export const Order = defineComponent<Order>("Order");

/** Per-unit combat bookkeeping (stats come from the unit definition). */
export type CombatState = {
  cooldown: number;
  healCooldown: number;
  target: number | null;
  /** Tile the current chase path leads to; repath when the target strays from it. */
  chaseX: number;
  chaseY: number;
  /** Ticks since this unit last dealt or took damage (for UI flashes). */
  lastHit: number;
  /** Tick of the last magic damage taken (halts regeneration for a while). */
  magicHit?: number;
};
export const CombatState = defineComponent<CombatState>("CombatState");

/** A projectile in flight. Positions are fixed-point (thousandths of a tile). */
export type Projectile = {
  owner: number;
  source: number;
  target: number;
  x: number;
  y: number;
  /** Last known target position, used if the target dies before impact. */
  tx: number;
  ty: number;
  speed: number;
  damage: number;
  damageType: string;
  splash: number;
  bonus: Record<string, number>;
  kind: "arrow" | "bolt";
};
export const Projectile = defineComponent<Projectile>("Projectile");

/** Units of a scripted raid: exempt from their owner's upkeep and housing until real AI (Phase 5). */
export const Raider = defineComponent<true>("Raider");

/** Gate state: open gates let their owner's units through; locked gates stop everyone. */
export type Gate = { locked: boolean };
export const Gate = defineComponent<Gate>("Gate");

/** Tower bookkeeping: attack cooldown and shots paid for by the last unit of ammunition. */
export type TowerState = { cooldown: number; shotsLeft: number; target: number | null; warnedTick: number };
export const TowerState = defineComponent<TowerState>("TowerState");

/** The player whose attack most recently damaged this entity (captures go to them). */
export type LastAttacker = { player: number; tick: number };
export const LastAttacker = defineComponent<LastAttacker>("LastAttacker");

/** A captured settlement seat during occupation. Loyalty 0–100; integrated at 100, rebels at 0. */
export type Occupation = { originalOwner: number; loyalty: number; capturedTick: number };
export const Occupation = defineComponent<Occupation>("Occupation");

/** Research in progress at a building. */
export type ResearchState = { id: string; work: number; total: number; paid: Record<string, number> };
export const ResearchState = defineComponent<ResearchState>("ResearchState");

/** Timed effects on an entity (e.g. a spell ward on a building). */
export type StatusEffects = { ward?: { percent: number; until: number } };
export const StatusEffects = defineComponent<StatusEffects>("StatusEffects");

/** Wild creature behaviour. Creatures belong to no player (Ownership.player = NATURE). */
export type Creature = {
  homeX: number;
  homeY: number;
  state: "idle" | "wander" | "flee" | "fight" | "return";
  nextDecision: number;
};
export const Creature = defineComponent<Creature>("Creature");

/** Ownership index used for wild creatures. */
export const NATURE = -1;

/** An ancient sanctuary: guarded by a primordial creature; reaching it grants its boon once per player. */
export type Sanctuary = { index: number; guardian: number | null; discoveredBy: number[] };
export const Sanctuary = defineComponent<Sanctuary>("Sanctuary");
