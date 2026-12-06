import { describe, expect, it } from "vitest";
import { BuildingState, Construction, Kind, Ownership, Worker } from "@aetheryon/game-engine";
import { GameSession, type GameSetup } from "../src/index";

const setup = (extra: Partial<GameSetup["players"][number]> = {}): GameSetup => ({
  map: { seed: "cultures", size: 64 },
  players: [{ kingdom: "nordheim", controller: "human", cultures: ["zul-mor"], ...extra }],
  sandbox: true,
});

function spotFor(g: GameSession, building: string, civ?: string) {
  const c = g.capitalCentre(0);
  for (let r = 4; r < 14; r++)
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) if (g.checkPlacement(0, building, Math.floor(c.x) + dx, Math.floor(c.y) + dy, false, civ).ok) return { x: Math.floor(c.x) + dx, y: Math.floor(c.y) + dy };
  throw new Error("no spot");
}

describe("multiracial realms", () => {
  it("adopts a people that joins the realm, and replays it", () => {
    const g = new GameSession(setup());
    expect(g.execute({ type: "adopt-culture", player: 0, civ: "grom-kar" }).ok).toBe(true);
    expect(g.players[0]!.cultures).toEqual(["nordheim", "zul-mor", "grom-kar"]);
    expect(g.checkPlacement(0, "house", 0, 0, false, "grom-kar").reasons).not.toContain("unknown building");
    expect(g.execute({ type: "adopt-culture", player: 0, civ: "grom-kar" }).ok).toBe(false);
    expect(g.execute({ type: "adopt-culture", player: 0, civ: "atlantis" }).ok).toBe(false);
    expect(g.commandLog.filter((c) => c.command.type === "adopt-culture")).toHaveLength(1);
  });

  it("builds in the style of any of its peoples, and only theirs", () => {
    const g = new GameSession(setup());
    expect(g.players[0]!.cultures).toEqual(["nordheim", "zul-mor"]);
    const at = spotFor(g, "house", "zul-mor");
    const r = g.execute({ type: "place", player: 0, building: "house", x: at.x, y: at.y, civ: "zul-mor" });
    expect(r.ok).toBe(true);
    const e = (r as { entity: number }).entity;
    expect(g.world.get(e, Kind)!.civ).toBe("zul-mor");
    expect(g.describe(e)!.name).toBe("Stilt Hut");
    // A people the realm does not have cannot build.
    const other = spotFor(g, "house");
    expect(g.execute({ type: "place", player: 0, building: "house", x: other.x, y: other.y, civ: "khazrund" })).toMatchObject({ ok: false });
    // Commands from players without that people are logged and replay identically.
    const copy = GameSession.replay(g.setup, g.commandLog, g.tick);
    expect(copy.checksum()).toBe(g.checksum());
  });

  it("each people trains its own soldiers in its own buildings", () => {
    const g = new GameSession(setup());
    const at = spotFor(g, "barracks", "zul-mor");
    const b = (g.execute({ type: "place", player: 0, building: "barracks", x: at.x, y: at.y, civ: "zul-mor", builders: [] }) as { entity: number }).entity;
    g.world.remove(b, Construction);
    g.world.get(b, BuildingState)!.tier = 1;
    expect(g.execute({ type: "train", player: 0, building: b, unit: "militia" }).ok).toBe(true);
    g.runTicks(40 * g.ticksPerSecond);
    const trolls = g.world.query(Kind, Ownership).filter((e) => g.world.get(e, Kind)!.civ === "zul-mor" && g.world.get(e, Kind)!.category === "unit");
    expect(trolls.map((e) => g.describe(e)!.name)).toContain("Spear Warrior");
  });

  it("raises a prepared settlement: standing buildings of several peoples, resources and people", () => {
    const g = new GameSession(
      setup({
        start: {
          resources: { gold: 700, food: 900, wood: 300, stone: 200 },
          buildings: [
            { building: "house", count: 2 },
            { building: "house", civ: "zul-mor", count: 2 },
            { building: "farm", count: 1 },
          ],
          units: [
            { unit: "worker", count: 6 },
            { unit: "worker", civ: "zul-mor", count: 2 },
          ],
        },
      }),
    );
    const mine = g.world.query(Kind, Ownership).filter((e) => g.world.get(e, Ownership)!.player === 0);
    const buildings = mine.filter((e) => g.world.get(e, Kind)!.category === "building");
    expect(buildings.filter((e) => g.world.get(e, Kind)!.defId === "house").map((e) => g.world.get(e, Kind)!.civ).sort()).toEqual(["nordheim", "nordheim", "zul-mor", "zul-mor"]);
    expect(buildings.every((e) => !g.world.has(e, Construction))).toBe(true);
    expect(mine.filter((e) => g.world.has(e, Worker))).toHaveLength(8);
    expect(g.players[0]!.resources).toMatchObject({ gold: 700, food: 900 });
    // Deterministic like any setup.
    expect(new GameSession(g.setup).checksum()).toBe(g.checksum());
  });
});
