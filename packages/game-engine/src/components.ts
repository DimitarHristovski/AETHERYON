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

/** Which definition (from game-config) this entity instantiates. */
export type Kind = { category: "building" | "unit"; defId: string };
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
  | { type: "move"; x: number; y: number };

export type WorkerState = "idle" | "moving" | "building" | "repairing" | "waiting";

/** Worker behaviour: an ordered task queue processed by the worker system. */
export type Worker = { tasks: WorkerTask[]; state: WorkerState };
export const Worker = defineComponent<Worker>("Worker");

/** Active path in tiles; `next` indexes the waypoint being walked to. */
export type Movement = { path: [number, number][]; next: number; speed: number };
export const Movement = defineComponent<Movement>("Movement");

/** Fractional repair costs carried between ticks (thousandths of a resource unit). */
export type RepairLedger = { owed: Record<string, number>; stalled: boolean };
export const RepairLedger = defineComponent<RepairLedger>("RepairLedger");
