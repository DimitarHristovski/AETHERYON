import { describe, expect, it } from "vitest";
import { BuildingState, Construction, Footprint, Health, Movement, Order, Ownership, Position, Projectile, Raider } from "@aetheryon/game-engine";
import { GameSession } from "../src/index";
import { computeDamage } from "../src/combat";
import { formationTargets, RAID_FIRST_SECONDS } from "../src/military";

const newGame = (opts: { raids?: boolean; seed?: string } = {}) =>
  new GameSession({
    map: { seed: opts.seed ?? "battle", size: 64 },
    players: [
      { kingdom: "valdoria", controller: "human" },
      { kingdom: "valdoria", controller: "ai" },
    ],
    sandbox: true,
    raids: opts.raids,
  });

const seconds = (g: GameSession, s: number) => g.runTicks(s * g.ticksPerSecond);

/** A walkable tile near (x, y) that is not inside a footprint. */
function open(g: GameSession, x: number, y: number) {
  for (let r = 0; r < 12; r++)
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        const tx = x + dx;
        const ty = y + dy;
        if (g.map.inBounds(tx, ty) && g.moveCost(tx, ty) === 10) return { x: tx, y: ty };
      }
  throw new Error("no open tile");
}

/** Spawns a unit on an open tile near the player-0 capital, offset by (dx, dy). */
function spawn(g: GameSession, player: number, unit: string, dx: number, dy: number) {
  const c = g.capitalCentre(0);
  const t = open(g, Math.floor(c.x) + dx, Math.floor(c.y) + dy);
  return g.spawnUnit(player, unit, t.x + 0.5, t.y + 0.5);
}

const alive = (g: GameSession, e: number) => g.world.isAlive(e) && g.world.get(e, Health)!.current > 0;

describe("damage and counters", () => {
  it("rewards the right counters", () => {
    const g = newGame();
    const knight = spawn(g, 1, "knight", 8, 0);
    const shield = spawn(g, 1, "shieldbearer", 8, 2);
    const civ = g.players[0]!.civ;
    const c = (id: string) => civ.units.find((u) => u.id === id)!.combat!;
    // Pikes against cavalry hit far harder than militia do.
    expect(computeDamage(g, c("pikeman"), knight)).toBeGreaterThan(2 * computeDamage(g, c("militia"), knight));
    // Arrows barely scratch a shieldwall.
    expect(computeDamage(g, c("longbowman"), shield)).toBe(1);
    // Magic ignores armour but not magic resistance.
    expect(computeDamage(g, c("battle-mage"), shield)).toBeGreaterThan(computeDamage(g, c("man-at-arms"), shield));
    // Buildings shrug off arrows.
    expect(computeDamage(g, c("longbowman"), g.players[1]!.capital)).toBe(1);
  });
});

describe("melee, ranged and support", () => {
  it("idle soldiers engage nearby enemies until one side falls", () => {
    const g = newGame();
    const a = spawn(g, 0, "man-at-arms", 7, 0);
    const b = spawn(g, 1, "militia", 9, 0);
    seconds(g, 40);
    expect(alive(g, a)).toBe(true);
    expect(g.world.isAlive(b)).toBe(false);
    expect(g.drainEvents().some((e) => e.type === "unit-killed" && e.player === 1)).toBe(true);
  });

  it("archers fire projectiles that deal damage at range", () => {
    const g = newGame();
    const archer = spawn(g, 0, "longbowman", 7, 0);
    const target = spawn(g, 1, "shieldbearer", 12, 0);
    g.execute({ type: "order", player: 0, units: [archer], order: "hold" });
    let sawProjectile = false;
    for (let t = 0; t < 10 * g.ticksPerSecond; t++) {
      g.runTicks(1);
      if (g.world.query(Projectile).length > 0) sawProjectile = true;
    }
    expect(sawProjectile).toBe(true);
    expect(g.world.get(target, Health)!.current).toBeLessThan(g.world.get(target, Health)!.max);
  });

  it("healers restore injured allies", () => {
    const g = newGame();
    const healer = spawn(g, 0, "healer", 7, 0);
    const hurt = spawn(g, 0, "man-at-arms", 8, 0);
    g.world.get(hurt, Health)!.current = 50;
    seconds(g, 6);
    expect(g.world.get(hurt, Health)!.current).toBeGreaterThan(50);
    expect(alive(g, healer)).toBe(true);
  });

  it("battle mages splash packed enemies", () => {
    const g = newGame();
    const mage = spawn(g, 0, "battle-mage", 7, 0);
    g.execute({ type: "order", player: 0, units: [mage], order: "hold" });
    const pack = [spawn(g, 1, "shieldbearer", 11, 0), spawn(g, 1, "shieldbearer", 11, 1), spawn(g, 1, "shieldbearer", 12, 0)];
    for (const e of pack) g.execute({ type: "order", player: 1, units: [e], order: "hold" });
    seconds(g, 8);
    const damaged = pack.filter((e) => g.world.get(e, Health)!.current < g.world.get(e, Health)!.max);
    expect(damaged.length).toBeGreaterThanOrEqual(2);
  });
});

