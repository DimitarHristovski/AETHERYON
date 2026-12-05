import { describe, expect, it } from "vitest";
import { CombatState, Health, Kind, Sanctuary, type Entity } from "@aetheryon/game-engine";
import { primordial } from "@aetheryon/game-config";
import { GameSession } from "../src/index";
import { mods } from "../src/civilization";
import { createSanctuary } from "../src/primordial";

const game = (seed: string, size = 128, atWar = false) =>
  new GameSession({
    map: { seed, size },
    players: [
      { kingdom: "valdoria", controller: "human" },
      { kingdom: "khazrund", controller: "ai" },
    ],
    sandbox: true,
    ai: { enabled: false },
    diplomacy: { startAtWar: atWar },
  });
const sites = (g: GameSession) => g.world.query(Sanctuary);
const seconds = (g: GameSession, s: number) => g.runTicks(s * g.ticksPerSecond);

/** A free tile near the capital of `player`. */
function near(g: GameSession, player: number, dx: number, dy = 0) {
  const c = g.capitalCentre(player);
  for (let r = 0; r < 8; r++)
    for (let y = -r; y <= r; y++)
      for (let x = -r; x <= r; x++) {
        const tx = Math.floor(c.x) + dx + x;
        const ty = Math.floor(c.y) + dy + y;
        if (g.moveCost(tx, ty) === 10) return { x: tx, y: ty };
      }
  throw new Error("no room");
}

describe("ancient sanctuaries", () => {
  it("are rare, deterministic, guarded and far from every capital", () => {
    let total = 0;
    for (let i = 0; i < 12; i++) {
      const g = game(`sanctum-${i}`);
      const list = sites(g);
      total += list.length;
      expect(list.length).toBeLessThanOrEqual(2);
      for (const s of list) {
        const sc = g.world.get(s, Sanctuary)!;
        expect(sc.guardian === null || g.world.get(sc.guardian, Kind)!.defId).toBeTruthy();
        const t = g.describe(s)!.tile;
        for (const st of g.generated.starts) expect(Math.hypot(st.x - t.x, st.y - t.y)).toBeGreaterThanOrEqual(22);
      }
    }
    // About four in five 128×128 maps hold one.
    expect(total).toBeGreaterThan(4);
    expect(total).toBeLessThan(16);
    const a = game("sanctum-3");
    const b = game("sanctum-3");
    expect(sites(a).map((s) => a.describe(s)!.tile)).toEqual(sites(b).map((s) => b.describe(s)!.tile));
  });

  it("a guarded sanctuary cannot be claimed; an unguarded one grants its boon once per kingdom", () => {
    const g = game("claim", 64);
    const at = near(g, 0, 8);
    const guarded = createSanctuary(g, at.x, at.y, 0, 0);
    const scout = g.spawnUnit(0, "scout", at.x + 0.5, at.y + 1.5);
    g.world.get(scout, Health)!.current = g.world.get(scout, Health)!.max = 100_000; // survives the guardian
    seconds(g, 2);
    expect(g.world.get(guarded, Sanctuary)!.discoveredBy).toEqual([]);

    const free = near(g, 0, -8);
    const site = createSanctuary(g, free.x, free.y, 9, null);
    const before = mods(g.players[0]!).spellCost;
    g.spawnUnit(0, "militia", free.x + 0.5, free.y + 1.5);
    g.spawnUnit(0, "militia", free.x + 1.5, free.y + 0.5);
    seconds(g, 2);
    expect(g.world.get(site, Sanctuary)!.discoveredBy).toEqual([0]);
    expect(g.players[0]!.boons).toEqual([9]);
    expect(mods(g.players[0]!).spellCost).toBe(before - 30); // Boon of the Weave
    const found = g.drainEvents().filter((e) => e.type === "sanctuary-found");
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ player: 0, index: 9, boon: primordial.boons[9]!.name });
  });

  it("the presence comes at most once in a game, only to a kingdom of the third age, and stills all fighting nearby", () => {
    const g = game("presence", 64, true);
    // Below the third age it never comes.
    for (let i = 0; i < 20; i++) {
      const at = near(g, 0, 6 + (i % 3), -4 + Math.floor(i / 3));
      createSanctuary(g, at.x, at.y, i % 12, null);
    }
    g.spawnUnit(0, "scout", near(g, 0, 7, -2).x + 0.5, near(g, 0, 7, -2).y + 0.5);
    seconds(g, 1);
    expect(g.presence).toBeNull();

    g.players[0]!.age = 3;
    let site: Entity | null = null;
    for (let i = 0; i < 60 && g.presence === null; i++) {
      const at = near(g, 0, -10 + (i % 5), -6 + Math.floor(i / 5));
      site = createSanctuary(g, at.x, at.y, i % 12, null);
      g.spawnUnit(0, "scout", at.x + 0.5, at.y + 0.5);
      seconds(g, 1);
    }
    expect(g.presence).not.toBeNull();
    expect(g.presence!.player).toBe(0);
    const once = g.presence;
    const stills = g.drainEvents().filter((e) => e.type === "stillness");
    expect(stills.map((e) => e.player).sort()).toEqual([0, 1]);
    expect(stills.find((e) => e.player === 0)).toMatchObject({ witness: true });

    // No blow can be struck in the stillness.
    const p = g.presence!;
    const x = Math.floor(p.x / 1000);
    const y = Math.floor(p.y / 1000);
    const a = g.spawnUnit(0, "man-at-arms", x + 0.5, y + 1.5);
    const b = g.spawnUnit(1, "militia", x + 1.5, y + 1.5);
    g.execute({ type: "order", player: 0, units: [a], order: "attack", target: b });
    seconds(g, 10);
    expect(g.world.get(b, Health)!.current).toBe(g.world.get(b, Health)!.max);
    expect(g.world.get(a, CombatState)!.target).toBeNull();

    // More discoveries never bring it again.
    for (let i = 0; i < 20; i++) {
      const at = near(g, 1, 6 + (i % 4), -3 + Math.floor(i / 4));
      createSanctuary(g, at.x, at.y, i % 12, null);
      g.spawnUnit(1, "scout", at.x + 0.5, at.y + 0.5);
    }
    g.players[1]!.age = 3;
    seconds(g, 2);
    expect(g.presence).toBe(once);
    void site;
  });

  it("a unit sent to a sanctuary claims it on arrival", () => {
    const g = game("replay-sanctum", 64);
    const at = near(g, 0, 8);
    const site = createSanctuary(g, at.x, at.y, 4, null);
    g.execute({ type: "move", player: 0, units: [g.spawnUnit(0, "scout", at.x - 2.5, at.y + 0.5)], x: at.x, y: at.y });
    seconds(g, 5);
    expect(g.world.get(site, Sanctuary)!.discoveredBy).toEqual([0]);
  });
});
