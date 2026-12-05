import { describe, expect, it } from "vitest";
import { BuildingState, Construction, Footprint, Health, Kind, Movement, Ownership, Position, Worker } from "@aetheryon/game-engine";
import { GameSession, type Command } from "../src/index";

const newGame = (opts: { sandbox?: boolean; seed?: string } = {}) =>
  new GameSession({
    map: { seed: opts.seed ?? "construction", size: 64 },
    players: [
      { kingdom: "valdoria", controller: "human" },
      { kingdom: "valdoria", controller: "ai" },
    ],
    sandbox: opts.sandbox ?? true,
    ai: { enabled: false },
  });

/** First valid spot for a building, scanning outward from the capital. */
function spot(g: GameSession, building: string, player = 0, rotated = false) {
  const c = g.capitalCentre(player);
  for (let r = 3; r < 20; r++)
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const x = Math.floor(c.x) + dx;
        const y = Math.floor(c.y) + dy;
        if (g.checkPlacement(player, building, x, y, rotated).ok) return { x, y };
      }
  throw new Error(`no spot for ${building}`);
}

const workers = (g: GameSession, player = 0) =>
  g.world.query(Worker, Ownership).filter((e) => g.world.get(e, Ownership)!.player === player);

const seconds = (g: GameSession, s: number) => g.runTicks(s * g.ticksPerSecond);

describe("placement validation", () => {
  it("rejects water, occupied tiles, deposits, foreign territory and unaffordable buildings", () => {
    const g = newGame({ sandbox: false });
    const hall = g.world.get(g.players[0]!.capital, Footprint)!;
    expect(g.checkPlacement(0, "house", hall.x, hall.y).reasons).toContain("another building is in the way");
    const enemy = g.world.get(g.players[1]!.capital, Footprint)!;
    expect(g.checkPlacement(0, "house", enemy.x - 3, enemy.y).reasons).toContain("must be inside your territory");
    expect(g.checkPlacement(0, "house", -1, -1).reasons).toContain("outside the map");
    const b = spot(g, "barracks");
    g.players[0]!.resources.wood = 0;
    expect(g.checkPlacement(0, "barracks", b.x, b.y).reasons).toContain("not enough wood");
    expect(g.checkPlacement(0, "town-hall", 0, 0).reasons).toContain("Town Hall cannot be built");
  });

  it("enforces resource-proximity rules", () => {
    const g = newGame();
    const q = spot(g, "quarry");
    expect(g.checkPlacement(0, "quarry", q.x, q.y).ok).toBe(true);
    // A tile far from any stone inside territory should fail the proximity rule if one exists.
    const results = [];
    for (let y = 0; y < g.map.height; y++)
      for (let x = 0; x < g.map.width; x++) {
        const r = g.checkPlacement(0, "quarry", x, y);
        if (r.reasons.length === 1 && r.reasons[0]!.startsWith("must be within")) results.push(r);
      }
    expect(results.length).toBeGreaterThan(0);
  });

  it("forbids placing on top of units", () => {
    const g = newGame();
    const w = workers(g)[0]!;
    const p = g.world.get(w, Position)!;
    const r = g.checkPlacement(0, "well", Math.floor(p.x / 1000), Math.floor(p.y / 1000));
    expect(r.ok).toBe(false);
  });

  it("supports rotating non-square footprints", () => {
    const g = newGame();
    const a = g.checkPlacement(0, "barracks", 0, 0, false);
    const b = g.checkPlacement(0, "barracks", 0, 0, true);
    expect([a.w, a.h]).toEqual([4, 3]);
    expect([b.w, b.h]).toEqual([3, 4]);
    expect(g.checkPlacement(0, "house", 0, 0, true).w).toBe(2); // square: rotation has no effect
  });
});