describe("orders", () => {
  it("hold position fights only within reach and never chases", () => {
    const g = newGame();
    const a = spawn(g, 0, "militia", 7, 0);
    spawn(g, 1, "militia", 11, 0);
    g.execute({ type: "order", player: 0, units: [a], order: "hold" });
    g.execute({ type: "order", player: 1, units: g.world.query(Order).filter((e) => g.world.get(e, Ownership)!.player === 1), order: "hold" });
    const start = { ...g.world.get(a, Position)! };
    seconds(g, 5);
    expect(g.world.get(a, Position)).toEqual(start);
  });

  it("a move order walks past enemies; attack-move engages them", () => {
    const g = newGame();
    const enemy = spawn(g, 1, "shieldbearer", 10, 0);
    g.execute({ type: "order", player: 1, units: [enemy], order: "hold" });
    const runner = spawn(g, 0, "militia", 6, -2);
    const dest = open(g, Math.floor(g.capitalCentre(0).x) + 14, Math.floor(g.capitalCentre(0).y));
    g.execute({ type: "order", player: 0, units: [runner], order: "move", x: dest.x, y: dest.y });
    seconds(g, 1);
    expect(g.world.get(runner, Order)!.type).toBe("move");
    expect(g.world.get(enemy, Health)!.current).toBe(g.world.get(enemy, Health)!.max);

    const fighter = spawn(g, 0, "man-at-arms", 6, 2);
    g.execute({ type: "order", player: 0, units: [fighter], order: "attack-move", x: dest.x, y: dest.y });
    seconds(g, 15);
    expect(g.world.get(enemy, Health)!.current).toBeLessThan(g.world.get(enemy, Health)!.max);
  });

  it("patrols back and forth between two points", () => {
    const g = newGame();
    const u = spawn(g, 0, "militia", 7, 0);
    const start = g.world.get(u, Position)!;
    const sx = Math.floor(start.x / 1000);
    const dest = open(g, sx + 4, Math.floor(start.y / 1000));
    g.execute({ type: "order", player: 0, units: [u], order: "patrol", x: dest.x, y: dest.y });
    const xs = new Set<number>();
    for (let t = 0; t < 12 * g.ticksPerSecond; t++) {
      g.runTicks(1);
      xs.add(Math.floor(g.world.get(u, Position)!.x / 1000));
    }
    expect(xs.has(sx)).toBe(true);
    expect(xs.has(dest.x)).toBe(true);
    expect(g.world.get(u, Order)!.type).toBe("patrol");
  });

  it("rejects attacking your own units and orders without soldiers", () => {
    const g = newGame();
    const a = spawn(g, 0, "militia", 7, 0);
    const b = spawn(g, 0, "militia", 8, 0);
    expect(g.execute({ type: "order", player: 0, units: [a], order: "attack", target: b }).ok).toBe(false);
    expect(g.execute({ type: "order", player: 1, units: [a], order: "stop" }).ok).toBe(false);
  });
});

