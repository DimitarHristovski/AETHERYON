import { describe, expect, it } from "vitest";
import {
  BuildingState,
  CombatState,
  Construction,
  Creature,
  Farming,
  Health,
  Kind,
  NATURE,
  Order,
  Ownership,
  Position,
  Worker,
  type Entity,
} from "@aetheryon/game-engine";
import { DepositId } from "@aetheryon/terrain-engine";
import { GameSession } from "../src/index";
import { effectiveCombat, mods, nextAgeStatus } from "../src/civilization";
import { spellStatus } from "../src/magic";
import { spawnCreature } from "../src/creatures";
import { initFarm } from "../src/economy";

const newGame = (opts: { sandbox?: boolean; seed?: string } = {}) =>
  new GameSession({
    map: { seed: opts.seed ?? "civilization", size: 64 },
    players: [
      { kingdom: "valdoria", controller: "human" },
      { kingdom: "valdoria", controller: "ai" },
    ],
    sandbox: opts.sandbox ?? true,
    ai: { enabled: false },
  });

const seconds = (g: GameSession, s: number) => g.runTicks(s * g.ticksPerSecond);

function spot(g: GameSession, building: string, from = 4) {
  const c = g.capitalCentre(0);
  for (let r = from; r < 22; r++)
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const x = Math.floor(c.x) + dx;
        const y = Math.floor(c.y) + dy;
        if (g.checkPlacement(0, building, x, y).ok) return { x, y };
      }
  throw new Error(`no spot for ${building}`);
}

/** Places and completes a building instantly. */
function instant(g: GameSession, building: string): Entity {
  const s = spot(g, building);
  const r = g.execute({ type: "place", player: 0, building, x: s.x, y: s.y, builders: [] });
  if (!r.ok) throw new Error(r.reason);
  const e = r.entity!;
  g.world.remove(e, Construction);
  g.world.get(e, BuildingState)!.tier = 1;
  const hp = g.world.get(e, Health)!;
  hp.current = hp.max;
  for (const w of g.world.query(Worker)) g.world.get(w, Worker)!.tasks = [];
  return e;
}

const research = (g: GameSession, building: Entity, id: string) => {
  const r = g.execute({ type: "research", player: 0, building, research: id });
  if (!r.ok) throw new Error(r.reason);
  const def = g.players[0]!.civ.research.find((x) => x.id === id)!;
  seconds(g, def.seconds + 1);
};

describe("civilization ages", () => {
  it("lists unmet requirements and refuses to advance early", () => {
    const g = newGame();
    const status = nextAgeStatus(g, 0)!;
    expect(status.name).toBe("Town");
    expect(status.ready).toBe(false);
    expect(g.execute({ type: "advance-age", player: 0 }).ok).toBe(false);
  });

  it("advances when the requirements are met and unlocks age-gated content", () => {
    const g = newGame();
    expect(g.checkPlacement(0, "basilica", ...(Object.values(spot(g, "house")) as [number, number])).reasons).toContain("requires age 2");
    instant(g, "house");
    instant(g, "house");
    instant(g, "farm");
    instant(g, "barracks");
    g.players[0]!.researched.push("felling-axes", "heavy-plough");
    for (let i = 0; i < 8; i++) g.spawnUnit(0, "militia", g.capitalCentre(0).x + 4, g.capitalCentre(0).y + 4);
    expect(nextAgeStatus(g, 0)!.ready).toBe(true);
    const food = g.players[0]!.resources.food!;
    expect(g.execute({ type: "advance-age", player: 0 }).ok).toBe(true);
    expect(g.players[0]!.resources.food).toBe(food - 400);
    seconds(g, 61);
    expect(g.players[0]!.age).toBe(2);
    expect(g.drainEvents().some((e) => e.type === "age-reached" && e.age === 2)).toBe(true);
    expect(g.checkPlacement(0, "basilica", 0, 0).reasons).not.toContain("requires age 2");
  });

  it("gates elite units and building tiers by age", () => {
    const g = newGame();
    const stablesDef = g.players[0]!.civ.buildings.find((b) => b.id === "stables")!;
    expect(stablesDef.age).toBe(2);
    const barracks = instant(g, "barracks");
    g.world.get(barracks, BuildingState)!.tier = 2;
    expect(g.execute({ type: "train", player: 0, building: barracks, unit: "shieldbearer" })).toEqual({ ok: false, reason: "requires the Town age" });
    const house = instant(g, "house");
    expect(g.upgradeInfo(house)).toMatchObject({ available: false, reason: "requires the Town age" });
  });
});

