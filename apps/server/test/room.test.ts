import { describe, expect, it } from "vitest";
import { DEFAULT_ROOM_SETTINGS, type ServerToClient } from "@aetheryon/networking";
import { Room, type Peer } from "../src/room";

type Sent = { event: keyof ServerToClient; args: unknown[] };
function peer() {
  const sent: Sent[] = [];
  const p: Peer & { sent: Sent[]; last: (e: keyof ServerToClient) => unknown } = {
    sent,
    send: (event, ...args) => void sent.push({ event, args }),
    last: (e) => [...sent].reverse().find((s) => s.event === e)?.args[0],
  };
  return p;
}

function lobby(players = 2) {
  const room = new Room("ABCDE", { ...DEFAULT_ROOM_SETTINGS, size: 64 });
  const peers = Array.from({ length: players }, () => peer());
  const joins = peers.map((p, i) => room.join(p, `Player ${i + 1}`, "valdoria", 0));
  return { room, peers, joins };
}

function started(players = 2) {
  const l = lobby(players);
  for (let i = 1; i < players; i++) l.room.updateSeat(i, { ready: true });
  expect(l.room.start(0)).toEqual({ ok: true });
  return l;
}

describe("lobby", () => {
  it("seats players, enforces capacity, names and readiness", () => {
    const { room, joins } = lobby(2);
    expect(joins.every((j) => j.ok)).toBe(true);
    expect(room.join(peer(), "Third", "valdoria", 0)).toMatchObject({ ok: false, reason: "the room is full" });
    expect(room.start(1)).toMatchObject({ ok: false, reason: expect.stringContaining("host") });
    expect(room.start(0)).toMatchObject({ ok: false, reason: expect.stringContaining("Player 2") });
    room.updateSeat(1, { ready: true });
    expect(room.updateSettings(1, { ...DEFAULT_ROOM_SETTINGS })).toMatchObject({ ok: false });
    expect(room.updateSettings(0, { ...DEFAULT_ROOM_SETTINGS, size: 64, aiRivals: 1 })).toMatchObject({ ok: false, reason: expect.stringContaining("too many") });
    expect(room.updateSettings(0, { ...DEFAULT_ROOM_SETTINGS, size: 999 })).toMatchObject({ ok: false });
    expect(room.start(0)).toEqual({ ok: true });
    expect(room.join(peer(), "Late", "valdoria", 0)).toMatchObject({ ok: false, reason: expect.stringContaining("begun") });
  });

  it("renumbers seats when someone leaves the lobby", () => {
    const room = new Room("ABCDE", { ...DEFAULT_ROOM_SETTINGS });
    const [a, b, c] = [peer(), peer(), peer()];
    room.join(a, "A", "valdoria", 0);
    room.join(b, "B", "valdoria", 0);
    room.join(c, "C", "valdoria", 0);
    room.leave(0, 0);
    expect(room.seats.map((s) => s.name)).toEqual(["B", "C"]);
    expect(c.last("lobby")).toMatchObject({ you: 1, host: 0 });
  });

  it("every player receives the same snapshot when the game starts", () => {
    const { peers } = started();
    const [s0, s1] = peers.map((p) => p.last("snapshot") as { seat: number; tick: number; setup: unknown });
    expect(s0!.seat).toBe(0);
    expect(s1!.seat).toBe(1);
    expect(s0!.setup).toEqual(s1!.setup);
  });
});