describe("formations and flying", () => {
  it("assigns every unit its own walkable slot", () => {
    const g = newGame();
    const units = Array.from({ length: 9 }, (_, i) => spawn(g, 0, "militia", 6 + (i % 3), -1 + Math.floor(i / 3)));
    const c = g.capitalCentre(0);
    const dest = open(g, Math.floor(c.x) + 14, Math.floor(c.y));
    for (const f of ["line", "column", "square", "wedge", "loose"] as const) {
      const slots = formationTargets(g, units, dest.x, dest.y, f);
      const keys = [...slots.values()].map((p) => `${p.x},${p.y}`);
      expect(new Set(keys).size).toBe(9);
      for (const p of slots.values()) expect(g.moveCost(p.x, p.y)).toBeGreaterThan(0);
    }
  });

  it("flies straight over buildings", () => {
    const g = newGame();
    const hall = g.world.get(g.players[0]!.capital, Footprint)!;
    const griffin = spawn(g, 0, "griffin-knight", -6, 0);
    const p = g.world.get(griffin, Position)!;
    const far = { x: hall.x + hall.w + 4, y: Math.floor(p.y / 1000) };
    g.execute({ type: "order", player: 0, units: [griffin], order: "move", x: far.x, y: far.y });
    g.runTicks(1);
    expect(g.world.get(griffin, Movement)?.flying).toBe(true);
    expect(g.world.get(griffin, Movement)?.path).toHaveLength(2);
  });
});

describe("buildings under attack", () => {
  it("destroys buildings and frees their tiles; the capital holds at 1 HP until Phase 5", () => {
    const g = newGame();
    const hall = g.players[0]!.capital;
    const hp = g.world.get(hall, Health)!;
    hp.current = 5;
    const raiders = [spawn(g, 1, "man-at-arms", 4, 0), spawn(g, 1, "man-at-arms", 4, 1)];
    g.execute({ type: "order", player: 1, units: raiders, order: "attack", target: hall });
    seconds(g, 10);
    expect(hp.current).toBe(1);
    expect(g.drainEvents().filter((e) => e.type === "capital-under-siege")).toHaveLength(1);

    // An ordinary building is destroyed and its footprint freed.
    const c = g.capitalCentre(0);
    let house = -1;
    for (let r = 4; r < 20 && house < 0; r++)
      for (let dy = -r; dy <= r && house < 0; dy++)
        for (let dx = -r; dx <= r && house < 0; dx++) {
          const x = Math.floor(c.x) + dx;
          const y = Math.floor(c.y) + dy;
          if (g.checkPlacement(0, "house", x, y).ok) house = (g.execute({ type: "place", player: 0, building: "house", x, y }) as { entity: number }).entity;
        }
    const f = { ...g.world.get(house, Footprint)! };
    // Stop the builders: construction work keeps raising a site's health.
    g.execute({ type: "stop", player: 0, units: g.world.query(Ownership).filter((e) => g.world.get(e, Ownership)!.player === 0) });
    g.world.get(house, Health)!.current = 2;
    g.execute({ type: "order", player: 1, units: raiders, order: "attack", target: house });
    seconds(g, 20);
    expect(g.world.isAlive(house)).toBe(false);
    expect(g.occupancy[g.map.idx(f.x, f.y)]).toBe(0);
    expect(g.drainEvents().some((e) => e.type === "building-destroyed")).toBe(true);
  });
});