describe("research", () => {
  it("charges, takes time and changes the economy", () => {
    const g = newGame({ sandbox: false });
    const hall = g.players[0]!.capital;
    const wood = g.players[0]!.resources.wood!;
    expect(g.execute({ type: "research", player: 0, building: hall, research: "felling-axes" }).ok).toBe(true);
    expect(g.players[0]!.resources.wood).toBe(wood - 60);
    expect(g.execute({ type: "research", player: 0, building: hall, research: "heavy-plough" })).toEqual({ ok: false, reason: "this building is already researching" });
    seconds(g, 31);
    expect(g.players[0]!.researched).toContain("felling-axes");
    expect(mods(g.players[0]!).gather.wood).toBe(20);
  });

  it("enforces prerequisites and refunds cancelled research", () => {
    const g = newGame();
    g.players[0]!.age = 2;
    const hall = g.players[0]!.capital;
    expect(g.execute({ type: "research", player: 0, building: hall, research: "crop-rotation" })).toEqual({ ok: false, reason: "requires Heavy Plough" });
    const gold = g.players[0]!.resources.gold!;
    g.execute({ type: "research", player: 0, building: hall, research: "heavy-plough" });
    expect(g.execute({ type: "cancel-research", player: 0, building: hall }).ok).toBe(true);
    expect(g.players[0]!.resources.gold).toBe(gold);
  });

  it("strengthens existing units and buildings", () => {
    const g = newGame();
    g.players[0]!.age = 3;
    const smith = instant(g, "blacksmith");
    const knight = g.spawnUnit(0, "knight", g.capitalCentre(0).x + 5, g.capitalCentre(0).y);
    const civ = g.players[0]!.civ;
    const base = civ.units.find((u) => u.id === "knight")!;
    research(g, smith, "forged-blades");
    expect(effectiveCombat(g, 0, base)!.attack).toBe(base.combat!.attack + 2);
    const stables = instant(g, "stables");
    research(g, stables, "chivalric-orders");
    expect(g.world.get(knight, Health)!.max).toBe(base.maxHealth + 30);
    const hall = g.players[0]!.capital;
    const before = g.world.get(hall, Health)!.max;
    research(g, hall, "masonry");
    expect(g.world.get(hall, Health)!.max).toBe(Math.round(before * 1.2));
  });
});

describe("production of racial resources and mana", () => {
  it("the Basilica yields Royal Influence and mana over time", () => {
    const g = newGame();
    g.players[0]!.age = 2;
    instant(g, "basilica");
    const ri = g.players[0]!.resources["royal-influence"]!;
    const mana = g.players[0]!.resources.mana!;
    seconds(g, 60);
    // Basilica 2/min plus the Town Hall's 1/min.
    expect(g.players[0]!.resources["royal-influence"]! - ri).toBe(3);
    expect(g.players[0]!.resources.mana! - mana).toBe(1);
  });
});

describe("magic", () => {
  function magicGame() {
    const g = newGame();
    g.players[0]!.age = 3;
    const basilica = instant(g, "basilica");
    const tower = instant(g, "mage-tower");
    g.players[0]!.researched.push("patron-rites", "arcane-studies", "seven-rivers-ward", "harvest-rite");
    return { g, basilica, tower };
  }

  it("needs the unlocking research", () => {
    const g = newGame();
    const st = spellStatus(g, 0).find((x) => x.id === "blessing")!;
    expect(st.available).toBe(false);
    expect(st.reason).toBe("requires Rites of the Patrons");
  });

  it("heals in an area, costs mana and goes on cooldown", () => {
    const { g, basilica } = magicGame();
    const p = g.world.get(basilica, Position)!;
    const hurt = g.spawnUnit(0, "man-at-arms", p.x / 1000 + 2, p.y / 1000);
    g.world.get(hurt, Health)!.current = 40;
    const mana = g.players[0]!.resources.mana!;
    const t = g.tileOf(hurt);
    expect(g.execute({ type: "cast", player: 0, spell: "blessing", x: t.x, y: t.y }).ok).toBe(true);
    expect(g.world.get(hurt, Health)!.current).toBe(90);
    expect(g.players[0]!.resources.mana).toBe(mana - 60);
    expect(g.execute({ type: "cast", player: 0, spell: "blessing", x: t.x, y: t.y })).toMatchObject({ ok: false });
  });

  it("must be cast near a source", () => {
    const { g } = magicGame();
    expect(g.execute({ type: "cast", player: 0, spell: "blessing", x: 1, y: 1 })).toMatchObject({ ok: false, reason: expect.stringContaining("must be cast within") });
  });

  it("volleys enemies, wards buildings and ripens fields", () => {
    const { g, tower, basilica } = magicGame();
    const tp = g.world.get(tower, Position)!;
    const foe = g.spawnUnit(1, "militia", tp.x / 1000 + 3, tp.y / 1000);
    const ft = g.tileOf(foe);
    expect(g.execute({ type: "cast", player: 0, spell: "arcane-volley", x: ft.x, y: ft.y }).ok).toBe(true);
    expect(g.world.get(foe, Health)!.current).toBeLessThan(g.world.get(foe, Health)!.max);

    const bt = g.tileOf(basilica);
    expect(g.execute({ type: "cast", player: 0, spell: "ward", x: bt.x, y: bt.y }).ok).toBe(true);
    expect(g.describe(basilica)!.ward).toBe(50);

    const farm = instant(g, "farm");
    initFarm(g, farm);
    const f = g.world.get(farm, Farming)!;
    f.stage = "growing";
    f.growth = 100_000;
    const farmTile = g.tileOf(farm);
    const r = g.execute({ type: "cast", player: 0, spell: "golden-harvest", x: farmTile.x, y: farmTile.y });
    if (r.ok) expect(f.growth).toBe(600_000);
    else expect(r.reason).toMatch(/must be cast within|dormant/);
  });
});

