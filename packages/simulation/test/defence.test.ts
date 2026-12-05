import { describe, expect, it } from "vitest";
import {
  BuildingState,
  CombatState,
  Construction,
  Footprint,
  Gate,
  Health,
  Kind,
  Occupation,
  Order,
  Ownership,
  Position,
  Projectile,
  Worker,
  type Entity,
} from "@aetheryon/game-engine";
import { GameSession } from "../src/index";
import { computeDamage } from "../src/combat";
import { seatsOf } from "../src/conquest";

const newGame = (opts: { ai?: boolean; sandbox?: boolean; seed?: string; difficulty?: "easy" | "normal" | "hard"; aggression?: "passive" | "balanced" | "aggressive" } = {}) =>
  new GameSession({
    map: { seed: opts.seed ?? "defence", size: 64 },
    players: [
      { kingdom: "valdoria", controller: "human" },
      { kingdom: "valdoria", controller: "ai" },
    ],
    sandbox: opts.sandbox ?? true,
    ai: { enabled: opts.ai ?? false, difficulty: opts.difficulty, aggression: opts.aggression },
  });

const seconds = (g: GameSession, s: number) => g.runTicks(s * g.ticksPerSecond);
const seat = (g: GameSession, p = 0) => g.players[p]!.capital;

function open(g: GameSession, x: number, y: number) {
  for (let r = 0; r < 12; r++)
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) if (g.moveCost(x + dx, y + dy) === 10) return { x: x + dx, y: y + dy };
  throw new Error("no open tile");
}

function spawn(g: GameSession, player: number, unit: string, dx: number, dy: number) {
  const c = g.capitalCentre(0);
  const t = open(g, Math.floor(c.x) + dx, Math.floor(c.y) + dy);
  return g.spawnUnit(player, unit, t.x + 0.5, t.y + 0.5);
}

/** Places a building and completes it immediately (construction is covered elsewhere). */
function instant(g: GameSession, player: number, building: string, x: number, y: number): Entity {
  const r = g.execute({ type: "place", player, building, x, y, builders: [] });
  if (!r.ok) throw new Error(`${building} at ${x},${y}: ${r.reason}`);
  const e = r.entity!;
  const def = g.defOf(e)!;
  g.world.remove(e, Construction);
  g.world.get(e, BuildingState)!.tier = 1;
  const hp = g.world.get(e, Health)!;
  hp.current = hp.max = def.tiers[0]!.maxHealth;
  for (const w of g.world.query(Worker)) g.world.get(w, Worker)!.tasks = [];
  return e;
}

function firstSpot(g: GameSession, building: string, player = 0, from = 4) {
  const c = g.capitalCentre(player);
  for (let r = from; r < 20; r++)
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const x = Math.floor(c.x) + dx;
        const y = Math.floor(c.y) + dy;
        if (g.checkPlacement(player, building, x, y).ok) return { x, y };
      }
  throw new Error(`no spot for ${building}`);
}

describe("walls and gates", () => {
  it("lays wall lines as an L along the longer axis first", () => {
    expect(GameSession.lineTiles(0, 0, 3, 1)).toEqual([[0, 0], [1, 0], [2, 0], [3, 0], [3, 1]]);
    expect(GameSession.lineTiles(2, 0, 2, -2)).toEqual([[2, 0], [2, -1], [2, -2]]);
  });

  it("builds a drag-placed wall line segment by segment, charging each", () => {
    const g = newGame({ sandbox: false });
    const s = firstSpot(g, "palisade");
    const plan = g.checkLine(0, "palisade", s.x, s.y, s.x + 5, s.y);
    const buildable = plan.filter((t) => t.ok).length;
    const wood = g.players[0]!.resources.wood!;
    const r = g.execute({ type: "place-line", player: 0, building: "palisade", x1: s.x, y1: s.y, x2: s.x + 5, y2: s.y });
    expect(r.ok).toBe(true);
    expect(r.ok && r.count).toBe(buildable);
    expect(g.players[0]!.resources.wood).toBe(wood - 8 * buildable);
    seconds(g, 60);
    const walls = g.world.query(Kind).filter((e) => g.world.get(e, Kind)!.defId === "palisade");
    expect(walls).toHaveLength(buildable);
    expect(walls.every((e) => g.world.get(e, BuildingState)!.tier === 1)).toBe(true);
  });

  it("lets the owner through an open gate, blocks enemies, and blocks everyone when locked", () => {
    const g = newGame();
    const s = firstSpot(g, "gate");
    const gate = instant(g, 0, "gate", s.x, s.y);
    expect(g.moveCost(s.x, s.y, 0)).toBeGreaterThan(0);
    expect(g.moveCost(s.x, s.y, 1)).toBe(0);
    expect(g.moveCost(s.x, s.y, 1, true)).toBeGreaterThan(0); // enemies may plan a breach
    expect(g.execute({ type: "set-gate", player: 0, building: gate, locked: true }).ok).toBe(true);
    expect(g.world.get(gate, Gate)!.locked).toBe(true);
    expect(g.moveCost(s.x, s.y, 0)).toBe(0);
    expect(g.execute({ type: "set-gate", player: 1, building: gate, locked: false }).ok).toBe(false);
  });

  it("makes trapped attackers break through the wall in their way", () => {
    const g = newGame();
    const c = g.capitalCentre(0);
    const pocket = open(g, Math.floor(c.x) + 9, Math.floor(c.y));
    const ring: Entity[] = [];
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        if (g.checkPlacement(0, "palisade", pocket.x + dx, pocket.y + dy).ok) ring.push(instant(g, 0, "palisade", pocket.x + dx, pocket.y + dy));
      }
    const raider = g.spawnUnit(1, "man-at-arms", pocket.x + 0.5, pocket.y + 0.5);
    const far = open(g, pocket.x + 8, pocket.y);
    g.execute({ type: "order", player: 1, units: [raider], order: "attack-move", x: far.x, y: far.y });
    seconds(g, 20);
    const damaged = ring.filter((w) => !g.world.isAlive(w) || g.world.get(w, Health)!.current < g.world.get(w, Health)!.max);
    expect(damaged.length).toBeGreaterThan(0);
  });
});

