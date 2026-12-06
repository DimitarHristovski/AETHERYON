import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assessFounding, CAMPAIGN_SEED, suggestIdentity, WORLD_VERSION, type World } from "@aetheryon/world-engine";
import { GameServer } from "../src/server";

const ORIGIN = "http://localhost:3000";
let dir: string;
let server: GameServer;
let url: string;
let world: World;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "aetheryon-campaigns-"));
  server = new GameServer({ port: 0, origins: [ORIGIN], campaignDir: dir });
  url = `http://localhost:${await server.listen()}`;
  world = server.campaigns.planet();
});
afterAll(async () => {
  await server.close();
  await rm(dir, { recursive: true, force: true });
});

const call = (method: string, path: string, body?: unknown, token?: string) =>
  fetch(`${url}${path}`, {
    method,
    headers: { origin: ORIGIN, "content-type": "application/json", ...(token ? { "x-campaign-token": token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

function pick(path: string) {
  return world.territories.find((t) => assessFounding(world, t.id).path === path)!.id;
}

describe("founding campaigns on the server", () => {
  it("founds an empire in an eligible territory and returns it with a secret token", async () => {
    const territory = pick("rebellion");
    const res = await call("POST", "/campaign", { seed: CAMPAIGN_SEED, worldVersion: WORLD_VERSION, territory, identity: { ...suggestIdentity(world, territory), name: "Empire of the Unbound" } });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { ok: true; token: string; campaign: { id: string; empire: { territories: number[]; identity: { name: string }; path: string } } };
    expect(body.campaign.empire).toMatchObject({ territories: [territory], path: "rebellion", identity: { name: "Empire of the Unbound" } });
    expect(body.token.length).toBeGreaterThan(20);
    expect(JSON.stringify(body)).not.toContain("tokenHash");

    // Read back with the token; refused without it or with another.
    const get = await call("GET", `/campaign/${body.campaign.id}`, undefined, body.token);
    expect(get.status).toBe(200);
    expect(await get.json()).toMatchObject({ ok: true, campaign: { id: body.campaign.id } });
    expect((await call("GET", `/campaign/${body.campaign.id}`)).status).toBe(401);
    expect((await call("GET", `/campaign/${body.campaign.id}`, undefined, "wrong")).status).toBe(404);
  });

  it("refuses ineligible land, invalid identities and outdated worlds", async () => {
    const capital = world.kingdoms[0]!.capital.territory;
    const refused = await call("POST", "/campaign", { seed: CAMPAIGN_SEED, worldVersion: WORLD_VERSION, territory: capital, identity: suggestIdentity(world, capital) });
    expect(refused.status).toBe(422);
    expect(await refused.json()).toMatchObject({ ok: false, reasons: [expect.stringContaining("royal capital")] });

    const territory = pick("settlement");
    const bad = await call("POST", "/campaign", { seed: CAMPAIGN_SEED, worldVersion: WORLD_VERSION, territory, identity: { ...suggestIdentity(world, territory), government: "tyranny", name: "" } });
    expect(bad.status).toBe(422);
    expect(((await bad.json()) as { reasons: string[] }).reasons.length).toBeGreaterThanOrEqual(2);

    const old = await call("POST", "/campaign", { seed: "another-world", worldVersion: WORLD_VERSION, territory, identity: suggestIdentity(world, territory) });
    expect(old.status).toBe(422);
  });

  it("keeps campaigns across a server restart, until abandoned", async () => {
    const territory = pick("independent");
    const res = await call("POST", "/campaign", { seed: CAMPAIGN_SEED, worldVersion: WORLD_VERSION, territory, identity: suggestIdentity(world, territory) });
    const { campaign, token } = (await res.json()) as { campaign: { id: string }; token: string };

    const again = new GameServer({ port: 0, origins: [ORIGIN], campaignDir: dir });
    const port = await again.listen();
    const read = await fetch(`http://localhost:${port}/campaign/${campaign.id}`, { headers: { origin: ORIGIN, "x-campaign-token": token } });
    expect(await read.json()).toMatchObject({ ok: true, campaign: { id: campaign.id, empire: { founding: territory } } });
    await again.close();

    expect((await call("DELETE", `/campaign/${campaign.id}`, undefined, token)).status).toBe(200);
    expect((await call("GET", `/campaign/${campaign.id}`, undefined, token)).status).toBe(404);
  });

  it("only answers allowed origins", async () => {
    const res = await fetch(`${url}/campaign`, { method: "POST", headers: { origin: "http://evil.example" }, body: "{}" });
    expect(res.status).toBe(403);
  });
});
