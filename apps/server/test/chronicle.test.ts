import { mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { aevaryn, divineOrders, vaelUnar } from "@aetheryon/lore/restricted";
import { DEFAULT_ROOM_SETTINGS, type ServerToClient } from "@aetheryon/networking";
import { createSanctuary, createSave, GameSession, type GameSetup } from "@aetheryon/simulation";
import { ChronicleAudit, presenceChronicle, sanctuaryChronicle, verifyAndNarrate } from "../src/chronicle";
import { Room, type Peer } from "../src/room";
import { GameServer } from "../src/server";

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  while (cleanup.length) await cleanup.pop()!();
});

/** A single-player game whose map holds an authored sanctuary next to the capital. */
function scenario(index = 4) {
  const probe = new GameSession({ map: { seed: "chronicle", size: 64 }, players: [{ kingdom: "valdoria", controller: "human" }], sandbox: true });
  const c = probe.capitalCentre(0);
  let at = { x: 0, y: 0 };
  for (let dx = 6; dx < 14 && !at.x; dx++) if (probe.moveCost(Math.floor(c.x) + dx, Math.floor(c.y)) > 0) at = { x: Math.floor(c.x) + dx, y: Math.floor(c.y) };
  const setup: GameSetup = {
    map: { seed: "chronicle", size: 64 },
    players: [{ kingdom: "valdoria", controller: "human" }],
    sandbox: true,
    scenario: { sanctuaries: [{ x: at.x, y: at.y, index, guardian: null }] },
  };
  const g = new GameSession(setup);
  const site = g.world.query().find((e) => g.describe(e)?.category === "site")!;
  return { g, site, at };
}

function claimed(index = 4) {
  const s = scenario(index);
  const worker = s.g.players[0]!.capital && s.g.world.query().find((e) => s.g.describe(e)?.isWorker)!;
  expect(s.g.execute({ type: "move", player: 0, units: [worker], x: s.at.x, y: s.at.y }).ok).toBe(true);
  s.g.runTicks(400);
  expect(s.g.players[0]!.boons).toEqual([index]);
  return s;
}

// Vael'Unar's name and titles are public since the campaign (the player rules as him); everything
// else about him and his people stays sealed.
const restrictedWords = [aevaryn.race.name, aevaryn.homeland.name, aevaryn.language.name, vaelUnar.residence.name, ...divineOrders.map((o) => o.name)];

describe("chronicle narration", () => {
  it("a sanctuary reveals the Aevaryn, its order and the land beyond the maps", () => {
    const c = sanctuaryChronicle(2, 99);
    const text = [c.title, ...c.paragraphs].join(" ");
    expect(text).toContain(aevaryn.race.plural);
    expect(text).toContain(divineOrders[2]!.name);
    expect(text).toContain(aevaryn.homeland.name);
  });

  it("the presence is never named and its power never shown", () => {
    const c = presenceChronicle(7);
    const text = [c.title, ...c.paragraphs].join(" ");
    for (const word of [vaelUnar.name, ...vaelUnar.titles, vaelUnar.residence.name, aevaryn.race.name, "power"]) expect(text).not.toContain(word);
  });
});

