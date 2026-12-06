import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createSave, GameSession } from "@aetheryon/simulation";
import { assessFounding, CAMPAIGN_SEED, frontier, settlementPlan, suggestIdentity, WORLD_VERSION, type EmpireState, type World } from "@aetheryon/world-engine";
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

describe("conquest on the server", () => {
  it("applies campaign actions with the shared rules, rolling the dice itself", async () => {
    const territory = pick("independent");
    const res = await call("POST", "/campaign", { seed: CAMPAIGN_SEED, worldVersion: WORLD_VERSION, territory, identity: suggestIdentity(world, territory) });
    const { campaign, token } = (await res.json()) as { campaign: { id: string; empire: EmpireState; origin: EmpireState }; token: string };
    expect(JSON.stringify(campaign)).not.toContain("salt");
    expect(campaign.origin).toEqual(campaign.empire);

    const target = frontier(world, campaign.empire)[0]!;
    const invaded = await call("POST", `/campaign/${campaign.id}/act`, { type: "invade", territory: target, policy: "integrate" }, token);
    expect(invaded.status).toBe(200);
    const after = (await invaded.json()) as { ok: true; text: string; victory: boolean; campaign: { empire: EmpireState } };
    expect(after.text.length).toBeGreaterThan(10);
    expect(after.campaign.empire.realm!.marches).toBe(0);
    expect(after.campaign.empire.territories.includes(target)).toBe(after.victory);

    // The army has marched: a second invasion this season is refused with the rules' reason.
    const again = await call("POST", `/campaign/${campaign.id}/act`, { type: "invade", territory: frontier(world, after.campaign.empire)[0], policy: "integrate" }, token);
    expect(again.status).toBe(422);
    expect(((await again.json()) as { reason: string }).reason).toContain("marched");

    const season = (await (await call("POST", `/campaign/${campaign.id}/act`, { type: "season" }, token)).json()) as { campaign: { empire: EmpireState } };
    expect(season.campaign.empire.realm!.season).toBe(1);
    expect((await call("POST", `/campaign/${campaign.id}/act`, { type: "conjure" }, token)).status).toBe(400);
    expect((await call("POST", `/campaign/${campaign.id}/act`, { type: "season" }, "wrong")).status).toBe(404);

    // The capital is still raised from the empire as founded, so its saves stay valid after conquest.
    const plan = settlementPlan(world, campaign.origin, territory);
    const g = new GameSession(plan.setup);
    g.runTicks(50);
    expect(await (await call("PUT", `/campaign/${campaign.id}/settlement`, createSave(g, { name: "capital", player: 0, savedAt: 1 }), token)).json()).toMatchObject({ ok: true });

    // A people the empire has not integrated cannot be adopted in the capital.
    const stranger = world.kingdoms.find((k) => !season.campaign.empire.realm!.cultures.includes(k.slug))!.slug;
    expect(g.execute({ type: "adopt-culture", player: 0, civ: stranger }).ok).toBe(true);
    g.runTicks(10);
    const forged = await call("PUT", `/campaign/${campaign.id}/settlement`, createSave(g, { name: "capital", player: 0, savedAt: 2 }), token);
    expect(forged.status).toBe(422);
    expect(((await forged.json()) as { reason: string }).reason).toContain("not joined");
  });
});

