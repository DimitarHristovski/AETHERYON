import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createSave, GameSession } from "@aetheryon/simulation";
import { assessFounding, CAMPAIGN_SEED, settlementPlan, suggestIdentity, WORLD_VERSION, type EmpireState, type World } from "@aetheryon/world-engine";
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

describe("the capital's settlement", () => {
  it("stores a genuine settlement save and returns it; refuses one with an invented start", async () => {
    const territory = pick("negotiated");
    const res = await call("POST", "/campaign", { seed: CAMPAIGN_SEED, worldVersion: WORLD_VERSION, territory, identity: suggestIdentity(world, territory) });
    const { campaign, token } = (await res.json()) as { campaign: { id: string; empire: EmpireState }; token: string };
    expect((await (await call("GET", `/campaign/${campaign.id}/settlement`, undefined, token)).json())).toEqual({ ok: true, save: null });

    const plan = settlementPlan(world, campaign.empire, territory);
    const g = new GameSession(plan.setup);
    // Multiracial: a minority people's house stands in the town.
    expect(g.players[0]!.cultures.length).toBeGreaterThan(1);
    g.execute({ type: "set-economy", player: 0, autoAssign: true });
    g.runTicks(200);
    const save = createSave(g, { name: "capital", player: 0, savedAt: 1 });
    const put = await call("PUT", `/campaign/${campaign.id}/settlement`, save, token);
    expect(await put.json()).toMatchObject({ ok: true, tick: 200, capital: { tick: 200, fallen: false, repelled: 0 } });
    const got = (await (await call("GET", `/campaign/${campaign.id}/settlement`, undefined, token)).json()) as { save: { tick: number; checksum: string } };
    expect(got.save).toMatchObject({ tick: 200, checksum: save.checksum });

    // A save whose setup grants itself a fortune is not this campaign's settlement.
    const rich = structuredClone(plan.setup);
    rich.players[0]!.start!.resources!.gold = 99_999;
    const forged = createSave(new GameSession(rich), { name: "capital", player: 0, savedAt: 1 });
    const bad = await call("PUT", `/campaign/${campaign.id}/settlement`, forged, token);
    expect(bad.status).toBe(422);
    expect((await call("PUT", `/campaign/${campaign.id}/settlement`, save, "wrong")).status).toBe(404);
  });
});