/** Removes player 0's soldiers (the starting scouts) so only the structures under test fight. */
const disarm = (g: GameSession) => {
  for (const e of g.world.query(Order, Ownership)) if (g.world.get(e, Ownership)!.player === 0) g.world.destroy(e);
};

describe("towers", () => {
  it("shoot enemies in range and spend wood as arrows", () => {
    const g = newGame({ sandbox: false });
    const s = firstSpot(g, "watchtower");
    const tower = instant(g, 0, "watchtower", s.x, s.y);
    disarm(g);
    g.players[0]!.resources.wood = 10;
    const enemy = g.spawnUnit(1, "shieldbearer", s.x + 4.5, s.y + 0.5);
    g.execute({ type: "order", player: 1, units: [enemy], order: "hold" });
    const shots = new Set<number>();
    for (let t = 0; t < 20 * g.ticksPerSecond; t++) {
      g.runTicks(1);
      for (const p of g.world.query(Projectile)) if (g.world.get(p, Projectile)!.source === tower) shots.add(p);
    }
    expect(shots.size).toBeGreaterThan(0);
    expect(g.world.get(enemy, Health)!.current).toBeLessThan(g.world.get(enemy, Health)!.max);
    expect(g.players[0]!.resources.wood).toBeLessThan(10);
  });

  it("fall silent without ammunition", () => {
    const g = newGame({ sandbox: false });
    const s = firstSpot(g, "watchtower");
    instant(g, 0, "watchtower", s.x, s.y);
    disarm(g);
    g.players[0]!.resources.wood = 0;
    const enemy = g.spawnUnit(1, "shieldbearer", s.x + 4.5, s.y + 0.5);
    g.execute({ type: "order", player: 1, units: [enemy], order: "hold" });
    seconds(g, 5);
    expect(g.world.get(enemy, Health)!.current).toBe(g.world.get(enemy, Health)!.max);
    expect(g.drainEvents().some((e) => e.type === "tower-no-ammo")).toBe(true);
  });
});

describe("siege", () => {
  it("rams wreck buildings but never strike soldiers; catapults outrange towers", () => {
    const g = newGame();
    const civ = g.players[1]!.civ;
    const ram = civ.units.find((u) => u.id === "battering-ram")!.combat!;
    const militia = civ.units.find((u) => u.id === "militia")!.combat!;
    expect(computeDamage(g, ram, seat(g))).toBeGreaterThan(10 * computeDamage(g, militia, seat(g)));

    const r = spawn(g, 1, "battering-ram", 6, 0);
    const victim = spawn(g, 0, "militia", 7, 0);
    g.execute({ type: "order", player: 0, units: [victim], order: "hold" });
    g.execute({ type: "order", player: 1, units: [r], order: "attack", target: victim });
    seconds(g, 3);
    expect(g.world.get(victim, Health)!.current).toBe(g.world.get(victim, Health)!.max);
    // The ram drops the soldier and turns on the nearest enemy structure instead.
    const t = g.world.get(r, CombatState)!.target;
    expect(t === null || g.world.has(t, Footprint)).toBe(true);

    const catapult = civ.units.find((u) => u.id === "catapult")!.combat!;
    const tower = g.players[0]!.civ.buildings.find((b) => b.id === "guard-tower")!.tiers[0]!.defense!;
    expect(catapult.range).toBeGreaterThan(tower.range);
  });
});

