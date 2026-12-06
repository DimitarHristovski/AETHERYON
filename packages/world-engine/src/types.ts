/** The established world, as it exists before the player's empire is founded. */

/** Bump whenever generation changes the planet a seed produces (stored campaigns record it). */
export const WORLD_VERSION = 4;

/** The seed of the one planet campaigns are played on. */
export const CAMPAIGN_SEED = "aetheryon";

export type WorldConfig = {
  seed: string;
  /** Planet grid (equirectangular; wraps east–west). */
  width: number;
  height: number;
  /** Average provinces per kingdom and territories per province (targets, not limits). */
  provincesPerKingdom: number;
  territoriesPerProvince: number;
  /** Average population of a territory. */
  territoryPopulation: number;
};

export const DEFAULT_WORLD_CONFIG: WorldConfig = {
  seed: "aetheryon",
  width: 2880,
  height: 1440,
  provincesPerKingdom: 14,
  territoriesPerProvince: 20,
  territoryPopulation: 25_000,
};

export const SETTLEMENT_TIERS = [
  { tier: 0, name: "Wilderness", min: 0, max: 100 },
  { tier: 1, name: "Hamlet", min: 100, max: 1_000 },
  { tier: 2, name: "Village", min: 1_000, max: 10_000 },
  { tier: 3, name: "Town", min: 10_000, max: 50_000 },
  { tier: 4, name: "City", min: 50_000, max: 250_000 },
  { tier: 5, name: "Metropolis", min: 250_000, max: 1_000_000 },
  { tier: 6, name: "Megalopolis", min: 1_000_000, max: Infinity },
] as const;

export function tierOf(population: number): number {
  for (let i = SETTLEMENT_TIERS.length - 1; i >= 0; i--) if (population >= SETTLEMENT_TIERS[i]!.min) return i;
  return 0;
}

export type Settlement = {
  name: string;
  tier: number;
  population: number;
  /** Seat of the kingdom (royal capital) or of the province. */
  seat: "royal" | "province" | null;
  districts: number;
};

/** A people living in a territory: the subrace is identified by its ancestral kingdom. */
export type PopulationGroup = { kingdom: string; race: string; subrace: string; share: number };

export type OwnershipState = "independent" | "allied" | "vassalized" | "contested" | "occupied" | "integrated" | "rebellious" | "abandoned";

export type Territory = {
  id: number;
  name: string;
  province: number;
  kingdom: number;
  continent: number;
  /** Planet cells covered, and approximate area. */
  cells: number;
  areaKm2: number;
  /** Cell coordinates of the centre (x may be fractional; wraps). */
  cx: number;
  cy: number;
  biome: string;
  biomes: { biome: string; share: number }[];
  elevation: number;
  fertility: number;
  magic: number;
  coastal: boolean;
  river: boolean;
  climate: "temperate" | "cold" | "arid" | "tropical" | "volcanic";
  population: number;
  tier: number;
  settlements: Settlement[];
  /** Further, unnamed small settlements. */
  villages: number;
  hamlets: number;
  groups: PopulationGroup[];
  workforce: number;
  recruits: number;
  garrison: number;
  buildings: Record<string, number>;
  resources: string[];
  classes: { natural: string; economic: string | null; military: string | null; special: string | null; population: string };
  advantages: string[];
  disadvantages: string[];
  strategicValue: number;
  ownership: { original: number; sovereign: number; controller: number; state: OwnershipState };
  neighbors: number[];
};

export type Province = {
  id: number;
  name: string;
  kingdom: number;
  continent: number;
  territories: number[];
  seat: number;
  population: number;
  cells: number;
};

export type Kingdom = {
  index: number;
  slug: string;
  name: string;
  subrace: string;
  race: string;
  raceName: string;
  continent: number;
  terrain: string;
  color: number;
  capital: { name: string; territory: number };
  government: string;
  ruler: { title: string; name: string; house: string };
  dynasty: string;
  power: number;
  population: number;
  wealth: number;
  army: { standing: number; reserves: number };
  stability: number;
  /** Civilization age reached (existing research). */
  age: number;
  identity: string[];
  provinces: number[];
  territories: number;
};

export type Continent = { index: number; slug: string; name: string; race: string; raceName: string; kingdoms: number[]; cells: number; population: number; cx: number; cy: number };

export type WorldCells = {
  biome: Uint8Array;
  elevation: Uint8Array;
  river: Uint8Array;
  continent: Uint8Array;
  /** 0xFFFF = none (sea). */
  kingdom: Uint16Array;
  province: Uint16Array;
  territory: Uint16Array;
};

export type World = {
  config: WorldConfig;
  width: number;
  height: number;
  cells: WorldCells;
  continents: Continent[];
  kingdoms: Kingdom[];
  provinces: Province[];
  territories: Territory[];
  totals: { population: number; settlements: Record<string, number>; landCells: number; kmPerCell: number };
};

export const NONE = 0xffff;
