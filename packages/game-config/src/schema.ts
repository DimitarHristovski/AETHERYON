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
  /** Resources produced per minute while complete (racial resources, mana). */
  produces: z.record(z.string(), z.number().int().positive()).default({}),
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
  /** Marketplace: enables buying and selling and trade agreements. */
  market: z.boolean().default(false),
  /** Physical protection of the structure (defaults suit ordinary buildings). */
  armor: z.number().int().min(0).max(60).optional(),
  /** Units walk over it (pits, traps) instead of around it. */
  passable: z.boolean().default(false),
  /** A trap: wounds the first enemy to step on it, then is spent. */
  trap: z.object({ damage: z.number().int().positive() }).optional(),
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
  /** Civilization age required to train. */
  requiresAge: z.number().int().min(1).max(5).default(1),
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

export const ResearchEffect = z.discriminatedUnion("type", [
  z.object({ type: z.literal("gather"), resource: z.string(), percent: z.number().int() }),
  z.object({ type: z.literal("crop-growth"), percent: z.number().int() }),
  z.object({
    type: z.literal("unit-stat"),
    /** Applies to units with any of these tags, or these unit ids. */
    tags: z.array(z.string()).default([]),
    units: z.array(z.string()).default([]),
    /** `speed` is in thousandths of a tile per second, like UnitDef.speed. */
    stat: z.enum(["attack", "armor", "magicResist", "maxHealth", "range", "speed"]),
    amount: z.number(),
  }),
  z.object({ type: z.literal("building-health"), percent: z.number().int() }),
  z.object({ type: z.literal("storage"), percent: z.number().int() }),
  z.object({ type: z.literal("tower-attack"), amount: z.number().int() }),
  z.object({ type: z.literal("train-speed"), percent: z.number().int() }),
  z.object({ type: z.literal("carry"), amount: z.number().int() }),
  z.object({ type: z.literal("unlock-spell"), spell: id }),
  /** Units heal this percent of their maximum health every 10 seconds (halted for 10 s after magic damage). */
  z.object({ type: z.literal("regeneration"), percent: z.number().int().min(1).max(20) }),
  /** Change to every unit's food upkeep (−100 = units need no food). */
  z.object({ type: z.literal("upkeep"), percent: z.number().int().min(-100).max(100) }),
  /** Change to the mana cost of spells. */
  z.object({ type: z.literal("spell-cost"), percent: z.number().int().min(-75).max(100) }),
  /** Extra attack, in percent, while a unit is below half health. */
  z.object({ type: z.literal("wounded-attack"), percent: z.number().int().min(1).max(100) }),
  /** Change to construction speed. */
  z.object({ type: z.literal("build-speed"), percent: z.number().int().min(-50).max(100) }),
]);
export type ResearchEffect = z.infer<typeof ResearchEffect>;

/** A permanent bonus of a race (its racial mechanic) or of a kingdom's homeland. */
export const Trait = z.object({
  name: z.string(),
  source: z.enum(["race", "homeland"]),
  description: z.string().min(10),
  effects: z.array(ResearchEffect).min(1),
});
export type Trait = z.infer<typeof Trait>;

export const ResearchDef = z.object({
  id,
  name: z.string(),
  category: z.enum(["agriculture", "craft", "military", "magic", "religion", "administration"]),
  age: z.number().int().min(1).max(5),
  /** Building where it is researched. */
  building: id,
  cost: Cost,
  seconds: z.number().int().min(5),
  requires: z.array(id).default([]),
  effects: z.array(ResearchEffect).min(1),
  description: z.string().min(10),
});
export type ResearchDef = z.infer<typeof ResearchDef>;

export const AgeDef = z.object({
  level: z.number().int().min(1).max(5),
  name: z.string(),
  description: z.string().min(10),
  /** Requirements to begin advancing into this age (level 1 has none). */
  requires: z.object({
    resources: Cost.default({}),
    population: z.number().int().min(0).default(0),
    buildings: z.array(z.object({ id, count: z.number().int().min(1).default(1), tier: z.number().int().min(1).max(5).default(1) })).default([]),
    research: z.number().int().min(0).default(0),
  }),
  /** Seconds of study at the seat once begun. */
  seconds: z.number().int().min(0),
});
export type AgeDef = z.infer<typeof AgeDef>;