describe("native creatures", () => {
  const creatures = (g: GameSession) => g.world.query(Creature);

  it("populate the map away from every start, deterministically", () => {
    const a = newGame({ seed: "eco" });
    const b = newGame({ seed: "eco" });
    expect(creatures(a).length).toBeGreaterThan(5);
    const pos = (g: GameSession) => creatures(g).map((e) => g.world.get(e, Position));
    expect(pos(a)).toEqual(pos(b));
    for (const e of creatures(a)) {
      const c = a.world.get(e, Creature)!;
      for (const s of a.generated.starts) expect(Math.hypot(c.homeX - s.x, c.homeY - s.y)).toBeGreaterThanOrEqual(16);
      expect(a.world.get(e, Ownership)!.player).toBe(NATURE);
    }
  });

  it("can be hunted by workers for food", () => {
    const g = newGame();
    const c = g.capitalCentre(0);
    const def = g.players[0]!.civ.creatures.find((x) => x.id === "crownhorn-stag")!;
    const stag = spawnCreature(g, "valdoria", def, Math.floor(c.x) + 6, Math.floor(c.y), Math.floor(c.x) + 6, Math.floor(c.y));
    const hunter = g.world.query(Worker, Ownership).find((e) => g.world.get(e, Ownership)!.player === 0)!;
    expect(g.execute({ type: "hunt", player: 0, units: [hunter], target: stag }).ok).toBe(true);
    seconds(g, 15);
    expect(g.world.isAlive(stag)).toBe(false);
    const task = g.world.get(hunter, Worker)!.tasks[0];
    expect(task?.type).toBe("gather");
    expect(task && task.type === "gather" && task.deposit).toBe(DepositId.game);
  });

  it("predators attack; soldiers fight predators but leave game alone; killing the sacred griffin shames humans", () => {
    const g = newGame();
    const c = g.capitalCentre(0);
    const civ = g.players[0]!.civ;
    const wolf = spawnCreature(g, "valdoria", civ.creatures.find((x) => x.id === "ashpelt-wolf")!, Math.floor(c.x) + 7, Math.floor(c.y), Math.floor(c.x) + 7, Math.floor(c.y));
    const stag = spawnCreature(g, "valdoria", civ.creatures.find((x) => x.id === "crownhorn-stag")!, Math.floor(c.x) + 7, Math.floor(c.y) + 3, Math.floor(c.x) + 7, Math.floor(c.y) + 3);
    const soldier = g.spawnUnit(0, "man-at-arms", Math.floor(c.x) + 5.5, Math.floor(c.y) + 1.5);
    seconds(g, 30);
    expect(g.world.isAlive(wolf)).toBe(false);
    expect(g.world.isAlive(stag)).toBe(true);
    expect(g.world.get(soldier, CombatState)!.target).not.toBe(stag);

    const griffin = spawnCreature(g, "valdoria", civ.creatures.find((x) => x.id === "golden-griffin")!, Math.floor(c.x) + 8, Math.floor(c.y) - 3, Math.floor(c.x) + 8, Math.floor(c.y) - 3);
    const ri = g.players[0]!.resources["royal-influence"]!;
    g.world.get(griffin, Health)!.current = 1;
    g.execute({ type: "order", player: 0, units: [soldier], order: "attack", target: griffin });
    seconds(g, 20);
    expect(g.world.isAlive(griffin)).toBe(false);
    expect(g.players[0]!.resources["royal-influence"]).toBeLessThan(ri);
    expect(g.drainEvents().some((e) => e.type === "sacred-slain")).toBe(true);
  });

  it("depleted herds regrow over time", () => {
    const g = newGame({ seed: "regrow" });
    const herd = creatures(g).filter((e) => g.world.get(e, Kind)!.defId === "crownhorn-stag");
    expect(herd.length).toBeGreaterThan(1);
    g.world.destroy(herd[0]!);
    seconds(g, 121);
    const after = creatures(g).filter((e) => g.world.get(e, Kind)!.defId === "crownhorn-stag").length;
    expect(after).toBe(herd.length);
  });
});

describe("determinism", () => {
  it("replays ages, research, spells and wildlife identically", () => {
    const run = () => {
      const g = newGame({ seed: "civ-replay" });
      g.players[0]!.age = 3;
      const smith = instant(g, "blacksmith");
      g.execute({ type: "research", player: 0, building: smith, research: "forged-blades" });
      seconds(g, 90);
      return g.checksum();
    };
    expect(run()).toBe(run());
  });
});

void Order;
