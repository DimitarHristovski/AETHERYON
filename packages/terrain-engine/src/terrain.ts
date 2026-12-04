/**
 * Terrain definitions. Per-tile values (elevation, fertility, deposits, owner…) live in TileMap;
 * these are the properties shared by every tile of a terrain type.
 */
export type Hazard = "none" | "cold" | "heat" | "poison" | "corruption" | "void";
export type TerrainGroup = "water" | "land" | "rough" | "special";

export type TerrainDef = {
  id: number;
  key: string;
  name: string;
  group: TerrainGroup;
  /** Movement cost multiplier ×10 (10 = normal). 0 = impassable for ground units. */
  moveCost: number;
  buildable: boolean;
  water: boolean;
  /** Added to a unit's vision radius when standing here (tiles). */
  visionModifier: number;
  /** Percent damage reduction for defenders standing here. */
  defenseBonus: number;
  hazard: Hazard;
  /** Baseline fertility 0–100 before moisture/water adjustments. */
  baseFertility: number;
  /** Placeholder render colour (0xRRGGBB) until terrain art is approved. */
  color: number;
};

const T = (
  id: number,
  key: string,
  name: string,
  group: TerrainGroup,
  moveCost: number,
  buildable: boolean,
  water: boolean,
  visionModifier: number,
  defenseBonus: number,
  hazard: Hazard,
  baseFertility: number,
  color: number,
): TerrainDef => ({ id, key, name, group, moveCost, buildable, water, visionModifier, defenseBonus, hazard, baseFertility, color });

export const TERRAINS: readonly TerrainDef[] = [
  T(0, "ocean", "Ocean", "water", 0, false, true, 1, 0, "none", 0, 0x1e3a5a),
  T(1, "lake", "Lake", "water", 0, false, true, 1, 0, "none", 0, 0x2f5f86),
  T(2, "river", "River", "water", 40, false, true, 0, -10, "none", 0, 0x3b7bab),
  T(3, "beach", "Beach", "land", 12, true, false, 1, 0, "none", 15, 0xd8c690),
  T(4, "grassland", "Grassland", "land", 10, true, false, 0, 0, "none", 70, 0x6f9a4a),
  T(5, "forest", "Forest", "rough", 18, false, false, -2, 20, "none", 40, 0x2f5e32),
  T(6, "hills", "Hills", "rough", 16, true, false, 2, 25, "none", 30, 0x8a7d5a),
  T(7, "mountains", "Mountains", "rough", 0, false, false, 3, 40, "cold", 0, 0x6e6a66),
  T(8, "desert", "Desert", "land", 14, true, false, 1, 0, "heat", 5, 0xd6b46a),
  T(9, "swamp", "Swamp", "rough", 24, false, false, -1, 5, "poison", 35, 0x4d5a3a),
  T(10, "jungle", "Jungle", "rough", 22, false, false, -2, 20, "heat", 55, 0x24602c),
  T(11, "snow", "Snow", "land", 16, true, false, 0, 0, "cold", 8, 0xe6ecef),
  T(12, "ice", "Ice", "land", 18, false, false, 1, 0, "cold", 0, 0xbfe0ee),
  T(13, "volcanic", "Volcanic rock", "rough", 20, false, false, 1, 15, "heat", 10, 0x3a2a26),
  T(14, "ashlands", "Ashlands", "land", 13, true, false, 0, 0, "heat", 25, 0x6b625c),
  T(15, "underground", "Underground", "special", 14, true, false, -3, 10, "none", 10, 0x2a2622),
  T(16, "enchanted-forest", "Enchanted forest", "rough", 18, false, false, -2, 20, "none", 60, 0x2f6d5a),
  T(17, "corrupted", "Corrupted land", "special", 14, true, false, -1, 0, "corruption", 5, 0x4a3350),
  T(18, "celestial", "Celestial land", "special", 10, true, false, 2, 10, "none", 60, 0xe9e2c4),
  T(19, "void", "Void-touched land", "special", 16, false, false, -2, 0, "void", 0, 0x1c1a2e),
];

export const TerrainId = Object.fromEntries(TERRAINS.map((t) => [t.key, t.id])) as Record<string, number>;

export const terrainDef = (id: number): TerrainDef => {
  const d = TERRAINS[id];
  if (!d) throw new RangeError(`unknown terrain id ${id}`);
  return d;
};

export const isWalkable = (d: TerrainDef) => d.moveCost > 0;
