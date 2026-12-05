import { describe, expect, it } from "vitest";
import { BuildingState, Construction, Health, Ownership, Worker, type Entity } from "@aetheryon/game-engine";
import { GameSession, incomeSummary, isEnemy, tradeIncome } from "../src/index";
import { enact } from "../src/diplomacy";
import { evaluate } from "../src/politics";

type Opts = { atWar?: boolean; players?: number; ai?: boolean; seed?: string };
const newGame = (o: Opts = {}) =>
  new GameSession({
    map: { seed: o.seed ?? "diplomacy", size: o.players && o.players > 2 ? 128 : 64 },
    players: Array.from({ length: o.players ?? 2 }, (_, i) => ({ kingdom: "valdoria", controller: i === 0 ? ("human" as const) : ("ai" as const) })),
    sandbox: true,
    ai: { enabled: o.ai ?? false },
    diplomacy: { startAtWar: o.atWar ?? false },
  });

const seconds = (g: GameSession, s: number) => g.runTicks(s * g.ticksPerSecond);

function spawnNear(g: GameSession, player: number, unit: string, dx: number, dy: number, near = 0) {
  const c = g.capitalCentre(near);
  for (let r = 0; r < 10; r++)
    for (let yy = -r; yy <= r; yy++)
      for (let xx = -r; xx <= r; xx++) {
        const x = Math.floor(c.x) + dx + xx;
        const y = Math.floor(c.y) + dy + yy;
        if (g.moveCost(x, y) === 10) return g.spawnUnit(player, unit, x + 0.5, y + 0.5);
      }
  throw new Error("no room");
}

function instant(g: GameSession, player: number, building: string): Entity {
  const c = g.capitalCentre(player);
  for (let r = 4; r < 20; r++)
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        const x = Math.floor(c.x) + dx;
        const y = Math.floor(c.y) + dy;
        if (!g.checkPlacement(player, building, x, y).ok) continue;
        const e = (g.execute({ type: "place", player, building, x, y, builders: [] }) as { entity: number }).entity;
        g.world.remove(e, Construction);
        g.world.get(e, BuildingState)!.tier = 1;
        for (const w of g.world.query(Worker)) g.world.get(w, Worker)!.tasks = [];
        return e;
      }
  throw new Error(`no spot for ${building}`);
}

describe("war and peace", () => {
  it("kingdoms at peace leave each other alone until war is declared", () => {
    const g = newGame();
    const mine = spawnNear(g, 0, "man-at-arms", 6, 0);
    const theirs = spawnNear(g, 1, "militia", 7, 0);
    seconds(g, 5);
    expect(g.world.get(theirs, Health)!.current).toBe(g.world.get(theirs, Health)!.max);
    expect(g.execute({ type: "order", player: 0, units: [mine], order: "attack", target: theirs })).toMatchObject({ ok: false });
    expect(g.execute({ type: "declare-war", player: 0, target: 1 }).ok).toBe(true);
    expect(isEnemy(g, 0, 1)).toBe(true);
    seconds(g, 10);
    expect(g.world.isAlive(theirs) && g.world.get(theirs, Health)!.current === g.world.get(theirs, Health)!.max).toBe(false);
  });

  it("breaking a truce costs reputation and opinion", () => {
    const g = newGame({ atWar: true });
    enact(g, { from: 0, to: 1, type: "peace" });
    expect(isEnemy(g, 0, 1)).toBe(false);
    const rep = g.players[0]!.reputation;
    g.execute({ type: "declare-war", player: 0, target: 1 });
    expect(g.players[0]!.reputation).toBe(rep - 30);
    expect(g.diplomacy.opinion[1]![0]).toBeLessThan(-40);
    expect(g.drainEvents().find((e) => e.type === "war-declared")).toMatchObject({ broken: ["truce"] });
  });
});

describe("AI judgement", () => {
  it("sues for peace when losing and refuses when winning", () => {
    const g = newGame({ atWar: true });
    for (let i = 0; i < 12; i++) spawnNear(g, 0, "knight", -6, i % 4);
    expect(evaluate(g, 1, { from: 0, to: 1, type: "peace" }).accept).toBe(true);
    const h = newGame({ atWar: true });
    for (let i = 0; i < 12; i++) spawnNear(h, 1, "knight", -6, i % 4, 1);
    const refusal = evaluate(h, 1, { from: 0, to: 1, type: "peace" });
    expect(refusal.accept).toBe(false);
    expect(refusal.reason).toMatch(/refuses|declines/);
  });

  it("answers proposals at once with the ruler's reason", () => {
    const g = newGame();
    const r = g.execute({ type: "propose", player: 0, target: 1, proposal: "trade" });
    expect(r).toEqual({ ok: false, reason: "both kingdoms need a marketplace" });
    const ok = g.execute({ type: "propose", player: 0, target: 1, proposal: "non-aggression" });
    expect(ok.ok).toBe(true);
    expect(ok.ok && typeof ok.message).toBe("string");
    expect(ok.ok && ok.message).toContain(g.players[1]!.ruler.name);
  });

  it("declares war over a refused tribute demand when aggressive", () => {
    const g = newGame({ ai: true });
    g.players[1]!.ruler.traits.aggression = 90;
    g.diplomacy.proposals.push({ id: 99, from: 1, to: 0, type: "demand-tribute", amount: { gold: 100 }, expires: g.tick + 1000 });
    expect(g.execute({ type: "respond", player: 0, proposal: 99, accept: false }).ok).toBe(true);
    expect(isEnemy(g, 0, 1)).toBe(true);
  });
});

