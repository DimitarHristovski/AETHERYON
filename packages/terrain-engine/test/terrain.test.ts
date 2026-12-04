import { describe, expect, it } from "vitest";
import { DepositId, TERRAINS, TerrainId, TileMap } from "../src/index";

describe("terrain definitions", () => {
  it("covers all twenty specified terrain types with unique keys", () => {
    expect(TERRAINS).toHaveLength(20);
    expect(new Set(TERRAINS.map((t) => t.key)).size).toBe(20);
    TERRAINS.forEach((t, i) => expect(t.id).toBe(i));
  });

  it("never makes impassable or water terrain buildable", () => {
    for (const t of TERRAINS) if (t.moveCost === 0 || t.water) expect(t.buildable).toBe(false);
  });
});

describe("TileMap", () => {
  const make = () => {
    const m = new TileMap(8, 8);
    m.terrain.fill(TerrainId.grassland!);
    return m;
  };

  it("computes 4-neighbour autotile masks, treating all water as one group", () => {
    const m = make();
    m.terrain[m.idx(3, 3)] = TerrainId.lake!;
    m.terrain[m.idx(3, 2)] = TerrainId.river!; // north neighbour, also water
    expect(m.autotileMask(3, 3)).toBe(0b0001);
    expect(m.autotileMask(4, 3)).toBe(0b0111); // west neighbour is water → W bit clear
    expect(m.autotileMask(0, 0)).toBe(0b1111); // map edge counts as matching
  });

  it("validates building areas against terrain, deposits and ownership", () => {
    const m = make();
    expect(m.isAreaBuildable(0, 0, 4, 4)).toBe(true);
    m.deposit[m.idx(2, 2)] = DepositId.stone!;
    expect(m.isAreaBuildable(0, 0, 4, 4)).toBe(false);
    m.deposit[m.idx(2, 2)] = 0;
    m.owner[m.idx(1, 1)] = 1;
    expect(m.isAreaBuildable(0, 0, 4, 4, 0)).toBe(false);
    expect(m.isAreaBuildable(0, 0, 4, 4, 1)).toBe(true);
    expect(m.isAreaBuildable(6, 6, 4, 4)).toBe(false); // out of bounds
  });

  it("changes checksum when any tile data changes", () => {
    const m = make();
    const before = m.checksum();
    m.fertility[5] = 1;
    expect(m.checksum()).not.toBe(before);
  });
});
