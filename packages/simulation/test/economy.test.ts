import { describe, expect, it } from "vitest";
import { SEASON_SECONDS } from "@aetheryon/game-config";
import { BuildingState, Carrying, Farming, Kind, Ownership, Worker } from "@aetheryon/game-engine";
import { DepositId, TerrainId } from "@aetheryon/terrain-engine";
import { GameSession, growthPerTick, nearestDropOff, seasonAt } from "../src/index";
import { findDepositNear } from "../src/economy";

const newGame = (opts: { sandbox?: boolean; seed?: string; climate?: "temperate" | "cold" } = {}) =>
  new GameSession({
    map: { seed: opts.seed ?? "economy", size: 64, climate: opts.climate ?? "temperate" },
    players: [{ kingdom: "valdoria", controller: "human" }],
    sandbox: opts.sandbox ?? false,
  });

const workers = (g: GameSession) => g.world.query(Worker, Ownership).filter((e) => g.world.get(e, Ownership)!.player === 0);
const seconds = (g: GameSession, s: number) => g.runTicks(s * g.ticksPerSecond);

function nearestDeposit(g: GameSession, kind: number) {
  const c = g.capitalCentre(0);
  const d = findDepositNear(g, Math.floor(c.x), Math.floor(c.y), kind, 30);
  if (!d) throw new Error("no deposit");
  return d;
}

function spot(g: GameSession, building: string) {
  const c = g.capitalCentre(0);
  for (let r = 3; r < 20; r++)
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const x = Math.floor(c.x) + dx;
        const y = Math.floor(c.y) + dy;
        if (g.checkPlacement(0, building, x, y).ok) return { x, y };
      }
  throw new Error(`no spot for ${building}`);
}

function buildNow(g: GameSession, building: string) {
  const s = spot(g, building);
  const r = g.execute({ type: "place", player: 0, building, x: s.x, y: s.y, builders: workers(g) });
  if (!r.ok) throw new Error(r.reason);
  for (let i = 0; i < 240 && g.world.get(r.entity!, BuildingState)!.tier === 0; i++) seconds(g, 1);
  g.execute({ type: "stop", player: 0, units: workers(g) });
  return r.entity!;
}

describe("gathering", () => {
  it("cycles gather → carry → deposit and raises the stockpile", () => {
    const g = newGame();
    const tree = nearestDeposit(g, DepositId.wood!);
    const wood = g.players[0]!.resources.wood!;
    const states = new Set<string>();
    g.execute({ type: "gather", player: 0, units: workers(g).slice(0, 2), x: tree.x, y: tree.y });
    for (let t = 0; t < 90 * g.ticksPerSecond; t++) {
      g.runTicks(1);
      states.add(g.world.get(workers(g)[0]!, Worker)!.state);
    }
    expect(states).toContain("gathering");
    expect(states).toContain("delivering");
    expect(g.players[0]!.resources.wood!).toBeGreaterThan(wood + 20);
  });

  it("clears felled forest and moves on to the next tree", () => {
    const g = newGame();
    const tree = nearestDeposit(g, DepositId.wood!);
    const i = g.map.idx(tree.x, tree.y);
    g.map.depositAmount[i] = 3;
    const w = workers(g)[0]!;
    g.execute({ type: "gather", player: 0, units: [w], x: tree.x, y: tree.y });
    seconds(g, 40);
    expect(g.map.deposit[i]).toBe(0);
    expect(g.map.terrain[i]).toBe(TerrainId.grassland);
    expect(g.dirtyTiles.has(i)).toBe(true);
    const task = g.world.get(w, Worker)!.tasks[0];
    expect(task?.type).toBe("gather");
    expect(task && task.type === "gather" && (task.x !== tree.x || task.y !== tree.y)).toBe(true);
  });

  it("delivers to the nearest drop-off that accepts the resource", () => {
    const g = newGame({ sandbox: true });
    const camp = buildNow(g, "lumber-camp");
    const w = workers(g)[0]!;
    g.world.add(w, Carrying, { resource: "wood", amount: 5, frac: 0 });
    const hall = g.players[0]!.capital;
    const forWood = nearestDropOff(g, w, "wood");
    expect([camp, hall]).toContain(forWood);
    expect(nearestDropOff(g, w, "stone")).toBe(hall); // the lumber camp does not take stone
  });

  it("caps the stockpile at storage capacity and warns once", () => {
    const g = newGame();
    expect(g.storageCapacity(0)).toBe(500);
    g.players[0]!.resources.wood = 495;
    const tree = nearestDeposit(g, DepositId.wood!);
    g.execute({ type: "gather", player: 0, units: workers(g), x: tree.x, y: tree.y });
    seconds(g, 90);
    expect(g.players[0]!.resources.wood).toBe(500);
    // Warned at most once per 30 seconds.
    const warnings = g.drainEvents().filter((e) => e.type === "storage-full").length;
    expect(warnings).toBeGreaterThanOrEqual(1);
    expect(warnings).toBeLessThanOrEqual(3);
  });

  it("rejects gathering where there is nothing to gather", () => {
    const g = newGame();
    const c = g.capitalCentre(0);
    expect(g.execute({ type: "gather", player: 0, units: workers(g), x: Math.floor(c.x), y: Math.floor(c.y) })).toEqual({
      ok: false,
      reason: "nothing to gather there",
    });
  });
});