export const SpellEffect = z.discriminatedUnion("type", [
  z.object({ type: z.literal("heal"), amount: z.number().int().positive() }),
  z.object({ type: z.literal("damage"), amount: z.number().int().positive(), damageType: z.enum(["slash", "pierce", "crush", "magic"]) }),
  z.object({ type: z.literal("ward"), percent: z.number().int().min(1).max(90) }),
  z.object({ type: z.literal("growth"), percent: z.number().int().min(1).max(100) }),
]);

export const SpellDef = z.object({
  id,
  name: z.string(),
  school: z.string(),
  description: z.string().min(10),
  mana: z.number().int().positive(),
  cooldownSeconds: z.number().int().min(1),
  /** 0 for instant effects. */
  durationSeconds: z.number().int().min(0).default(0),
  radius: z.number().min(0).max(12),
  /** Must be cast within this many tiles of one of `sources` (own, complete buildings or units). */
  range: z.number().min(1).max(30),
  sources: z.array(id).min(1),
  target: z.enum(["point", "own-farm"]),
  effect: SpellEffect,
  /** How the spell can be answered or where it falls short. */
  limits: z.string().min(10),
});
export type SpellDef = z.infer<typeof SpellDef>;

export const CreatureDef = z.object({
  id,
  name: z.string(),
  description: z.string().min(10),
  habitat: z.string(),
  diet: z.enum(["herbivore", "carnivore", "omnivore"]),
  size: z.enum(["small", "medium", "large", "huge"]),
  lifespanYears: z.number().int().positive(),
  /** passive: ignores everyone; skittish: flees; territorial: fights back and drives off intruders;
   *  predator: hunts nearby units; guardian: defends its lair. */
  temperament: z.enum(["passive", "skittish", "territorial", "predator", "guardian"]),
  rarity: z.enum(["common", "uncommon", "rare", "legendary"]),
  maxHealth: z.number().int().positive(),
  speed: z.number().int().positive(),
  movement: z.enum(["ground", "flying"]).default("ground"),
  tags: z.array(z.string()).default([]),
  combat: Combat.optional(),
  /** What a carcass leaves behind for gatherers. */
  yields: z.object({ deposit: z.enum(["game", "hides"]), amount: z.number().int().positive() }).optional(),
  /** Workers may hunt it (passive and skittish game only). */
  huntable: z.boolean().default(false),
  herd: z.object({ min: z.number().int().min(1), max: z.number().int().min(1) }),
  /** Herds per 128×128 map (scaled by map area). */
  herdsPer128: z.number().min(0),
  terrain: z.array(z.string()).min(1),
  /** Spawns beside a deposit of this kind (lairs). */
  lairDeposit: z.string().optional(),
  aggroRange: z.number().min(0).max(12).default(0),
  /** How far it strays from its home before turning back. */
  leash: z.number().min(2).max(30).default(8),
  /** Killing it shames this race (loses racial resource). */
  sacredTo: z.string().optional(),
  culturalSignificance: z.string(),
});
export type CreatureDef = z.infer<typeof CreatureDef>;

