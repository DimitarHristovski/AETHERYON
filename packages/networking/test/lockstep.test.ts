import { describe, expect, it } from "vitest";
import { GameSession, type Command } from "@aetheryon/simulation";
import { buildSetup, DEFAULT_ROOM_SETTINGS, LockstepClient, parseCommand, type Snapshot, type TickBatch } from "../src/index";

describe("command validation", () => {
  it("accepts well-formed commands and forces the sender's seat", () => {
    const r = parseCommand({ type: "move", player: 3, units: [5, 6], x: 10, y: 12 }, 1);
    expect(r).toEqual({ ok: true, command: { type: "move", player: 1, units: [5, 6], x: 10, y: 12 } });
  });

  it("rejects malformed, oversized and unknown input", () => {
    expect(parseCommand(null, 0).ok).toBe(false);
    expect(parseCommand("move", 0).ok).toBe(false);
    expect(parseCommand({ type: "teleport", x: 1, y: 1 }, 0).ok).toBe(false);
    // Peoples join only through the campaign, never in a match.
    expect(parseCommand({ type: "adopt-culture", civ: "grom-kar" }, 0)).toMatchObject({ ok: false, reason: expect.stringContaining("campaign") });
    expect(parseCommand({ type: "move", units: "all", x: 1, y: 1 }, 0).ok).toBe(false);
    expect(parseCommand({ type: "move", units: [1], x: 1.5, y: 1 }, 0).ok).toBe(false);
    expect(parseCommand({ type: "move", units: [1], x: -4, y: 1 }, 0).ok).toBe(false);
    expect(parseCommand({ type: "move", units: Array.from({ length: 500 }, (_, i) => i + 1), x: 1, y: 1 }, 0).ok).toBe(false);
    // Unknown extra fields are refused rather than passed into the simulation.
    expect(parseCommand({ type: "stop", units: [1], cheat: true }, 0).ok).toBe(false);
    expect(parseCommand({ type: "market", action: "steal", resource: "gold" }, 0).ok).toBe(false);
    expect(parseCommand({ type: "tribute", target: 1, amount: { gold: -100 } }, 0).ok).toBe(false);
  });
});

/** A minimal authoritative host: applies commands at tick boundaries and emits batches. */
function host(seats = 2) {
  const setup = buildSetup({ ...DEFAULT_ROOM_SETTINGS, size: 64, aiRivals: 0 }, Array.from({ length: seats }, () => ({ kingdom: "valdoria" })));
  const session = new GameSession(setup);
  return {
    session,
    setup,
    tick(commands: Command[] = []): TickBatch {
      const t = session.tick;
      const ok = commands.filter((c) => session.execute(c).ok);
      session.step();
      session.clock.tick++;
      return { t, c: ok };
    },
    snapshot(seat: number): Snapshot {
      return { setup, log: session.commandLog.slice(), tick: session.tick, seat, ticksPerSecond: 20 };
    },
  };
}

describe("lockstep client", () => {
  it("stays identical to the authoritative game and reports matching checksums", () => {
    const h = host();
    const reported: [number, string][] = [];
    const client = new LockstepClient({ onChecksum: (t, c) => reported.push([t, c]) });
    client.receiveSnapshot(h.snapshot(1));
    const expected: [number, string][] = [];
    for (let i = 0; i < 400; i++) {
      const cmds: Command[] = i === 30 ? [{ type: "set-economy", player: 1, autoAssign: true }] : i === 50 ? [{ type: "set-tax", player: 0, level: "high" }] : [];
      client.receiveTick(h.tick(cmds));
      if (h.session.tick % 100 === 0) expected.push([h.session.tick, h.session.checksum()]);
    }
    client.drain();
    expect(client.session!.tick).toBe(h.session.tick);
    expect(client.session!.checksum()).toBe(h.session.checksum());
    expect(reported).toEqual(expected);
    expect(client.session!.players[0]!.taxLevel).toBe("high");
  });

  it("joins a game in progress from a snapshot and buffers ticks while rebuilding", () => {
    const h = host();
    for (let i = 0; i < 300; i++) h.tick(i === 20 ? [{ type: "set-tax", player: 1, level: "low" }] : []);
    const client = new LockstepClient();
    client.receiveSnapshot(h.snapshot(1));
    // Ticks keep arriving during the rebuild.
    for (let i = 0; i < 10; i++) client.receiveTick(h.tick());
    expect(client.status).toBe("syncing");
    client.drain();
    expect(client.status).toBe("playing");
    expect(client.seat).toBe(1);
    expect(client.session!.checksum()).toBe(h.session.checksum());
  });

  it("paces itself by wall time and catches up when behind", () => {
    const h = host();
    const client = new LockstepClient();
    client.receiveSnapshot(h.snapshot(0));
    client.pump(0);
    for (let i = 0; i < 2; i++) client.receiveTick(h.tick());
    client.pump(50);
    expect(client.session!.tick).toBe(1); // one 50 ms tick due
    for (let i = 0; i < 20; i++) client.receiveTick(h.tick());
    client.pump(16);
    expect(client.lag).toBeLessThanOrEqual(1); // fast-forwarded through the backlog
  });

  it("asks for a snapshot when a batch goes missing", () => {
    const h = host();
    const gaps: number[] = [];
    const client = new LockstepClient({ onGap: (expected) => gaps.push(expected) });
    client.receiveSnapshot(h.snapshot(0));
    client.receiveTick(h.tick());
    h.tick(); // lost
    client.receiveTick(h.tick());
    expect(gaps).toEqual([1]);
    client.receiveTick({ t: 0, c: [] }); // duplicates are ignored silently
    expect(gaps).toEqual([1]);
  });
});

describe("game setup from lobby settings", () => {
  it("every client builds the same mixed-race rivals from the seed", () => {
    const settings = { ...DEFAULT_ROOM_SETTINGS, aiRivals: 2, rivals: "mixed" as const };
    const a = buildSetup(settings, [{ kingdom: "khazrund" }]);
    const b = buildSetup(settings, [{ kingdom: "khazrund" }]);
    expect(a).toEqual(b);
    expect(a.players.map((p) => p.controller)).toEqual(["human", "ai", "ai"]);
    expect(a.players.slice(1).every((p) => p.kingdom !== "khazrund")).toBe(true);
    const same = buildSetup({ ...settings, rivals: "same" }, [{ kingdom: "khazrund" }]);
    const dwarves = ["barakdur", "ironhall", "blackforge", "frostbeard", "emberdeep", "goldhammer", "runekar", "undermantle", "gemhold", "stonecrown", "thunderpeak"];
    expect(same.players.slice(1).every((p) => dwarves.includes(p.kingdom))).toBe(true);
  });
});