describe("construction", () => {
  it("deducts the cost, sends the nearest idle worker and completes after the build time", () => {
    const g = newGame({ sandbox: false });
    const woodBefore = g.players[0]!.resources.wood!;
    const s = spot(g, "house");
    const r = g.execute({ type: "place", player: 0, building: "house", x: s.x, y: s.y });
    expect(r.ok).toBe(true);
    const site = (r as { entity: number }).entity;
    expect(g.players[0]!.resources.wood).toBe(woodBefore - 50);
    expect(g.world.get(site, BuildingState)!.tier).toBe(0);
    expect(workers(g).filter((w) => g.world.get(w, Worker)!.tasks.length > 0)).toHaveLength(1);

    seconds(g, 60);
    expect(g.world.has(site, Construction)).toBe(false);
    expect(g.world.get(site, BuildingState)!.tier).toBe(1);
    const hp = g.world.get(site, Health)!;
    expect(hp.current).toBe(hp.max);
    expect(g.population(0).capacity).toBe(15);
    expect(g.drainEvents().some((e) => e.type === "construction-complete")).toBe(true);
  });

  it("makes no progress without builders and goes faster with more (up to the limit)", () => {
    const progressWith = (n: number) => {
      const g = newGame();
      const s = spot(g, "barracks");
      const ws = workers(g).slice(0, n);
      const r = g.execute({ type: "place", player: 0, building: "barracks", x: s.x, y: s.y, builders: n === 0 ? [] : ws });
      const site = (r as { entity: number }).entity;
      if (n === 0) g.execute({ type: "stop", player: 0, units: workers(g) });
      seconds(g, 10);
      const c = g.world.get(site, Construction)!;
      return c.work / c.total;
    };
    expect(progressWith(0)).toBe(0);
    const one = progressWith(1);
    const four = progressWith(4);
    expect(one).toBeGreaterThan(0);
    expect(four).toBeGreaterThan(one * 2);
  });

  it("lets one worker process a queue of construction projects in order", () => {
    const g = newGame();
    const w = workers(g)[0]!;
    const a = spot(g, "well");
    const siteA = (g.execute({ type: "place", player: 0, building: "well", x: a.x, y: a.y, builders: [w] }) as { entity: number }).entity;
    const b = spot(g, "well");
    const siteB = (g.execute({ type: "place", player: 0, building: "well", x: b.x, y: b.y, builders: [w], queue: true }) as { entity: number }).entity;
    expect(g.world.get(w, Worker)!.tasks).toHaveLength(2);
    seconds(g, 40);
    expect(g.world.get(siteA, BuildingState)!.tier).toBe(1);
    expect(g.world.get(siteB, BuildingState)!.tier).toBe(1);
    expect(g.world.get(w, Worker)!.state).toBe("idle");
  });

  it("walks builders around buildings instead of through them", () => {
    const g = newGame();
    const hall = g.world.get(g.players[0]!.capital, Footprint)!;
    const s = spot(g, "house");
    g.execute({ type: "place", player: 0, building: "house", x: s.x, y: s.y, builders: workers(g) });
    for (let t = 0; t < 30 * g.ticksPerSecond; t++) {
      g.runTicks(1);
      for (const w of workers(g)) {
        const p = g.world.get(w, Position)!;
        const tx = Math.floor(p.x / 1000);
        const ty = Math.floor(p.y / 1000);
        const insideHall = tx >= hall.x && tx < hall.x + hall.w && ty >= hall.y && ty < hall.y + hall.h;
        expect(insideHall).toBe(false);
      }
    }
  });

  it("refunds the unspent share when construction is cancelled and frees the tiles", () => {
    const g = newGame({ sandbox: false });
    const s = spot(g, "house");
    const site = (g.execute({ type: "place", player: 0, building: "house", x: s.x, y: s.y }) as { entity: number }).entity;
    const before = g.players[0]!.resources.wood!;
    expect(g.execute({ type: "cancel", player: 0, building: site }).ok).toBe(true);
    expect(g.players[0]!.resources.wood).toBe(before + 50);
    expect(g.world.isAlive(site)).toBe(false);
    expect(g.checkPlacement(0, "house", s.x, s.y).ok).toBe(true);
  });
});