describe("authoritative game", () => {
  it("applies valid commands at the next tick and broadcasts them to everyone", () => {
    const { room, peers } = started();
    room.receiveCommand(1, { seq: 1, command: { type: "set-tax", player: 0, level: "high" } }, 0);
    room.tick();
    const batch = peers[0]!.last("tick") as { t: number; c: { player: number }[] };
    expect(batch.t).toBe(0);
    // The sender's seat replaces whatever player it claimed.
    expect(batch.c).toEqual([{ type: "set-tax", player: 1, level: "high" }]);
    expect(room.session!.players[1]!.taxLevel).toBe("high");
    expect(room.session!.players[0]!.taxLevel).toBe("normal");
  });

  it("rejects rule-breaking and malformed commands with a reason, without broadcasting them", () => {
    const { room, peers } = started();
    const enemyCapital = room.session!.players[0]!.capital;
    room.receiveCommand(1, { seq: 1, command: { type: "demolish", building: enemyCapital } }, 0);
    room.receiveCommand(1, { seq: 2, command: { type: "fly", x: 1 } }, 0);
    room.tick();
    const rejected = peers[1]!.sent.filter((s) => s.event === "rejected").map((s) => s.args[0]);
    expect(rejected).toEqual([
      { seq: 2, reason: expect.stringContaining("malformed") },
      { seq: 1, reason: expect.any(String) },
    ]);
    expect((peers[0]!.last("tick") as { c: unknown[] }).c).toEqual([]);
    expect(room.session!.world.isAlive(enemyCapital)).toBe(true);
  });

  it("ignores repeated sequence numbers and limits the command rate", () => {
    const { room, peers } = started();
    const cmd = { type: "set-economy", autoAssign: true };
    room.receiveCommand(0, { seq: 5, command: cmd }, 0);
    room.receiveCommand(0, { seq: 5, command: cmd }, 0);
    room.receiveCommand(0, { seq: 4, command: cmd }, 0);
    room.tick();
    expect((peers[1]!.last("tick") as { c: unknown[] }).c).toHaveLength(1);
    for (let i = 0; i < 40; i++) room.receiveCommand(0, { seq: 10 + i, command: { type: "set-tax", level: "low" } }, 1000);
    const limited = peers[0]!.sent.filter((s) => s.event === "rejected" && (s.args[0] as { reason: string }).reason.includes("too many"));
    expect(limited.length).toBeGreaterThan(15);
  });

  it("resends a snapshot to a client whose checksum diverges", () => {
    const { room, peers } = started();
    for (let i = 0; i < 100; i++) room.tick();
    const good = room.session!.checksum();
    const before = peers[1]!.sent.filter((s) => s.event === "snapshot").length;
    room.receiveChecksum(0, 100, good);
    room.receiveChecksum(1, 100, "deadbeef");
    expect(peers[0]!.sent.filter((s) => s.event === "snapshot")).toHaveLength(1);
    expect(peers[1]!.sent.filter((s) => s.event === "snapshot").length).toBe(before + 1);
    expect(room.seats[1]!.desyncs).toBe(1);
  });

  it("keeps a disconnected player's seat for a reconnect, with a snapshot to catch up", () => {
    const { room, joins } = started();
    for (let i = 0; i < 20; i++) room.tick();
    room.disconnect(1, 0);
    expect(room.running).toBe(true); // the other player keeps playing
    const back = peer();
    const r = room.rejoin(back, joins[1]!.ok ? joins[1]!.token : "");
    expect(r).toMatchObject({ ok: true, seat: 1 });
    expect(back.last("snapshot")).toMatchObject({ seat: 1, tick: 20 });
    expect(room.rejoin(peer(), "forged-token")).toMatchObject({ ok: false });
    // With nobody connected the clock stops.
    room.disconnect(0, 0);
    room.disconnect(1, 0);
    expect(room.running).toBe(false);
  });

  it("a saved room record restores the identical game", () => {
    const { room } = started();
    room.receiveCommand(0, { seq: 1, command: { type: "set-tax", level: "low" } }, 0);
    for (let i = 0; i < 150; i++) room.tick();
    const record = JSON.parse(JSON.stringify(room.record()));
    const copy = new Room(record.code, record.settings);
    copy.restore(record, 0);
    expect(copy.session!.checksum()).toBe(room.session!.checksum());
    expect(copy.seats.map((s) => s.token)).toEqual(room.seats.map((s) => s.token));
    expect(() => new Room("ABCDE", record.settings).restore({ ...record, checksum: "0" }, 0)).toThrow(/reproduce/);
  });
});