describe("alliances and vassals", () => {
  it("loyal allies join a war against their friend's attacker", () => {
    const g = newGame({ players: 3, ai: true, seed: "alliance" });
    enact(g, { from: 0, to: 1, type: "alliance" });
    g.players[1]!.ruler.traits.loyalty = 90;
    g.players[1]!.ruler.traits.honor = 90;
    // The third kingdom attacks the human.
    expect(g.execute({ type: "declare-war", player: 2, target: 0 }).ok).toBe(true);
    expect(isEnemy(g, 2, 0)).toBe(true);
    seconds(g, 12);
    expect(isEnemy(g, 1, 2)).toBe(true);
    expect(isEnemy(g, 0, 1)).toBe(false);
  }, 60_000);

  it("vassals pay tribute, cannot make war alone, and decide the game", () => {
    const g = newGame({ atWar: true });
    enact(g, { from: 1, to: 0, type: "offer-vassalage" });
    expect(g.diplomacy.overlord[1]).toBe(0);
    expect(g.execute({ type: "declare-war", player: 1, target: 0 })).toEqual({ ok: false, reason: "a vassal cannot declare war on its own" });
    const gold = g.players[0]!.resources.gold!;
    seconds(g, 61);
    expect(g.players[0]!.resources.gold!).toBeGreaterThan(gold + 400);
    expect(g.winner).toBe(0);
  });
});

describe("trade, tribute, embargo, market and taxes", () => {
  it("trade agreements pay both partners by distance", () => {
    const g = newGame();
    g.players[0]!.age = 2;
    g.players[1]!.age = 2;
    instant(g, 0, "marketplace");
    instant(g, 1, "marketplace");
    enact(g, { from: 0, to: 1, type: "trade" });
    expect(incomeSummary(g, 0).trade).toBe(tradeIncome(g, 0, 1));
    const before = g.players[0]!.resources.gold!;
    const tax = incomeSummary(g, 0).tax;
    seconds(g, 60);
    // Trade income plus taxes (which may rise if a family settles during the minute).
    const gained = g.players[0]!.resources.gold! - before;
    expect(gained).toBeGreaterThanOrEqual(tradeIncome(g, 0, 1) + tax);
    expect(gained).toBeLessThanOrEqual(tradeIncome(g, 0, 1) + tax + 2);
  });

  it("tribute moves resources and warms opinion; embargoes block trade", () => {
    const g = newGame();
    const op = g.diplomacy.opinion[1]![0]!;
    expect(g.execute({ type: "tribute", player: 0, target: 1, amount: { gold: 200 } }).ok).toBe(true);
    expect(g.players[1]!.resources.gold).toBe(5200);
    expect(g.diplomacy.opinion[1]![0]!).toBeGreaterThan(op);
    g.execute({ type: "embargo", player: 0, target: 1, on: true });
    expect(g.execute({ type: "propose", player: 0, target: 1, proposal: "trade" })).toEqual({ ok: false, reason: "an embargo is in force" });
  });

  it("market prices rise with buying, fall with selling and drift back", () => {
    const g = newGame();
    expect(g.execute({ type: "market", player: 0, action: "buy", resource: "wood" })).toEqual({ ok: false, reason: "build a marketplace first" });
    g.players[0]!.age = 2;
    instant(g, 0, "marketplace");
    const gold = g.players[0]!.resources.gold!;
    g.execute({ type: "market", player: 0, action: "buy", resource: "wood" });
    expect(g.players[0]!.resources.gold).toBe(gold - 100);
    expect(g.market.wood).toBeGreaterThan(100);
    g.execute({ type: "market", player: 0, action: "sell", resource: "stone" });
    expect(g.market.stone).toBeLessThan(100);
    seconds(g, 120);
    expect(g.market.wood).toBe(100);
    expect(g.market.stone).toBe(100);
  });

  it("taxes raise gold; high taxes halt natural growth", () => {
    const g = newGame();
    expect(g.execute({ type: "set-tax", player: 0, level: "high" }).ok).toBe(true);
    const tax = incomeSummary(g, 0).tax;
    expect(tax).toBeGreaterThan(0);
    const mine = () => g.world.query(Worker, Ownership).filter((e) => g.world.get(e, Ownership)!.player === 0).length;
    const workers = mine();
    seconds(g, 65);
    expect(mine()).toBe(workers);
  });
});

describe("AI statecraft", () => {
  it("an ambitious, stronger AI eventually declares war; the game stays deterministic", () => {
    const run = () => {
      const g = newGame({ players: 3, ai: true, seed: "politics" });
      for (const p of g.players.slice(1)) {
        p.ruler.traits.aggression = 90;
        p.ruler.traits.expansionism = 90;
      }
      for (let i = 0; i < 10; i++) spawnNear(g, 1, "knight", 0, 3, 1);
      seconds(g, 320);
      return { war: g.players.some((a) => g.players.some((b) => a.index !== b.index && isEnemy(g, a.index, b.index))), sum: g.checksum() };
    };
    const a = run();
    expect(a.war).toBe(true);
    expect(run().sum).toBe(a.sum);
  }, 120_000);
});