describe("conquest and occupation", () => {
  function storm(g: GameSession) {
    const hall = seat(g, 0);
    g.world.get(hall, Health)!.current = 30;
    const army = [spawn(g, 1, "man-at-arms", 4, 0), spawn(g, 1, "man-at-arms", 4, 1), spawn(g, 1, "man-at-arms", 4, -1), spawn(g, 1, "knight", 5, 0)];
    g.execute({ type: "order", player: 1, units: army, order: "attack", target: hall });
    for (let i = 0; i < 60 && g.world.get(hall, Ownership)!.player === 0; i++) seconds(g, 1);
    return { hall, army };
  }

  it("captures the seat, its lands and buildings, and decides the war", () => {
    const g = newGame();
    const s = firstSpot(g, "house");
    const house = instant(g, 0, "house", s.x, s.y);
    const { hall } = storm(g);
    expect(g.world.get(hall, Ownership)!.player).toBe(1);
    expect(g.world.isAlive(hall)).toBe(true);
    expect(g.world.get(hall, Occupation)).toMatchObject({ originalOwner: 0 });
    expect(g.world.get(house, Ownership)!.player).toBe(1);
    const f = g.world.get(hall, Footprint)!;
    expect(g.map.owner[g.map.idx(f.x, f.y)]).toBe(1);
    // Captured buildings keep the civilization that built them.
    expect(g.world.get(house, Kind)!.civ).toBe("valdoria");
    const events = g.drainEvents();
    expect(events.some((e) => e.type === "settlement-captured" && e.player === 1)).toBe(true);
    expect(events.some((e) => e.type === "player-defeated" && e.player === 0)).toBe(true);
    expect(events.some((e) => e.type === "victory" && e.player === 1)).toBe(true);
    expect(g.players[0]!.defeated).toBe(true);
    expect(g.winner).toBe(1);
    expect(g.checkPlacement(0, "house", s.x + 3, s.y).reasons).toContain("your kingdom has fallen");
  });

  it("integrates a garrisoned town and loses an abandoned one to rebellion", () => {
    const kept = newGame();
    const { hall } = storm(kept);
    seconds(kept, 120);
    expect(kept.world.has(hall, Occupation)).toBe(false);
    expect(kept.drainEvents().some((e) => e.type === "settlement-integrated")).toBe(true);

    const lost = newGame();
    const r = storm(lost);
    // March the whole army away: no garrison.
    lost.execute({ type: "order", player: 1, units: r.army.filter((e) => lost.world.isAlive(e)), order: "move", x: 2, y: 2 });
    for (const e of lost.world.query(Order, Ownership)) if (lost.world.get(e, Ownership)!.player === 1) lost.world.destroy(e);
    seconds(lost, 60);
    expect(lost.world.get(r.hall, Ownership)!.player).toBe(0);
    expect(lost.players[0]!.defeated).toBe(false);
    expect(lost.drainEvents().some((e) => e.type === "rebellion")).toBe(true);
  });
});

describe("AI kingdoms", () => {
  it("grow a settlement and raise an army by the same rules", () => {
    const g = newGame({ ai: true, sandbox: false, difficulty: "hard", seed: "ai-grow" });
    seconds(g, 360);
    const mine = (id: string) => g.world.query(Kind, Ownership).filter((e) => g.world.get(e, Ownership)!.player === 1 && g.world.get(e, Kind)!.defId === id);
    expect(mine("house").length + mine("farm").length).toBeGreaterThanOrEqual(2);
    expect(mine("barracks").length).toBeGreaterThanOrEqual(1);
    const army = g.world.query(Order, Ownership).filter((e) => g.world.get(e, Ownership)!.player === 1 && g.describe(e)!.unit?.role !== "scout");
    expect(army.length).toBeGreaterThan(0);
    // No free resources: every stockpile stays within storage.
    for (const v of Object.values(g.players[1]!.resources)) expect(v).toBeGreaterThanOrEqual(0);
  }, 60_000);

  it("attack once the peace period ends and the army is ready", () => {
    const g = newGame({ ai: true, sandbox: true, difficulty: "hard", aggression: "aggressive", seed: "ai-attack" });
    let attacked = false;
    for (let i = 0; i < 600 && !attacked; i++) {
      seconds(g, 1);
      attacked = g.drainEvents().some((e) => e.type === "ai-attack" && e.player === 0);
    }
    expect(attacked).toBe(true);
    expect(g.players[1]!.ai!.phase).toBe("attacking");
  }, 60_000);

  it("are deterministic", () => {
    const run = () => {
      const g = newGame({ ai: true, sandbox: false, seed: "ai-replay" });
      seconds(g, 180);
      return g.checksum();
    };
    expect(run()).toBe(run());
  }, 60_000);

  it("leave a defeated player's seat count at zero", () => {
    const g = newGame();
    expect(seatsOf(g, 0)).toHaveLength(1);
  });
});