describe("upgrades, demolition and repair", () => {
  const built = (g: GameSession, building: string) => {
    const s = spot(g, building);
    const e = (g.execute({ type: "place", player: 0, building, x: s.x, y: s.y, builders: workers(g) }) as { entity: number }).entity;
    seconds(g, 90);
    expect(g.world.get(e, BuildingState)!.tier).toBe(1);
    return e;
  };

  it("upgrades through tiers, raising stats and charging each tier's cost", () => {
    const g = newGame();
    g.players[0]!.age = 3; // tiers II and III need the Town and Kingdom ages
    const house = built(g, "house");
    const info = g.upgradeInfo(house);
    expect(info).toMatchObject({ available: true, tier: 2, name: "Established" });
    const stone = g.players[0]!.resources.stone!;
    expect(g.execute({ type: "upgrade", player: 0, building: house, builders: workers(g) }).ok).toBe(true);
    expect(g.players[0]!.resources.stone).toBe(stone - 30);
    expect(g.upgradeInfo(house).reason).toBe("already upgrading");
    seconds(g, 60);
    expect(g.world.get(house, BuildingState)!.tier).toBe(2);
    expect(g.world.get(house, Health)!.max).toBe(550);
    expect(g.population(0).capacity).toBe(10 + 8);
    g.execute({ type: "upgrade", player: 0, building: house, builders: workers(g) });
    seconds(g, 60);
    expect(g.upgradeInfo(house)).toMatchObject({ available: false, reason: "highest tier reached" });
  });

  it("demolishes with a partial refund but protects the capital", () => {
    const g = newGame();
    const house = built(g, "house");
    const wood = g.players[0]!.resources.wood!;
    expect(g.execute({ type: "demolish", player: 0, building: house }).ok).toBe(true);
    expect(g.players[0]!.resources.wood).toBe(wood + 10);
    expect(g.world.isAlive(house)).toBe(false);
    expect(g.execute({ type: "demolish", player: 0, building: g.players[0]!.capital })).toEqual({ ok: false, reason: "the capital cannot be demolished" });
  });

  it("repairs damage with workers, charging resources, and stalls when resources run out", () => {
    const g = newGame();
    const house = built(g, "house");
    const hp = g.world.get(house, Health)!;
    hp.current = 100;
    const wood = g.players[0]!.resources.wood!;
    expect(g.execute({ type: "assign", player: 0, units: workers(g).slice(0, 1), target: house }).ok).toBe(true);
    seconds(g, 60);
    expect(hp.current).toBe(hp.max);
    const spent = wood - g.players[0]!.resources.wood!;
    expect(spent).toBeGreaterThan(10);
    expect(spent).toBeLessThanOrEqual(25); // ≤ half of the 50 wood tier I cost

    hp.current = 100;
    g.players[0]!.resources.wood = 0;
    g.execute({ type: "assign", player: 0, units: workers(g).slice(0, 1), target: house });
    seconds(g, 20);
    expect(hp.current).toBeLessThan(hp.max);
    expect(g.drainEvents().some((e) => e.type === "repair-stalled")).toBe(true);
  });

  it("refuses commands for other players' entities", () => {
    const g = newGame();
    expect(g.execute({ type: "demolish", player: 1, building: g.players[0]!.capital }).ok).toBe(false);
    expect(g.execute({ type: "move", player: 1, units: workers(g, 0), x: 1, y: 1 }).ok).toBe(false);
  });
});

describe("determinism", () => {
  it("reproduces the same state from the same seed and command log", () => {
    const play = () => {
      const g = newGame({ seed: "replay" });
      const s1 = spot(g, "house");
      const cmds: Command[] = [
        { type: "place", player: 0, building: "house", x: s1.x, y: s1.y, builders: workers(g).slice(0, 2) },
      ];
      g.execute(cmds[0]!);
      seconds(g, 5);
      const s2 = spot(g, "barracks");
      g.execute({ type: "place", player: 0, building: "barracks", x: s2.x, y: s2.y, builders: workers(g).slice(2) });
      seconds(g, 30);
      return { sum: g.checksum(), log: g.commandLog.length, moving: g.world.query(Movement).length, kinds: g.world.query(Kind).length };
    };
    expect(play()).toEqual(play());
  });
});
