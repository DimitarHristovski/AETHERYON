import { z } from "zod";

const id = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);

export const ResourceDef = z.object({
  id,
  name: z.string(),
  /** Population capacity is a constraint, not a stored commodity. */
  kind: z.enum(["stored", "capacity"]),
  /** Racial resources belong to one race (lore race slug). */
  race: id.optional(),
});
export type ResourceDef = z.infer<typeof ResourceDef>;

export const Cost = z.record(id, z.number().int().nonnegative());

export const BuildingDef = z.object({
  id,
  name: z.string(),
  category: z.enum(["government", "residential", "agricultural", "resource", "military", "magical", "economic", "religious", "defensive", "infrastructure"]),
  footprint: z.object({ w: z.number().int().min(1).max(12), h: z.number().int().min(1).max(12) }),
  maxHealth: z.number().int().positive(),
  visionTiles: z.number().int().min(0).max(30),
  populationCapacity: z.number().int().nonnegative().default(0),
  cost: Cost,
  buildSeconds: z.number().int().nonnegative(),
  /** Civilization age required (1 = Settlement). */
  age: z.number().int().min(1).max(5),
  assetKey: z.string(),
  description: z.string().min(10),
});
export type BuildingDef = z.infer<typeof BuildingDef>;

export const UnitDef = z.object({
  id,
  name: z.string(),
  role: z.enum(["worker", "scout", "light-infantry", "heavy-infantry", "shield-guardian", "spearman", "archer", "cavalry", "assassin", "battle-mage", "healer", "royal-guard", "legendary"]),
  maxHealth: z.number().int().positive(),
  /** Tiles per second ×1000. */
  speed: z.number().int().positive(),
  visionTiles: z.number().int().min(1).max(30),
  carryCapacity: z.number().int().nonnegative().default(0),
  populationCost: z.number().int().nonnegative(),
  cost: Cost,
  trainSeconds: z.number().int().nonnegative(),
  assetKey: z.string(),
  description: z.string().min(10),
});
export type UnitDef = z.infer<typeof UnitDef>;

export const Civilization = z.object({
  kingdom: id,
  racialResource: id,
  startingResources: Cost,
  start: z.object({
    building: id,
    units: z.array(z.object({ unit: id, count: z.number().int().min(1).max(20) })),
  }),
  buildings: z.array(BuildingDef).min(1),
  units: z.array(UnitDef).min(1),
});
export type Civilization = z.infer<typeof Civilization>;
