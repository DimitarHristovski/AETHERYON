/**
 * Planet-scale biomes (one cell of the planet grid ≈ a few kilometres). These are coarser than
 * the settlement-scale terrains of the terrain engine; `settlementTerrain` maps one onto the other
 * when a territory is opened for detailed play.
 */
export type Biome = {
  id: number;
  key: string;
  name: string;
  /** Base colour (0xRRGGBB) of the planet map. */
  color: number;
  water: boolean;
  /** Cost for borders and influence to spread across it (mountains and water divide realms). */
  cost: number;
  /** 0–1: how well people live here. */
  habitability: number;
  /** 0–100 */
  fertility: number;
  /** 0–100 base magic. */
  magic: number;
  /** Settlement-scale terrain used when the territory is played in detail. */
  settlementTerrain: string;
};

const b = (id: number, key: string, name: string, color: number, water: boolean, cost: number, habitability: number, fertility: number, magic: number, settlementTerrain: string): Biome => ({
  id,
  key,
  name,
  color,
  water,
  cost,
  habitability,
  fertility,
  magic,
  settlementTerrain,
});

export const BIOMES: Biome[] = [
  b(0, "deep-ocean", "Deep ocean", 0x14324f, true, 30, 0, 0, 5, "ocean"),
  b(1, "sea", "Sea", 0x1f4e78, true, 18, 0, 0, 5, "ocean"),
  b(2, "coast", "Coast", 0xd9c98e, false, 2, 0.85, 50, 10, "beach"),
  b(3, "grassland", "Grassland", 0x7fa650, false, 2, 1, 75, 15, "grassland"),
  b(4, "steppe", "Steppe", 0xb5ad62, false, 2, 0.65, 45, 10, "grassland"),
  b(5, "forest", "Forest", 0x3f7a3a, false, 3, 0.7, 55, 25, "forest"),
  b(6, "jungle", "Jungle", 0x2c6b2e, false, 4, 0.55, 60, 30, "jungle"),
  b(7, "swamp", "Swamp", 0x4f6b45, false, 5, 0.4, 40, 30, "swamp"),
  b(8, "desert", "Desert", 0xd8b979, false, 3, 0.3, 10, 15, "desert"),
  b(9, "tundra", "Tundra", 0x9aa892, false, 3, 0.35, 20, 15, "snow"),
  b(10, "snow", "Snowfield", 0xe8eef2, false, 5, 0.1, 5, 15, "snow"),
  b(11, "hills", "Hills", 0x8b8f5a, false, 4, 0.7, 45, 20, "hills"),
  b(12, "mountains", "Mountains", 0x8a817a, false, 9, 0.25, 10, 30, "mountains"),
  b(13, "volcanic", "Volcanic land", 0x5a3a32, false, 7, 0.2, 25, 45, "volcanic"),
  b(14, "ashlands", "Ash plains", 0x6f6660, false, 4, 0.3, 20, 30, "ashlands"),
  b(15, "riftland", "Riftland", 0x5a4b78, false, 6, 0.3, 15, 90, "grassland"),
  b(16, "enchanted-forest", "Enchanted forest", 0x2f6f5c, false, 3, 0.75, 65, 80, "enchanted-forest"),
  b(17, "moor", "Grey moor", 0x6f7a6a, false, 3, 0.5, 30, 40, "grassland"),
  b(18, "peaks", "Sky peaks", 0xc9ccd6, false, 12, 0.1, 5, 55, "mountains"),
  b(19, "lake", "Lake", 0x2f6a94, true, 14, 0, 0, 10, "lake"),
];

export const BIOME = Object.fromEntries(BIOMES.map((x) => [x.key, x.id])) as Record<string, number>;

/**
 * Families of peoples. Continents of one family lie side by side and may share land borders. Every
 * other race stands alone: its continent is scattered elsewhere on the planet. Continents of
 * different families (and every lone race's) are always parted by sea.
 */
export const RACE_FAMILIES = {
  "elder-realms": { name: "The Elder Realms", races: ["humans", "elves", "dwarves"] },
  "wild-clans": { name: "The Wild Clans", races: ["orcs", "trolls", "goblins"] },
} as const;

/** The family a race belongs to, or the race itself when it stands alone. */
export function familyOf(race: string): string {
  for (const [f, v] of Object.entries(RACE_FAMILIES)) if ((v.races as readonly string[]).includes(race)) return f;
  return `alone:${race}`;
}

/** Climate of each known continent, by the race that lives there (from the lore descriptions). */
export type ContinentClimate = {
  /** Preferred latitude band, −1 (south pole) to 1 (north pole). */
  latitude: number;
  temp: number;
  moist: number;
  /** Extra elevation (mountainous continents). */
  relief: number;
  /** Share of land given special biomes. */
  special: { volcanic?: number; rift?: number; enchanted?: number; moor?: number; peaks?: number };
};

export const CONTINENT_CLIMATE: Record<string, ContinentClimate> = {
  humans: { latitude: 0.32, temp: 0.0, moist: 0.05, relief: 0, special: {} },
  elves: { latitude: 0.45, temp: -0.02, moist: 0.2, relief: 0, special: { enchanted: 0.25 } },
  dwarves: { latitude: 0.62, temp: -0.12, moist: -0.05, relief: 0.22, special: { peaks: 0.1 } },
  orcs: { latitude: -0.3, temp: 0.05, moist: -0.22, relief: 0.06, special: {} },
  beastfolk: { latitude: -0.12, temp: 0.15, moist: 0.0, relief: 0, special: {} },
  dragonkin: { latitude: 0.12, temp: 0.18, moist: -0.1, relief: 0.18, special: { volcanic: 0.25, peaks: 0.08 } },
  undead: { latitude: 0.55, temp: -0.08, moist: 0.15, relief: 0, special: { moor: 0.35 } },
  demons: { latitude: -0.5, temp: 0.12, moist: -0.15, relief: 0.08, special: { volcanic: 0.3 } },
  celestials: { latitude: -0.38, temp: 0.0, moist: 0.1, relief: 0.15, special: { peaks: 0.18 } },
  goblins: { latitude: -0.05, temp: 0.08, moist: 0.25, relief: 0, special: {} },
  trolls: { latitude: 0.02, temp: 0.2, moist: 0.25, relief: 0.04, special: {} },
  abyssals: { latitude: -0.66, temp: -0.1, moist: 0.0, relief: 0.05, special: { rift: 0.3 } },
};

/** Biomes that suit a kingdom's lore terrain (seed placement and homeland shaping). */
export const TERRAIN_BIOMES: Record<string, string[]> = {
  plains: ["grassland", "steppe"],
  mountains: ["mountains", "hills", "peaks"],
  highlands: ["hills"],
  underground: ["mountains", "hills"],
  tundra: ["tundra", "snow"],
  volcanic: ["volcanic", "ashlands"],
  forest: ["forest", "enchanted-forest"],
  coast: ["coast"],
  islands: ["coast"],
  desert: ["desert"],
  swamp: ["swamp"],
  jungle: ["jungle"],
  riftland: ["riftland"],
  skyreach: ["peaks", "mountains"],
  steppe: ["steppe", "grassland"],
};
