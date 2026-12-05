import { describe, expect, it } from "vitest";
import { CombatState, Health, Kind, Ownership, type Entity } from "@aetheryon/game-engine";
import { creatureRegistry, playableRaces } from "@aetheryon/game-config";
import { TerrainId } from "@aetheryon/terrain-engine";
import { GameSession, type GameSetup } from "../src/index";
import { unitSpeed, unitUpkeep } from "../src/civilization";
import { spellStatus } from "../src/magic";

const duel = (a: string, b: string, extra: Partial<GameSetup> = {}) =>
  new GameSession({
    map: { seed: `races-${a}-${b}`, size: 64 },
    players: [
      { kingdom: a, controller: "human" },
      { kingdom: b, controller: "ai" },
    ],
    sandbox: true,
    ai: { enabled: false },
    diplomacy: { startAtWar: false },
    ...extra,
  });

const seconds = (g: GameSession, s: number) => g.runTicks(s * g.ticksPerSecond);
const units = (g: GameSession, p: number) => g.world.query(Kind, Ownership).filter((e) => g.world.get(e, Ownership)!.player === p && g.world.get(e, Kind)!.category === "unit");

describe("every race plays", () => {
  it("each of the twelve races runs a full AI game: grows, builds and fields an army", () => {
    for (const race of playableRaces) {
      const kingdom = race.kingdoms[0]!.slug;
      const g = new GameSession({
        map: { seed: `ai-${kingdom}`, size: 64 },
        players: [
          { kingdom, controller: "ai" },
          { kingdom: "valdoria", controller: "ai" },
        ],
        ai: { enabled: true, difficulty: "hard", aggression: "passive" },
        diplomacy: { startAtWar: false },
      });
      const start = units(g, 0).length;
      seconds(g, 240);
      const buildings = g.world.query(Kind, Ownership).filter((e) => g.world.get(e, Ownership)!.player === 0 && g.world.get(e, Kind)!.category === "building");
      expect(units(g, 0).length, kingdom).toBeGreaterThan(start);
      expect(buildings.length, kingdom).toBeGreaterThan(4);
      expect(g.players[0]!.defeated).toBe(false);
    }
  }, 120_000);

  it("mixed-race games keep each kingdom's own culture", () => {
    const g = duel("khazrund", "zul-verak");
    const name = (p: number) => g.describe(g.players[p]!.capital)!.name;
    expect(name(0)).toBe("Hold Gate");
    expect(name(1)).toBe("Pyramid of the Tribe");
    expect(g.players[0]!.resources).toHaveProperty("runestones");
    expect(g.players[1]!.resources).toHaveProperty("ancestral-blessings");
  });
});

describe("racial mechanics", () => {
  it("the undead need no food; humans do", () => {
    const g = duel("ossuaria", "valdoria");
    const def = (p: number) => g.players[p]!.civ.units.find((u) => u.id === "militia")!;
    expect(unitUpkeep(g, 0, def(0))).toBe(0);
    expect(unitUpkeep(g, 1, def(1))).toBeGreaterThan(0);
    seconds(g, 120);
    expect(g.players[0]!.economy.foodOwed).toBe(0); // nothing is ever owed
    expect(g.players[1]!.economy.foodOwed + (5000 - g.players[1]!.resources.food!)).toBeGreaterThan(0);
  });

  it("trolls regenerate, unless magic struck them recently", () => {
    const g = duel("zul-verak", "valdoria");
    const c = g.capitalCentre(0);
    const a = g.spawnUnit(0, "militia", Math.floor(c.x) + 5.5, Math.floor(c.y) + 0.5);
    const b = g.spawnUnit(0, "militia", Math.floor(c.x) + 6.5, Math.floor(c.y) + 0.5);
    for (const e of [a, b]) g.world.get(e, Health)!.current = 20;
    g.world.get(b, CombatState)!.magicHit = g.tick;
    seconds(g, 10);
    expect(g.world.get(a, Health)!.current).toBeGreaterThan(20);
    expect(g.world.get(b, Health)!.current).toBe(20);
  });

  it("orc rage: wounded orcs hit harder than healthy ones", () => {
    const hits = (wounded: boolean) => {
      const g = duel("grom-kar", "valdoria", { diplomacy: { startAtWar: true } });
      const c = g.capitalCentre(0);
      const orc = g.spawnUnit(0, "man-at-arms", Math.floor(c.x) + 6.5, Math.floor(c.y) + 0.5);
      const dummy = g.spawnUnit(1, "shieldbearer", Math.floor(c.x) + 7.5, Math.floor(c.y) + 0.5);
      if (wounded) g.world.get(orc, Health)!.current = 30;
      g.world.get(dummy, Health)!.current = 10_000;
      g.world.get(dummy, Health)!.max = 10_000;
      g.execute({ type: "order", player: 0, units: [orc], order: "attack", target: dummy });
      seconds(g, 8);
      return 10_000 - g.world.get(dummy, Health)!.current;
    };
    expect(hits(true)).toBeGreaterThan(hits(false));
  });

  it("speed, spell cost and building strength follow the race", () => {
    const g = duel("leonaris", "khazrund");
    const militia = (p: number) => g.players[p]!.civ.units.find((u) => u.id === "militia")!;
    expect(unitSpeed(g, 0, militia(0))).toBeGreaterThan(militia(0).speed); // beastfolk instinct
    const elves = duel("aelthalas", "valdoria");
    const status = (s: GameSession, p: number) => s.players[p]!.civ.spells[0]!;
    const base = status(elves, 0).mana;
    expect(elves.players[0]!.civ.spells[0]!.mana).toBe(base);
    expect(spellStatus(elves, 0)[0]!.mana).toBeLessThan(spellStatus(elves, 1)[0]!.mana);
    // Dwarven rune empowerment: a sturdier Hold Gate than a lion-folk lodge.
    const hp = (p: number) => g.world.get(g.players[p]!.capital, Health)!.max;
    expect(hp(1)).toBeGreaterThan(hp(0));
  });

  it("each race's sacred creature lives where that race plays", () => {
    const g = duel("aelthalas", "ignathor", { map: { seed: "sacred", size: 128 } });
    const ids = new Set(g.world.query(Kind).filter((e: Entity) => g.world.get(e, Kind)!.category === "creature").map((e) => g.world.get(e, Kind)!.defId));
    expect(ids.has("silver-stag")).toBe(true);
    expect(ids.has("golden-griffin")).toBe(false);
  });

  it("every creature lives on terrain that exists", () => {
    for (const c of creatureRegistry.values()) for (const t of c.terrain) expect(TerrainId[t], `${c.id}: ${t}`).toBeDefined();
  });

  it("maps spawn the fauna of their climate", () => {
    const g = new GameSession({ map: { seed: "frost", size: 128, climate: "cold" }, players: [{ kingdom: "frostbeard", controller: "human" }], sandbox: true });
    const ids = new Set(g.world.query(Kind).filter((e) => g.world.get(e, Kind)!.category === "creature").map((e) => g.world.get(e, Kind)!.defId));
    expect(ids.has("frostmane-caribou") || ids.has("ice-wolf") || ids.has("musk-ox")).toBe(true);
    expect(ids.has("crownhorn-stag")).toBe(false);
  });
});
