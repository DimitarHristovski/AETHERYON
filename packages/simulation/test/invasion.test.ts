import { describe, expect, it } from "vitest";
import { BuildingState, Construction, Health, Kind, Ownership } from "@aetheryon/game-engine";
import { GameSession, settlementSummary, type GameSetup } from "../src/index";

const setup = (invasions: GameSetup["invasions"]): GameSetup => ({
  map: { seed: "invasion", size: 64 },
  players: [
    { kingdom: "nordheim", controller: "human" },
    { kingdom: "grom-kar", controller: "ai", external: true },
  ],
  sandbox: true,
  ai: { enabled: false },
  diplomacy: { startAtWar: false },
  invasions,
});
const seconds = (g: GameSession, s: number) => g.runTicks(s * g.ticksPerSecond);

describe("invasions", () => {
  it("an off-map host has no town, is at war, and never decides the game", () => {
    const g = new GameSession(setup([]));
    expect(g.players[1]!.external).toBe(true);
    expect(g.world.query(Kind, Ownership).some((e) => g.world.get(e, Ownership)!.player === 1)).toBe(false);
    expect(g.diplomacy.rel(0, 1).stance).toBe("war");
    seconds(g, 10);
    expect(g.players[1]!.defeated).toBe(false);
    expect(g.winner).toBeNull();
  });

  it("warns, arrives from its edge, and is repelled when its last soldier falls", () => {
    const g = new GameSession(setup([{ by: 1, atSeconds: 20, warnSeconds: 10, from: "north", units: [{ unit: "militia", count: 3 }] }]));
    const c = g.capitalCentre(0);
    for (let i = 0; i < 8; i++) g.spawnUnit(0, "man-at-arms", Math.floor(c.x) + (i % 4) - 2 + 0.5, Math.floor(c.y) - 4 + Math.floor(i / 4) + 0.5);
    seconds(g, 12);
    expect(g.drainEvents().some((e) => e.type === "invasion-warning")).toBe(true);
    seconds(g, 9);
    const arrived = g.drainEvents().find((e) => e.type === "invasion");
    expect(arrived).toMatchObject({ size: 3, from: "north" });
    const host = g.invasionUnits[0]!;
    for (const e of host) expect(g.describe(e)!.tile.y).toBeLessThan(12);
    seconds(g, 120);
    expect(g.invasionState[0]).toBe("repelled");
    expect(settlementSummary(g)).toMatchObject({ repelled: 1, invasions: 1, fallen: false, nextInvasionIn: null });
  });

  it("an undefended seat falls to a strong host", () => {
    const big = [{ unit: "man-at-arms", count: 12 }, { unit: "battering-ram", count: 2 }];
    const g = new GameSession(setup([{ by: 1, atSeconds: 5, from: "south", units: big }]));
    for (const e of g.world.query(Kind, Ownership)) if (g.world.get(e, Ownership)!.player === 0 && g.world.get(e, Kind)!.category === "unit") g.world.destroy(e);
    seconds(g, 400);
    expect(g.players[0]!.defeated).toBe(true);
    expect(settlementSummary(g).fallen).toBe(true);
  });
});

describe("traps", () => {
  it("wound the first enemy to step on them, are spent, and let friends walk over", () => {
    const g = new GameSession(setup([]));
    const c = g.capitalCentre(0);
    let at = { x: 0, y: 0 };
    for (let dx = 4; dx < 10 && !at.x; dx++) if (g.checkPlacement(0, "spike-trap", Math.floor(c.x) + dx, Math.floor(c.y)).ok) at = { x: Math.floor(c.x) + dx, y: Math.floor(c.y) };
    const trap = (g.execute({ type: "place", player: 0, building: "spike-trap", x: at.x, y: at.y, builders: [] }) as { entity: number }).entity;
    g.world.remove(trap, Construction);
    g.world.get(trap, BuildingState)!.tier = 1;
    expect(g.moveCost(at.x, at.y)).toBeGreaterThan(0); // passable
    const friend = g.spawnUnit(0, "militia", at.x + 0.5, at.y + 0.5);
    seconds(g, 1);
    expect(g.world.get(friend, Health)!.current).toBe(g.world.get(friend, Health)!.max);
    const foe = g.spawnUnit(1, "militia", at.x + 0.5, at.y + 0.5);
    const hp = g.world.get(foe, Health)!.current;
    seconds(g, 1);
    expect(g.world.isAlive(foe) ? g.world.get(foe, Health)!.current : 0).toBeLessThan(hp);
    expect(g.world.isAlive(trap)).toBe(false);
  });
});