describe("verified single-player discoveries", () => {
  it("narrates a discovery the save really contains", async () => {
    const { g, site } = claimed(4);
    const save = JSON.parse(JSON.stringify(createSave(g, { name: "t", player: 0, savedAt: 1 })));
    const r = await verifyAndNarrate({ save, kind: "sanctuary", site });
    expect(r).toMatchObject({ ok: true, player: 0, chronicle: { kind: "sanctuary", site, title: expect.stringContaining(divineOrders[4]!.name) } });
  });

  it("refuses discoveries that did not happen, presences that never came and altered saves", async () => {
    const { g, site } = claimed(4);
    const save = createSave(g, { name: "t", player: 0, savedAt: 1 });
    expect(await verifyAndNarrate({ save, kind: "sanctuary", site: site + 1 })).toMatchObject({ ok: false });
    expect(await verifyAndNarrate({ save, kind: "presence", site })).toMatchObject({ ok: false });
    expect(await verifyAndNarrate({ save: { ...save, tick: save.tick + 5 }, kind: "sanctuary", site })).toMatchObject({ ok: false, reason: expect.stringContaining("damaged") });
    const unclaimed = scenario(4);
    expect(await verifyAndNarrate({ save: createSave(unclaimed.g, { name: "t", player: 0, savedAt: 1 }), kind: "sanctuary", site: unclaimed.site })).toMatchObject({
      ok: false,
      reason: expect.stringContaining("not reached"),
    });
  });

  it("serves POST /chronicle to allowed origins only, rate-limited and audited", async () => {
    const dir = await mkdtemp(join(tmpdir(), "aetheryon-audit-"));
    cleanup.push(() => rm(dir, { recursive: true, force: true }));
    const auditFile = join(dir, "chronicle.log");
    const server = new GameServer({ port: 0, origins: ["http://localhost:3000"], auditFile });
    const port = await server.listen();
    cleanup.push(() => server.close());
    const { g, site } = claimed(9);
    const body = JSON.stringify({ save: createSave(g, { name: "t", player: 0, savedAt: 1 }), kind: "sanctuary", site });
    const post = (origin: string) => fetch(`http://localhost:${port}/chronicle`, { method: "POST", headers: { origin, "content-type": "application/json" }, body });

    expect((await post("http://evil.example")).status).toBe(403);
    const ok = await post("http://localhost:3000");
    expect(ok.status).toBe(200);
    expect(ok.headers.get("access-control-allow-origin")).toBe("http://localhost:3000");
    expect(await ok.json()).toMatchObject({ ok: true, chronicle: { kind: "sanctuary", site } });
    const log = (await readFile(auditFile, "utf8")).trim().split("\n").map((l) => JSON.parse(l));
    expect(log).toEqual([expect.objectContaining({ source: "save", kind: "sanctuary", site, player: 0 })]);

    let limited = false;
    for (let i = 0; i < 8 && !limited; i++) limited = (await post("http://localhost:3000")).status === 429;
    expect(limited).toBe(true);
  });
});

describe("multiplayer discoveries", () => {
  it("the server narrates a discovery to the player who made it, and audits it", async () => {
    const dir = await mkdtemp(join(tmpdir(), "aetheryon-audit-"));
    cleanup.push(() => rm(dir, { recursive: true, force: true }));
    const sent: { seat: number; event: string; args: unknown[] }[] = [];
    const peer = (seat: number): Peer => ({ send: (event, ...args) => void sent.push({ seat, event, args }) });
    const room = new Room("ABCDE", { ...DEFAULT_ROOM_SETTINGS, size: 64 });
    room.audit = new ChronicleAudit(join(dir, "a.log"));
    room.join(peer(0), "Aldric", "valdoria", 0);
    room.join(peer(1), "Berrin", "khazrund", 0);
    room.updateSeat(1, { ready: true });
    expect(room.start(0)).toEqual({ ok: true });
    const s = room.session!;
    const c = s.capitalCentre(1);
    const site = createSanctuary(s, Math.floor(c.x) + 6, Math.floor(c.y), 6, null);
    s.spawnUnit(1, "scout", Math.floor(c.x) + 6.5, Math.floor(c.y) + 0.5);
    for (let i = 0; i < 20; i++) room.tick();
    const chronicles = sent.filter((m) => m.event === "chronicle");
    expect(chronicles).toEqual([{ seat: 1, event: "chronicle", args: [expect.objectContaining({ kind: "sanctuary", site })] }]);
    await new Promise((r) => setTimeout(r, 50));
    expect((await stat(join(dir, "a.log"))).size).toBeGreaterThan(0);
    void ({} as ServerToClient);
  });
});

describe("secrecy", () => {
  /** Every source tree the web app can bundle. */
  const webReachable = [
    "../../../apps/web/src",
    "../../../packages/game-config/src",
    "../../../packages/game-config/content",
    "../../../packages/simulation/src",
    "../../../packages/networking/src",
    "../../../packages/rendering-engine/src",
    "../../../packages/game-engine/src",
    "../../../packages/map-engine/src",
    "../../../packages/terrain-engine/src",
    "../../../packages/camera-engine/src",
    "../../../packages/pathfinding-engine/src",
    "../../../packages/world-engine/src",
  ];

  async function files(dir: string): Promise<string[]> {
    const out: string[] = [];
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const p = join(dir, entry.name);
      if (entry.isDirectory()) out.push(...(await files(p)));
      else if (/\.(ts|tsx|json)$/.test(entry.name)) out.push(p);
    }
    return out;
  }

  it("no game code or content the browser loads names the divine lore", async () => {
    for (const dir of webReachable) {
      for (const f of await files(join(import.meta.dirname, dir))) {
        const text = await readFile(f, "utf8");
        for (const word of restrictedWords) expect(text.includes(word), `${f} mentions ${word}`).toBe(false);
      }
    }
  });
});