describe("recruitment", () => {
  function barracks(g: GameSession) {
    const c = g.capitalCentre(0);
    for (let r = 4; r < 20; r++)
      for (let dy = -r; dy <= r; dy++)
        for (let dx = -r; dx <= r; dx++) {
          const x = Math.floor(c.x) + dx;
          const y = Math.floor(c.y) + dy;
          if (!g.checkPlacement(0, "barracks", x, y).ok) continue;
          // Place and complete instantly (construction itself is covered by the construction tests).
          const b = (g.execute({ type: "place", player: 0, building: "barracks", x, y }) as { entity: number }).entity;
          g.execute({ type: "stop", player: 0, units: g.world.query(Ownership).filter((e) => g.world.get(e, Ownership)!.player === 0) });
          g.world.get(b, BuildingState)!.tier = 1;
          g.world.remove(b, Construction);
          return b;
        }
    throw new Error("no barracks spot");
  }

  it("trains soldiers at the barracks, enforces building tiers and sends them to the rally point", () => {
    const g = newGame();
    const b = barracks(g);
    expect(g.execute({ type: "train", player: 0, building: b, unit: "shieldbearer" })).toEqual({ ok: false, reason: "requires Barracks tier 2" });
    const rally = open(g, Math.floor(g.capitalCentre(0).x) - 6, Math.floor(g.capitalCentre(0).y));
    expect(g.execute({ type: "set-rally", player: 0, building: b, x: rally.x, y: rally.y }).ok).toBe(true);
    expect(g.execute({ type: "train", player: 0, building: b, unit: "pikeman" }).ok).toBe(true);
    seconds(g, 21);
    const pike = g.drainEvents().find((e) => e.type === "unit-trained");
    expect(pike).toBeDefined();
    const unit = (pike as { unit: number }).unit;
    expect(g.world.get(unit, Order)!.type).toBe("move");
    seconds(g, 30);
    const p = g.world.get(unit, Position)!;
    expect(Math.max(Math.abs(Math.floor(p.x / 1000) - rally.x), Math.abs(Math.floor(p.y / 1000) - rally.y))).toBeLessThanOrEqual(1);
  });
});

describe("raids", () => {
  it("sends a raiding party at the scheduled time without burdening the rival's housing", () => {
    const g = newGame({ raids: true });
    g.runTicks(RAID_FIRST_SECONDS * g.ticksPerSecond + 1);
    const raid = g.drainEvents().find((e) => e.type === "raid");
    expect(raid).toMatchObject({ wave: 1 });
    const raiders = g.world.query(Raider);
    expect(raiders.length).toBe((raid as { size: number }).size);
    expect(raiders.every((e) => g.world.get(e, Order)!.type === "attack-move")).toBe(true);
    // Housing counts only the rival's own people, not the raiders.
    const civ = g.players[1]!.civ;
    const own = g.world
      .query(Ownership, Health)
      .filter((e) => g.world.get(e, Ownership)!.player === 1 && !g.world.has(e, Footprint) && !g.world.has(e, Raider))
      .reduce((n, e) => n + civ.units.find((u) => u.id === g.describe(e)!.defId)!.populationCost, 0);
    expect(g.population(1).used).toBe(own);
  });

  it("does not raid when disabled", () => {
    const g = newGame();
    g.runTicks(RAID_FIRST_SECONDS * g.ticksPerSecond + 1);
    expect(g.world.query(Raider)).toHaveLength(0);
  });
});

describe("determinism", () => {
  it("replays a battle to the identical state", () => {
    const battle = () => {
      const g = newGame({ seed: "replay-battle" });
      const mine = [spawn(g, 0, "man-at-arms", 6, 0), spawn(g, 0, "longbowman", 5, 1), spawn(g, 0, "knight", 6, 2), spawn(g, 0, "healer", 5, 0)];
      const theirs = [spawn(g, 1, "pikeman", 12, 0), spawn(g, 1, "militia", 12, 1), spawn(g, 1, "battle-mage", 13, 2)];
      const c = g.capitalCentre(0);
      g.execute({ type: "order", player: 0, units: mine, order: "attack-move", x: Math.floor(c.x) + 13, y: Math.floor(c.y), formation: "wedge" });
      g.execute({ type: "order", player: 1, units: theirs, order: "hold" });
      seconds(g, 40);
      return g.checksum();
    };
    expect(battle()).toBe(battle());
  });
});