export const Civilization = z.object({
  kingdom: id,
  /** Display name of the kingdom and its people (from the lore). */
  name: z.string().default(""),
  subrace: z.string().default(""),
  /** Lore race slug (humans, elves, …). */
  race: id,
  racialResource: id,
  startingResources: Cost,
  start: z.object({
    building: id,
    units: z.array(z.object({ unit: id, count: z.number().int().min(1).max(20) })),
  }),
  buildings: z.array(BuildingDef).min(1),
  units: z.array(UnitDef).min(1),
  crops: z.array(CropDef).default([]),
  ages: z.array(AgeDef).default([]),
  research: z.array(ResearchDef).default([]),
  spells: z.array(SpellDef).default([]),
  /** Permanent racial and homeland bonuses (applied like completed research). */
  traits: z.array(Trait).default([]),
  /** The race's sacred creature; it lives wherever this race plays, and killing it shames them. */
  sacredCreature: CreatureDef.optional(),
  /** Gold per 10 inhabitants per minute at each tax level; high taxes halt natural growth. */
  taxes: z.object({ low: z.number().int().min(0), normal: z.number().int().min(0), high: z.number().int().min(0) }).default({ low: 2, normal: 5, high: 10 }),
  /** Names for AI rulers and their noble houses. */
  rulers: z
    .object({
      titles: z.array(z.string()).min(1),
      names: z.array(z.string()).min(4),
      houses: z.array(z.string()).min(4),
    })
    .optional(),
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

/** Native fauna of one climate. Maps spawn the ecosystem of their climate. */
export const Ecosystem = z.object({
  climate: z.enum(["temperate", "cold", "arid", "tropical", "volcanic"]),
  name: z.string(),
  description: z.string().min(10),
  creatures: z.array(CreatureDef).min(3),
});
export type Ecosystem = z.infer<typeof Ecosystem>;

/** Homeland traits by lore terrain: every kingdom gains the bonus of the land it comes from. */
export const Homeland = z.object({
  terrain: id,
  name: z.string(),
  description: z.string().min(10),
  /** Climate suggested for maps of this homeland. */
  climate: z.enum(["temperate", "cold", "arid", "tropical", "volcanic"]),
  effects: z.array(ResearchEffect).min(1),
});
export type Homeland = z.infer<typeof Homeland>;

const Named = z.tuple([z.string().min(2), z.string().min(10)]);
const NamedVisual = z.tuple([z.string().min(2), z.string().min(10), z.string().min(10)]);

/**
 * A race's civilization, written as changes to the template civilization (Valdoria): every
 * building and unit keeps its role (so rules and AI apply to all races) but is renamed, described
 * and restyled; units may have different statistics; the racial resource, spells, crops, rulers,
 * ages, traits and sacred creature are the race's own.
 */
export const RaceCivilization = z.object({
  race: id,
  racialResource: id,
  /** Adjective for assets and names (e.g. "dwarven"). */
  adjective: z.string(),
  buildings: z.record(id, NamedVisual),
  units: z.record(id, Named),
  /** Statistic changes per unit (absolute values replacing the template's). */
  unitStats: z
    .record(
      id,
      z.object({
        maxHealth: z.number().int().positive().optional(),
        speed: z.number().int().positive().optional(),
        attack: z.number().int().min(0).optional(),
        armor: z.number().int().min(0).max(40).optional(),
        magicResist: z.number().int().min(0).max(90).optional(),
        range: z.number().min(0.5).max(12).optional(),
        damageType: DamageType.optional(),
        movement: z.enum(["ground", "flying"]).optional(),
        tags: z.array(z.string()).optional(),
      }),
    )
    .default({}),
  spells: z.record(id, z.object({ name: z.string(), school: z.string(), description: z.string().min(10), limits: z.string().min(10) })),
  crops: z.record(id, Named),
  research: z.record(id, Named).default({}),
  ages: z.array(z.string()).length(5),
  rulers: z.object({ titles: z.array(z.string()).min(1), names: z.array(z.string()).min(4), houses: z.array(z.string()).min(4) }),
  traits: z.array(Trait).min(1),
  sacredCreature: CreatureDef,
});
export type RaceCivilization = z.infer<typeof RaceCivilization>;

/**
 * Ancient sanctuaries: rare sites guarded by primordial creatures. Reaching one grants a permanent
 * boon. Each sanctuary has an index (0–11) that selects its boon; what the sanctuary *is* is not
 * part of the game data shipped to players (the game server narrates it on discovery).
 */
export const Primordial = z.object({
  guardians: z.array(CreatureDef).min(1),
  boons: z.array(z.object({ name: z.string(), description: z.string().min(10), effects: z.array(ResearchEffect).min(1) })).length(12),
});
export type Primordial = z.infer<typeof Primordial>;
