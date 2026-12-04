import { describe, expect, it } from "vitest";
import { Footprint, Kind, Ownership, Position } from "@aetheryon/game-engine";
import { GameSession } from "../src/index";

const skirmish = (seed = "test") =>
  new GameSession({
    map: { seed, size: 128 },
    players: [
      { kingdom: "valdoria", controller: "human" },
      { kingdom: "valdoria", controller: "ai" },
    ],
  });

describe("GameSession setup", () => {
  it("gives each player one Town Hall, five workers and two scouts", () => {
    const g = skirmish();
    for (const p of [0, 1]) {
      const mine = g.world.query(Kind, Ownership).filter((e) => g.world.get(e, Ownership)!.player === p);
      const kinds = mine.map((e) => g.world.get(e, Kind)!.defId).sort();
      expect(kinds).toEqual(["scout", "scout", "town-hall", "worker", "worker", "worker", "worker", "worker"]);
    }
  });

  it("starts with limited resources and a small owned territory", () => {
    const g = skirmish();
    expect(g.players[0]!.resources.wood).toBe(150);
    const owned = [...g.map.owner].filter((o) => o === 0).length;
    expect(owned).toBeGreaterThan(100);
    expect(owned).toBeLessThan(g.map.size * 0.05);
    expect(g.population(0)).toEqual({ used: 7, capacity: 10 });
  });

  it("is deterministic for a seed", () => {
    const pos = (g: GameSession) => g.world.query(Position).map((e) => g.world.get(e, Position));
    expect(pos(skirmish("same"))).toEqual(pos(skirmish("same")));
  });

  it("picks units before the building beneath them, and buildings by footprint", () => {
    const g = skirmish();
    const hall = g.players[0]!.capital;
    const f = g.world.get(hall, Footprint)!;
    expect(g.pick(f.x + 1.5, f.y + 1.5)).toBe(hall);
    const worker = g.world.query(Kind).find((e) => g.world.get(e, Kind)!.defId === "worker")!;
    const p = g.world.get(worker, Position)!;
    expect(g.pick(p.x / 1000, p.y / 1000)).toBe(worker);
    expect(g.describe(worker)?.name).toBe("Valdorian Freeholder");
  });

  it("refuses civilizations that are not playable yet", () => {
    expect(() => new GameSession({ map: {}, players: [{ kingdom: "aelthalas", controller: "human" }] })).toThrow(/not playable/);
  });
});
