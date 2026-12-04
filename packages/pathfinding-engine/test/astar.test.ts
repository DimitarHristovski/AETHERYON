import { describe, expect, it } from "vitest";
import { adjacentToRect, atTile, Pathfinder, type CostGrid } from "../src/index";

const gridFrom = (rows: string[]): CostGrid => ({
  width: rows[0]!.length,
  height: rows.length,
  // '#' blocked, '~' slow (cost 40), '.' normal
  cost: (x, y) => ({ "#": 0, "~": 40, ".": 10 })[rows[y]![x]!] ?? 10,
});

describe("A* pathfinding", () => {
  it("finds a straight path on open ground", () => {
    const pf = new Pathfinder(gridFrom(["....", "....", "...."]));
    const r = pf.find(0, 0, atTile(3, 0))!;
    expect(r.path).toEqual([[0, 0], [1, 0], [2, 0], [3, 0]]);
  });

  it("routes around walls and never cuts corners", () => {
    const rows = ["......", ".####.", ".#....", ".#.##.", "......"];
    const g = gridFrom(rows);
    const r = new Pathfinder(g).find(0, 0, atTile(2, 2))!;
    expect(r).not.toBeNull();
    for (const [x, y] of r.path) expect(rows[y]![x]).not.toBe("#");
    for (let i = 1; i < r.path.length; i++) {
      const [ax, ay] = r.path[i - 1]!;
      const [bx, by] = r.path[i]!;
      if (ax !== bx && ay !== by) {
        expect(g.cost(bx, ay)).toBeGreaterThan(0);
        expect(g.cost(ax, by)).toBeGreaterThan(0);
      }
    }
  });

  it("prefers a longer route over expensive terrain", () => {
    const pf = new Pathfinder(gridFrom([".~~~.", ".....", "....."]));
    const r = pf.find(0, 0, atTile(4, 0))!;
    expect(r.path.some(([, y]) => y === 1)).toBe(true);
  });

  it("returns null when the goal is unreachable or the budget runs out", () => {
    expect(new Pathfinder(gridFrom(["..#..", "..#..", "..#.."])).find(0, 0, atTile(4, 0))).toBeNull();
    const big: CostGrid = { width: 300, height: 300, cost: () => 10 };
    expect(new Pathfinder(big).find(0, 0, atTile(299, 299), 100)).toBeNull();
  });

  it("stops next to a building footprint", () => {
    const rows = ["........", "...##...", "...##...", "........"];
    const r = new Pathfinder(gridFrom(rows)).find(0, 0, adjacentToRect(3, 1, 2, 2))!;
    const [x, y] = r.path.at(-1)!;
    expect(rows[y]![x]).toBe(".");
    expect(Math.abs(x - 3.5)).toBeLessThanOrEqual(1.5);
    expect(Math.abs(y - 1.5)).toBeLessThanOrEqual(1.5);
  });

  it("is deterministic and reusable across many searches", () => {
    const pf = new Pathfinder(gridFrom(["........", ".##..##.", "........", ".##..##.", "........"]));
    const a = pf.find(0, 0, atTile(7, 4))!.path;
    for (let i = 0; i < 50; i++) pf.find(i % 8, 0, atTile(7, 4));
    expect(pf.find(0, 0, atTile(7, 4))!.path).toEqual(a);
  });
});
