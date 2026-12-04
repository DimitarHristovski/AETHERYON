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
