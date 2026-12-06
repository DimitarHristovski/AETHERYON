import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { aevaryn, divineOrders, vaelUnar } from "@aetheryon/lore/restricted";
import { assessFounding, CAMPAIGN_SEED, suggestIdentity, WORLD_VERSION, type World } from "@aetheryon/world-engine";
import { reactionRevelation, sanctuaryRevelation } from "../src/divine";
import { GameServer } from "../src/server";

const ORIGIN = "http://localhost:3000";
let dir: string;
let server: GameServer;
let url: string;
let world: World;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "aetheryon-divine-"));
  server = new GameServer({ port: 0, origins: [ORIGIN], campaignDir: null, auditFile: join(dir, "audit.log") });
  url = `http://localhost:${await server.listen()}`;
  world = server.campaigns.planet();
});
afterAll(async () => {
  await server.close();
  await rm(dir, { recursive: true, force: true });
});

/** Facts about the sovereign that must never be told. */
const sealed = [vaelUnar.residence.name, "Silent Dominion", "Elar'Aevon"];

describe("what the campaign reveals", () => {
  it("tells a sanctuary's people, tongue and order", () => {
    const r = sanctuaryRevelation(3, 42, 5, "Somewhere");
    const text = r.paragraphs.join(" ");
    expect(text).toContain(aevaryn.race.plural);
    expect(text).toContain(aevaryn.language.name);
    expect(text).toContain(divineOrders[5]!.name);
    expect(r.title).toContain("Somewhere");
  });

  it("lets the watchers answer the empire's rise, never revealing who or what its sovereign is", () => {
    for (const title of [3, 4, 5, 6]) {
      const r = reactionRevelation(7, title, "Old Bramvale", "The Anomaly's Empire");
      const text = `${r.title} ${r.paragraphs.join(" ")}`;
      expect(r.paragraphs.length).toBeGreaterThan(0);
      for (const s of sealed) expect(text).not.toContain(s);
      expect(text).not.toContain(vaelUnar.name);
      expect(text).not.toMatch(/sovereign is|one of them|their own|\bkin\b/i);
    }
  });

  it("reveals a sanctuary the empire holds once, and audits it", async () => {
    const territory = world.territories.find((t) => t.classes.special === "Ancient sanctuary" && assessFounding(world, t.id).eligible)!.id;
    const call = (method: string, path: string, body?: unknown, token?: string) =>
      fetch(`${url}${path}`, { method, headers: { origin: ORIGIN, "content-type": "application/json", ...(token ? { "x-campaign-token": token } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const res = await call("POST", "/campaign", { seed: CAMPAIGN_SEED, worldVersion: WORLD_VERSION, territory, identity: suggestIdentity(world, territory) });
    const { campaign, token } = (await res.json()) as { campaign: { id: string }; token: string };
    const first = (await (await call("POST", `/campaign/${campaign.id}/act`, { type: "season" }, token)).json()) as {
      revelations: { kind: string; territory: number; paragraphs: string[] }[];
      campaign: { empire: { realm: { boons: number[] } }; revelations: unknown[] };
    };
    expect(first.revelations).toHaveLength(1);
    expect(first.revelations[0]).toMatchObject({ kind: "sanctuary", territory });
    expect(first.campaign.empire.realm.boons).toHaveLength(1);
    expect(first.campaign.revelations).toHaveLength(1);
    for (const s of sealed) expect(JSON.stringify(first)).not.toContain(s);
    const again = (await (await call("POST", `/campaign/${campaign.id}/act`, { type: "season" }, token)).json()) as { revelations: unknown[] };
    expect(again.revelations).toEqual([]);
    const audit = await readFile(join(dir, "audit.log"), "utf8");
    expect(audit).toContain(`"source":"campaign"`);
    expect(audit).toContain(`"site":${territory}`);
  });
});
