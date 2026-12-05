import { describe, expect, it } from "vitest";
import { Kind, Ownership, Worker } from "@aetheryon/game-engine";
import { createSave, digest, GameSession, inspectSave, loadSave, SaveLoader, type GameSetup, type SaveGame } from "../src/index";

const setup: GameSetup = {
  map: { seed: "replay", size: 96 },
  players: [
    { kingdom: "valdoria", controller: "human" },
    { kingdom: "valdoria", controller: "human" },
    { kingdom: "valdoria", controller: "ai" },
  ],
  ai: { enabled: true, aggression: "aggressive", difficulty: "hard" },
  diplomacy: { startAtWar: true },
};

/** Plays a scripted game: both humans issue orders while the AI runs its own kingdom. */
function play(seconds: number) {
  const g = new GameSession(setup);
  const workers = (p: number) =>
    g.world.query(Worker, Ownership).filter((e) => g.world.get(e, Ownership)!.player === p);
  for (let t = 0; t < seconds * g.ticksPerSecond; t++) {
    if (t % 200 === 10) {
      for (const p of [0, 1]) {
        const c = g.capitalCentre(p);
        g.execute({ type: "set-economy", player: p, autoAssign: true });
        g.execute({ type: "train", player: p, building: g.players[p]!.capital, unit: "peasant" });
        for (let r = 4; r < 12; r++) {
          const x = Math.floor(c.x) + r;
          const y = Math.floor(c.y) - 2;
          if (g.checkPlacement(p, "house", x, y).ok) {
            g.execute({ type: "place", player: p, building: "house", x, y, builders: workers(p).slice(0, 1) });
            break;
          }
        }
      }
      // A rejected command (wrong owner) is never logged.
      g.execute({ type: "stop", player: 1, units: workers(0).slice(0, 1) });
    }
    g.step();
    g.clock.tick++;
  }
  return g;
}

describe("deterministic replay", () => {
  it("only commands from outside the simulation are logged", () => {
    const g = play(60);
    expect(g.commandLog.length).toBeGreaterThan(0);
    expect(g.commandLog.every((c) => c.command.player === 0 || c.command.player === 1)).toBe(true);
    // The AI was busy all the same.
    expect(g.world.query(Kind, Ownership).filter((e) => g.world.get(e, Ownership)!.player === 2).length).toBeGreaterThan(8);
  });

  it("replaying the command log reproduces the game exactly", () => {
    const g = play(150);
    const copy = GameSession.replay(setup, g.commandLog, g.tick);
    expect(copy.tick).toBe(g.tick);
    expect(copy.checksum()).toBe(g.checksum());
    expect(copy.commandLog).toEqual(g.commandLog);
  });

  it("a replay can be spread over several calls and stopped at any tick", () => {
    const g = play(60);
    const reference = GameSession.replay(setup, g.commandLog, 600);
    const copy = new GameSession(setup);
    let calls = 0;
    while (!copy.replayTo(g.commandLog, 600, 77)) calls++;
    expect(calls).toBeGreaterThan(5);
    expect(copy.checksum()).toBe(reference.checksum());
    // Continuing to the end matches the original.
    copy.replayTo(g.commandLog, g.tick);
    expect(copy.checksum()).toBe(g.checksum());
  });

  it("advance() applies a tick's commands then steps, like a lockstep peer", () => {
    const a = new GameSession(setup);
    const b = new GameSession(setup);
    for (let t = 0; t < 400; t++) {
      const batch = t === 5 ? [{ type: "set-economy" as const, player: 0, autoAssign: true }] : [];
      a.advance(batch);
      for (const c of batch) b.execute(c);
      b.step();
      b.clock.tick++;
    }
    expect(a.checksum()).toBe(b.checksum());
  });
});

describe("save games", () => {
  const roundTrip = (s: SaveGame) => JSON.parse(JSON.stringify(s)) as unknown;

  it("a save restores the identical game", () => {
    const g = play(90);
    const save = createSave(g, { name: "Test", player: 0, savedAt: 1 });
    const loaded = loadSave(roundTrip(save));
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.session.tick).toBe(g.tick);
    expect(loaded.session.checksum()).toBe(g.checksum());
    // Play continues identically after loading.
    g.runTicks(200);
    loaded.session.runTicks(200);
    expect(loaded.session.checksum()).toBe(g.checksum());
  });

  it("detects damaged, altered and incompatible saves", () => {
    const g = play(30);
    const save = createSave(g, { name: "Test", player: 0, savedAt: 1 });
    expect(inspectSave(null)).toMatchObject({ ok: false });
    expect(inspectSave({ hello: 1 })).toMatchObject({ ok: false, reason: expect.stringContaining("not an Aetheryon") });
    expect(inspectSave({ ...save, version: 1 })).toMatchObject({ ok: false, reason: expect.stringContaining("incompatible") });
    // A flipped field without a matching digest is caught before replaying.
    expect(inspectSave({ ...save, tick: save.tick + 1 })).toMatchObject({ ok: false, reason: expect.stringContaining("damaged") });
    // A forged log with a recomputed digest is caught by the replay checksum.
    const { integrity: _, ...body } = save;
    const forged = createSave(g, { name: "Test", player: 0, savedAt: 1 });
    forged.log = forged.log.slice(1);
    const { integrity: __, ...forgedBody } = forged;
    forged.integrity = digest(forgedBody);
    expect(body.format).toBe("aetheryon-save");
    expect(loadSave(forged)).toMatchObject({ ok: false, reason: expect.stringContaining("does not reproduce") });
  });

  it("the loader reports progress while replaying", () => {
    const g = play(30);
    const loader = new SaveLoader(createSave(g, { name: "Test", player: 0, savedAt: 1 }));
    expect(loader.run(100)).toBeNull();
    expect(loader.progress).toBeGreaterThan(0);
    expect(loader.progress).toBeLessThan(1);
    let r = loader.run(100);
    while (r === null) r = loader.run(100);
    expect(r).toBeInstanceOf(GameSession);
  });
});