describe("the living world on the server", () => {
  it("moves the kingdoms on with every season, and while the player is away", async () => {
    let clock = Date.parse("2026-12-06T12:00:00Z");
    const timed = new GameServer({ port: 0, origins: [ORIGIN], campaignDir: null, now: () => clock });
    const base = `http://localhost:${await timed.listen()}`;
    const req = (method: string, path: string, body?: unknown, token?: string) =>
      fetch(`${base}${path}`, { method, headers: { origin: ORIGIN, "content-type": "application/json", ...(token ? { "x-campaign-token": token } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    try {
      const territory = pick("independent");
      const res = await req("POST", "/campaign", { seed: CAMPAIGN_SEED, worldVersion: WORLD_VERSION, territory, identity: suggestIdentity(world, territory) });
      const { campaign, token } = (await res.json()) as { campaign: { id: string; politics: { season: number; owners: object } }; token: string };
      expect(campaign.politics).toMatchObject({ season: 0, owners: {} });

      // Ending a season moves the world too.
      const s1 = (await (await req("POST", `/campaign/${campaign.id}/act`, { type: "season" }, token)).json()) as { campaign: { politics: { season: number; trade: unknown[] } } };
      expect(s1.campaign.politics.season).toBe(1);
      expect(s1.campaign.politics.trade.length).toBeGreaterThan(0);

      // Three hours away: three seasons pass in the world, none in the empire.
      clock += 3 * 60 * 60 * 1000 + 1000;
      const back = (await (await req("GET", `/campaign/${campaign.id}`, undefined, token)).json()) as { campaign: { politics: { season: number }; empire: EmpireState } };
      expect(back.campaign.politics.season).toBe(4);
      expect(back.campaign.empire.realm!.season).toBe(1);
      // And no more on the next look in the same hour.
      expect(((await (await req("GET", `/campaign/${campaign.id}`, undefined, token)).json()) as { campaign: { politics: { season: number } } }).campaign.politics.season).toBe(4);
    } finally {
      await timed.close();
    }
  });
});

describe("administration on the server", () => {
  it("appoints governors, gives standing orders, builds depots and fills vacancies", async () => {
    const territory = pick("contested");
    const res = await call("POST", "/campaign", { seed: CAMPAIGN_SEED, worldVersion: WORLD_VERSION, territory, identity: suggestIdentity(world, territory) });
    const { campaign, token } = (await res.json()) as { campaign: { id: string }; token: string };
    const act = async (body: unknown) => {
      const r = await call("POST", `/campaign/${campaign.id}/act`, body, token);
      return { status: r.status, body: (await r.json()) as { ok: boolean; reason?: string; campaign: { empire: EmpireState } } };
    };
    const appointed = await act({ type: "appoint", territory, candidate: 1 });
    expect(appointed.status).toBe(200);
    expect(appointed.body.campaign.empire.realm!.governors![territory]!.name).toMatch(/ of /);
    expect((await act({ type: "appoint", territory, candidate: 7 })).status).toBe(422);

    const orders = await act({ type: "orders", province: world.territories[territory]!.province, focus: "harvest" });
    expect(orders.body.campaign.empire.realm!.orders![territory]).toBe("harvest");
    expect((await act({ type: "orders", territory, focus: "tyranny" })).status).toBe(422);

    const depot = await act({ type: "depot", territory });
    expect(depot.status).toBe(200);
    expect(depot.body.campaign.empire.realm!.depots).toEqual([territory]);

    expect((await act({ type: "dismiss", territory })).body.campaign.empire.realm!.governors![territory]).toBeUndefined();
    expect((await act({ type: "auto-appoint", on: true })).body.campaign.empire.realm!.autoAppoint).toBe(true);
    const season = await act({ type: "season" });
    expect(season.body.campaign.empire.realm!.admin).toBeDefined();
  });
});

describe("planetary conquest on the server", () => {
  it("builds harbours on the empire's coast and rolls the season's events", async () => {
    const territory = world.territories.find((t) => t.coastal && assessFounding(world, t.id).eligible)!.id;
    const res = await call("POST", "/campaign", { seed: CAMPAIGN_SEED, worldVersion: WORLD_VERSION, territory, identity: suggestIdentity(world, territory) });
    const { campaign, token } = (await res.json()) as { campaign: { id: string; empire: EmpireState }; token: string };
    const act = async (body: unknown) => {
      const r = await call("POST", `/campaign/${campaign.id}/act`, body, token);
      return { status: r.status, body: (await r.json()) as { ok: boolean; reason?: string; campaign: { empire: EmpireState } } };
    };
    const harbour = await act({ type: "harbour", territory });
    if (campaign.empire.treasury >= 300) {
      expect(harbour.status).toBe(200);
      expect(harbour.body.campaign.empire.realm!.harbours).toEqual([territory]);
    } else expect(harbour.body.reason).toContain("gold");
    // Several seasons pass with their events, and the empire keeps its title record.
    for (let i = 0; i < 4; i++) expect((await act({ type: "season" })).status).toBe(200);
    const after = (await act({ type: "season" })).body.campaign.empire;
    expect(after.realm!.season).toBe(5);
    expect(after.realm!.title ?? 0).toBeGreaterThanOrEqual(0);
  });
});

describe("the empire's other lands on the ground", () => {
  it("keeps a save for each territory the empire holds, checked against that land's own plan", async () => {
    const { assessInvasion, foundEmpire, frontier, groundPlan } = await import("@aetheryon/world-engine");
    // A founding whose frontier holds an undefended land (taken for certain).
    let territory = -1;
    let target = -1;
    for (const t of world.territories) {
      if (!assessFounding(world, t.id).eligible) continue;
      const r = foundEmpire(world, t.id, suggestIdentity(world, t.id));
      if (!r.ok) continue;
      const free = frontier(world, r.empire).find((f) => assessInvasion(world, r.empire, f).defenders === 0 && world.territories[f]!.tier < 4);
      if (free !== undefined && r.empire.realm!.army > 0) {
        territory = t.id;
        target = free;
        break;
      }
    }
    expect(target).toBeGreaterThanOrEqual(0);
    const res = await call("POST", "/campaign", { seed: CAMPAIGN_SEED, worldVersion: WORLD_VERSION, territory, identity: suggestIdentity(world, territory) });
    const { campaign, token } = (await res.json()) as { campaign: { id: string }; token: string };
    // Not the empire's yet: no settlement there.
    expect((await call("GET", `/campaign/${campaign.id}/settlement/${target}`, undefined, token)).status).toBe(422);
    const won = (await (await call("POST", `/campaign/${campaign.id}/act`, { type: "invade", territory: target, policy: "integrate" }, token)).json()) as { victory: boolean };
    expect(won.victory).toBe(true);
    expect(await (await call("GET", `/campaign/${campaign.id}/settlement/${target}`, undefined, token)).json()).toEqual({ ok: true, save: null });

    const g = new GameSession(groundPlan(world, target, "play"));
    g.runTicks(60);
    const put = await call("PUT", `/campaign/${campaign.id}/settlement/${target}`, createSave(g, { name: "outpost", player: 0, savedAt: 1 }), token);
    expect(await put.json()).toMatchObject({ ok: true, tick: 60 });
    const got = (await (await call("GET", `/campaign/${campaign.id}/settlement/${target}`, undefined, token)).json()) as { save: { tick: number } };
    expect(got.save.tick).toBe(60);
    // The capital's save is separate, and a save of one land is refused for another.
    expect(await (await call("GET", `/campaign/${campaign.id}/settlement`, undefined, token)).json()).toEqual({ ok: true, save: null });
    expect((await call("PUT", `/campaign/${campaign.id}/settlement`, createSave(g, { name: "x", player: 0, savedAt: 1 }), token)).status).toBe(422);
    const read = (await (await call("GET", `/campaign/${campaign.id}`, undefined, token)).json()) as { campaign: { grounds: Record<string, { tick: number }> } };
    expect(read.campaign.grounds[target]!.tick).toBe(60);
  });
});
