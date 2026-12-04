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

export const TIER_NAMES = ["Basic", "Established", "Advanced", "Royal", "Legendary"] as const;

/** Stats of one upgrade tier. Tier I is the building as first constructed. */
export const BuildingTier = z.object({
  cost: Cost,
  /** Seconds of work for one builder; more builders finish sooner (up to maxBuilders). */
  buildSeconds: z.number().int().min(1),
  maxHealth: z.number().int().positive(),
  visionTiles: z.number().int().min(0).max(30),
  populationCapacity: z.number().int().nonnegative().default(0),
  /** Extra resource storage per stored resource. */
  storage: z.number().int().nonnegative().default(0),
  /** What visibly changes at this tier (drives tier art and the upgrade tooltip). */
  visual: z.string().min(10),
});
export type BuildingTier = z.infer<typeof BuildingTier>;

export const PlacementRules = z.object({
  /** Must lie entirely inside the owner's territory. */
  ownTerritory: z.boolean().default(true),
  /** A deposit of this kind must be within `radius` tiles of the footprint. */
  nearDeposit: z.object({ deposits: z.array(z.string()).min(1), radius: z.number().int().min(1).max(10) }).optional(),
  /** Fresh water (water availability ≥ this) required on the footprint. */
  minWater: z.number().int().min(0).max(100).optional(),
  /** Average fertility required on the footprint. */
  minFertility: z.number().int().min(0).max(100).optional(),
});
export type PlacementRules = z.infer<typeof PlacementRules>;

export const BuildingDef = z.object({
  id,
  name: z.string(),
  category: z.enum(["government", "residential", "agricultural", "resource", "military", "magical", "economic", "religious", "defensive", "infrastructure"]),
  footprint: z.object({ w: z.number().int().min(1).max(12), h: z.number().int().min(1).max(12) }),
  /** Non-square footprints may be rotated 90° when placing. */
  rotatable: z.boolean().default(false),
  /** Civilization age required (1 = Settlement). */
  age: z.number().int().min(1).max(5),
  /** Territory radius claimed around the building once complete (0 = none). */
  territoryRadius: z.number().int().min(0).max(20).default(0),
  maxBuilders: z.number().int().min(1).max(12).default(4),
  /** Only one per player (e.g. the Town Hall). */
  unique: z.boolean().default(false),
  /** Whether players may place it from the build menu. */
  buildable: z.boolean().default(true),
  placement: PlacementRules.default({ ownTerritory: true }),
  tiers: z.array(BuildingTier).min(1).max(5),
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
