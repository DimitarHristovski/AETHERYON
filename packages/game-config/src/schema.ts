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
  /** Percent bonus to crop growth on this farm (irrigation, hedgerows…). */
  cropGrowthBonus: z.number().int().min(0).max(200).default(0),
  /** Towers: automatic ranged attacks at this tier. */
  defense: z
    .object({
      attack: z.number().int().positive(),
      damageType: z.enum(["slash", "pierce", "crush", "magic"]),
      range: z.number().min(2).max(14),
      cooldownSeconds: z.number().min(0.5).max(10),
      projectileSpeed: z.number().min(2).max(40),
      bonus: z.record(z.string(), z.number().int().min(0).max(400)).default({}),
      /** Shots fired per unit of `resource` consumed (arrows, bolts, mana). */
      ammo: z.object({ resource: z.string(), shotsPerUnit: z.number().int().min(1) }).optional(),
    })
    .optional(),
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
  /** Resources workers may deposit here ("*" = all stored resources). */
  dropOff: z.array(z.string()).default([]),
  /** Present on farms: how many farmers can work the fields. */
  farming: z.object({ maxFarmers: z.number().int().min(1).max(6) }).optional(),
  /** Units this building can train. */
  trains: z.array(id).default([]),
  /** Wall segment: placed by dragging a line; connects visually to neighbouring walls and gates. */
  wall: z.boolean().default(false),
  /** Gate: lets its owner's units pass unless locked. */
  gate: z.boolean().default(false),
  /** Physical protection of the structure (defaults suit ordinary buildings). */
  armor: z.number().int().min(0).max(60).optional(),
  tiers: z.array(BuildingTier).min(1).max(5),
  assetKey: z.string(),
  description: z.string().min(10),
});
export type BuildingDef = z.infer<typeof BuildingDef>;

export const DamageType = z.enum(["slash", "pierce", "crush", "magic"]);
export type DamageType = z.infer<typeof DamageType>;

export const Combat = z.object({
  /** Damage per hit before modifiers (0 for pure healers). */
  attack: z.number().int().min(0),
  damageType: DamageType,
  /** Reach in tiles (≈1 melee, more for ranged). */
  range: z.number().min(0.5).max(12),
  cooldownSeconds: z.number().min(0.3).max(10),
  /** Flat reduction of physical damage. */
  armor: z.number().int().min(0).max(40),
  /** Percent reduction of magic damage. */
  magicResist: z.number().int().min(0).max(90),
  /** Percent reduction per physical damage type (e.g. shields vs pierce). */
  resist: z.record(z.string(), z.number().int().min(0).max(90)).default({}),
  /** Percent bonus damage against targets carrying these tags. */
  bonus: z.record(z.string(), z.number().int().min(0).max(400)).default({}),
  /** Ranged attacks fire a projectile with this speed (tiles/second). */
  projectileSpeed: z.number().min(2).max(40).optional(),
  /** Splash radius in tiles (area damage around the impact). */
  splash: z.number().min(0).max(4).default(0),
  /** "buildings": may only attack structures (battering rams). */
  targets: z.enum(["all", "buildings"]).default("all"),
  /** Cannot fire at targets closer than this (catapults). */
  minRange: z.number().min(0).max(6).default(0),
  /** Healing ability: restores HP to the most injured ally in range. */
  heal: z.object({ amount: z.number().int().positive(), range: z.number().min(1).max(10), cooldownSeconds: z.number().min(0.5) }).optional(),
});
export type Combat = z.infer<typeof Combat>;

export const UnitDef = z.object({
  id,
  name: z.string(),
  role: z.enum(["worker", "scout", "light-infantry", "heavy-infantry", "shield-guardian", "spearman", "archer", "cavalry", "assassin", "battle-mage", "healer", "royal-guard", "legendary", "siege"]),
  maxHealth: z.number().int().positive(),
  /** Tiles per second ×1000. */
  speed: z.number().int().positive(),
  visionTiles: z.number().int().min(1).max(30),
  carryCapacity: z.number().int().nonnegative().default(0),
  /** Units of each resource gathered per minute of work. */
  gatherPerMinute: z.record(z.string(), z.number().int().positive()).default({}),
  /** Food eaten per minute (upkeep). */
  foodPerMinute: z.number().int().nonnegative().default(1),
  /** Unit tags used by counters: infantry, cavalry, ranged, caster, flying, civilian, … */
  tags: z.array(z.string()).default([]),
  movement: z.enum(["ground", "flying"]).default("ground"),
  /** Minimum tier of the training building. */
  requiresTier: z.number().int().min(1).max(5).default(1),
  combat: Combat.optional(),
  populationCost: z.number().int().nonnegative(),
  cost: Cost,
  trainSeconds: z.number().int().nonnegative(),
  assetKey: z.string(),
  description: z.string().min(10),
});
export type UnitDef = z.infer<typeof UnitDef>;

export const Season = z.enum(["spring", "summer", "autumn", "winter"]);
export type Season = z.infer<typeof Season>;
export const SEASONS = Season.options;

export const CropDef = z.object({
  id,
  name: z.string(),
  /** Seconds from planting to ripeness under ideal conditions. */
  growSeconds: z.number().int().min(10),
  /** Food harvested from a full farm. */
  yield: z.number().int().positive(),
  /** Seconds of farmer work to plant and to harvest. */
  plantSeconds: z.number().int().min(1),
  harvestSeconds: z.number().int().min(1),
  /** Growth multiplier per season, in percent (0 = dormant). */
  seasons: z.object({ spring: z.number().int().min(0), summer: z.number().int().min(0), autumn: z.number().int().min(0), winter: z.number().int().min(0) }),
  /** Tolerates cold climates without the cold-climate growth penalty. */
  coldHardy: z.boolean().default(false),
  description: z.string().min(10),
});
export type CropDef = z.infer<typeof CropDef>;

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
  crops: z.array(CropDef).default([]),
  /** Population rules. */
  population: z
    .object({
      /** Seconds between natural arrivals when food and housing allow (0 = none). */
      growthSeconds: z.number().int().min(0),
      /** Food stock required before natural growth happens. */
      growthFoodThreshold: z.number().int().min(0),
      /** Seconds of starvation before an inhabitant leaves. */
      starvationLeaveSeconds: z.number().int().min(1),
    })
    .default({ growthSeconds: 60, growthFoodThreshold: 150, starvationLeaveSeconds: 60 }),
});
export type Civilization = z.infer<typeof Civilization>;
