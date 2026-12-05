import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_ROOM_SETTINGS } from "@aetheryon/networking";
import { NetworkGame } from "@aetheryon/networking/client";
import { FileRoomStore } from "../src/persistence";
import { GameServer } from "../src/server";

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  while (cleanup.length) await cleanup.pop()!();
});

async function serve(store?: FileRoomStore) {
  const server = new GameServer({ port: 0, origins: ["http://localhost"], store, saveEveryMs: 60_000 });
  const port = await server.listen();
  cleanup.push(() => server.close());
  return { server, url: `http://localhost:${port}` };
}

function client(url: string) {
  const game = new NetworkGame(url);
  // A headless client applies everything it receives.
  const timer = setInterval(() => game.lockstep.drain(), 5);
  cleanup.push(() => (clearInterval(timer), game.leave()));
  return game;
}

async function until(check: () => boolean, ms = 20_000) {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 10));
  }
}

const settings = { ...DEFAULT_ROOM_SETTINGS, size: 64 as const, seed: "net" };

async function twoPlayerGame(url: string) {
  const a = client(url);
  const b = client(url);
  await until(() => a.connection === "connected" && b.connection === "connected");
  const created = await a.createRoom("Aldric", "valdoria", settings);
  if (!created.ok) throw new Error(created.reason);
  expect(created.code).toMatch(/^[A-Z2-9]{5}$/);
  const joined = await b.joinRoom(created.code.toLowerCase(), "Berrin", "valdoria");
  expect(joined).toMatchObject({ ok: true, seat: 1 });
  await until(() => a.lobby?.seats.length === 2);
  expect(await a.start()).toMatchObject({ ok: false }); // Berrin is not ready
  b.updateSeat({ ready: true });
  await until(() => a.lobby?.seats[1]?.ready === true);
  expect(await a.start()).toEqual({ ok: true });
  await until(() => !!a.lockstep.session && !!b.lockstep.session);
  return { a, b, code: created.code };
}

describe("game server over Socket.IO", () => {
  it("two players play the same game in lockstep", async () => {
    const { server, url } = await serve();
    const { a, b, code } = await twoPlayerGame(url);
    a.send({ type: "set-tax", player: 1, level: "high" }); // claims to be player 1; the server knows better
    b.send({ type: "set-economy", player: 1, autoAssign: true });
    b.send({ type: "demolish", player: 1, building: a.lockstep.session!.players[0]!.capital });
    await until(() => a.lockstep.session!.tick >= 110 && b.lockstep.session!.tick >= 110);
    const room = server.rooms.get(code)!;
    expect(room.seats.map((s) => s.desyncs)).toEqual([0, 0]);
    for (const g of [a, b]) {
      expect(g.lockstep.session!.players[0]!.taxLevel).toBe("high");
      expect(g.lockstep.session!.players[1]!.taxLevel).toBe("normal");
      expect(g.lockstep.session!.players[1]!.economy.autoAssign).toBe(true);
      expect(g.lockstep.session!.world.isAlive(g.lockstep.session!.players[0]!.capital)).toBe(true);
    }
  });

  it("a dropped connection reclaims its seat and catches up", async () => {
    const { server, url } = await serve();
    const { a, b, code } = await twoPlayerGame(url);
    await until(() => b.lockstep.session!.tick > 20);
    const before = b.lockstep.session!;
    // Cut the transport; socket.io reconnects on its own.
    (b as unknown as { socket: { io: { engine: { close(): void } } } }).socket.io.engine.close();
    await until(() => b.connection === "reconnecting");
    b.send({ type: "set-tax", player: 1, level: "low" }); // issued while offline
    await until(() => b.connection === "connected" && b.lockstep.session !== before && b.lockstep.status === "playing");
    await until(() => b.lockstep.session!.players[1]!.taxLevel === "low" && a.lockstep.session!.players[1]!.taxLevel === "low");
    const room = server.rooms.get(code)!;
    await until(() => b.lockstep.session!.tick >= 220);
    expect(room.seats[1]!.desyncs).toBe(0);
    expect(room.seats.every((s) => s.peer)).toBe(true);
  });

  it("games survive a server restart", async () => {
    const dir = await mkdtemp(join(tmpdir(), "aetheryon-rooms-"));
    cleanup.push(() => rm(dir, { recursive: true, force: true }));
    const first = await serve(new FileRoomStore(dir));
    const { a, code } = await twoPlayerGame(first.url);
    a.send({ type: "set-tax", player: 0, level: "low" });
    await until(() => a.lockstep.session!.tick >= 60 && a.lockstep.session!.players[0]!.taxLevel === "low");
    const token = a.joined!.token;
    await first.server.close();
    const saved = first.server.rooms.get(code)!;

    const second = await serve(new FileRoomStore(dir));
    const restored = second.server.rooms.get(code)!;
    expect(restored.session!.tick).toBe(saved.session!.tick);
    expect(restored.session!.checksum()).toBe(saved.session!.checksum());
    expect(restored.running).toBe(false); // paused until someone returns

    const back = client(second.url);
    await until(() => back.connection === "connected");
    expect(await back.rejoin(code, token)).toMatchObject({ ok: true, seat: 0 });
    await until(() => back.lockstep.status === "playing" && back.lockstep.session!.tick > restored.session!.tick - 5);
    expect(back.lockstep.session!.players[0]!.taxLevel).toBe("low");
  });
});