describe("farming", () => {
  it("plants, grows and harvests crops, and farmers carry the food home", () => {
    const g = newGame({ sandbox: true });
    const farm = buildNow(g, "farm");
    expect(g.world.get(farm, Farming)!.stage).toBe("fallow");
    expect(g.execute({ type: "assign", player: 0, units: workers(g).slice(0, 2), target: farm }).ok).toBe(true);
    const stages = new Set<string>();
    const harvests: number[] = [];
    for (let s = 0; s < 400 && harvests.length === 0; s++) {
      seconds(g, 1);
      stages.add(g.world.get(farm, Farming)!.stage);
      for (const e of g.drainEvents()) if (e.type === "harvest") harvests.push(e.amount);
    }
    expect([...stages]).toEqual(expect.arrayContaining(["growing", "ripe"]));
    const yieldFull = g.players[0]!.civ.crops[0]!.yield;
    expect([yieldFull, yieldFull / 2]).toContain(harvests[0]); // full, or halved by blight
    seconds(g, 60);
    // Farmers carry the harvest to the Town Hall in loads of 10 and replant.
    expect(g.world.get(farm, Farming)!.stock).toBe(0);
    expect(g.world.get(farm, Farming)!.stage).not.toBe("ripe");
  });

  it("limits farmers per farm", () => {
    const g = newGame({ sandbox: true });
    const farm = buildNow(g, "farm");
    g.execute({ type: "assign", player: 0, units: workers(g), target: farm });
    expect(g.workersAssigned(farm, "farm")).toBe(2);
    expect(g.execute({ type: "assign", player: 0, units: workers(g).slice(-1), target: farm })).toEqual({ ok: false, reason: "this farm already has 2 farmers" });
  });

  it("stops wheat in winter while hardy turnips keep growing", () => {
    const g = newGame({ sandbox: true });
    const farm = buildNow(g, "farm");
    g.clock.tick = 3 * SEASON_SECONDS * g.ticksPerSecond;
    expect(seasonAt(g)).toBe("winter");
    const civ = g.players[0]!.civ;
    expect(growthPerTick(g, farm, civ.crops.find((c) => c.id === "wheat")!)).toBe(0);
    expect(growthPerTick(g, farm, civ.crops.find((c) => c.id === "turnips")!)).toBeGreaterThan(0);
  });

  it("grows faster on an irrigated tier II farm and slower in a cold climate", () => {
    const g = newGame({ sandbox: true });
    g.players[0]!.age = 2; // the irrigated tier needs the Town age
    const farm = buildNow(g, "farm");
    const wheat = g.players[0]!.civ.crops[0]!;
    const before = growthPerTick(g, farm, wheat);
    g.execute({ type: "upgrade", player: 0, building: farm, builders: workers(g) });
    for (let i = 0; i < 120 && g.world.get(farm, BuildingState)!.tier < 2; i++) seconds(g, 1);
    expect(growthPerTick(g, farm, wheat)).toBeGreaterThan(before);

    const cold = newGame({ sandbox: true, climate: "cold", seed: "economy" });
    const coldFarm = buildNow(cold, "farm");
    const f = cold.world.get(coldFarm, Farming)!;
    const ref = g.world.get(farm, Farming)!;
    f.fertility = ref.fertility;
    f.water = ref.water;
    expect(growthPerTick(cold, coldFarm, wheat)).toBeLessThan(before);
  });

  it("applies the chosen crop at the next planting", () => {
    const g = newGame({ sandbox: true });
    const farm = buildNow(g, "farm");
    expect(g.execute({ type: "set-crop", player: 0, farm, crop: "turnips" }).ok).toBe(true);
    g.execute({ type: "assign", player: 0, units: workers(g).slice(0, 1), target: farm });
    seconds(g, 30);
    expect(g.world.get(farm, Farming)!.crop).toBe("turnips");
  });
});

describe("population", () => {
  const countWorkers = (g: GameSession) => workers(g).length;

  it("trains workers at the Town Hall for food, and blocks when housing is full", () => {
    const g = newGame();
    const hall = g.players[0]!.capital;
    const food = g.players[0]!.resources.food!;
    expect(g.execute({ type: "train", player: 0, building: hall, unit: "worker" }).ok).toBe(true);
    expect(g.players[0]!.resources.food).toBe(food - 50);
    const before = countWorkers(g);
    seconds(g, 16);
    expect(countWorkers(g)).toBe(before + 1);

    // Fill housing (capacity 10, 8 units now) and try again.
    g.execute({ type: "train", player: 0, building: hall, unit: "worker" });
    g.execute({ type: "train", player: 0, building: hall, unit: "worker" });
    seconds(g, 40);
    expect(g.population(0)).toEqual({ used: 10, capacity: 10 });
    g.execute({ type: "train", player: 0, building: hall, unit: "worker" });
    seconds(g, 20);
    expect(g.population(0).used).toBe(10);
    expect(g.drainEvents().some((e) => e.type === "housing-needed")).toBe(true);
  });

  it("refunds cancelled training", () => {
    const g = newGame();
    const hall = g.players[0]!.capital;
    const food = g.players[0]!.resources.food!;
    g.execute({ type: "train", player: 0, building: hall, unit: "worker" });
    expect(g.execute({ type: "cancel-training", player: 0, building: hall, index: 0 }).ok).toBe(true);
    expect(g.players[0]!.resources.food).toBe(food);
  });

  it("eats food over time; hunger drives inhabitants away", () => {
    const g = newGame();
    g.players[0]!.resources.food = 140; // below the growth threshold, so no newcomers
    const food = g.players[0]!.resources.food!;
    seconds(g, 60);
    // 5 workers × 2 + 2 scouts × 3 = 16 food per minute
    expect(food - g.players[0]!.resources.food!).toBe(16);
    g.players[0]!.resources.food = 0;
    const before = g.world.query(Kind, Ownership).length;
    seconds(g, 65);
    expect(g.world.query(Kind, Ownership).length).toBe(before - 1);
    expect(g.drainEvents().some((e) => e.type === "inhabitant-left")).toBe(true);
  });

  it("grows naturally when food and housing allow", () => {
    const g = newGame();
    g.players[0]!.resources.food = 400;
    const before = countWorkers(g);
    seconds(g, 61);
    expect(countWorkers(g)).toBe(before + 1);
    expect(g.drainEvents().some((e) => e.type === "newcomer")).toBe(true);
  });
});

describe("automatic assignment", () => {
  it("sends idle workers to jobs by priority", () => {
    const g = newGame();
    g.execute({ type: "set-economy", player: 0, autoAssign: true, priorities: { food: 0, wood: 5, stone: 0, iron: 0, gold: 0 } });
    seconds(g, 3);
    for (const w of workers(g)) {
      const t = g.world.get(w, Worker)!.tasks[0];
      expect(t?.type).toBe("gather");
      expect(t && t.type === "gather" && t.deposit).toBe(DepositId.wood);
    }
  });

  it("validates priorities", () => {
    const g = newGame();
    expect(g.execute({ type: "set-economy", player: 0, priorities: { wood: 9 } }).ok).toBe(false);
  });

  it("stays deterministic with the whole economy running", () => {
    const run = () => {
      const g = newGame({ seed: "eco-replay" });
      g.execute({ type: "set-economy", player: 0, autoAssign: true });
      g.execute({ type: "train", player: 0, building: g.players[0]!.capital, unit: "worker" });
      seconds(g, 150);
      return g.checksum();
    };
    expect(run()).toBe(run());
  });
});
