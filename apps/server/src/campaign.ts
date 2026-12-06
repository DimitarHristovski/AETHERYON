/**
 * Campaigns of The Anomaly's Empire: one persistent world per player. The server generates the
 * planet from the campaign seed (the same deterministic world the browser shows), verifies every
 * founding against it with the shared rules, and stores each campaign. A campaign is reached with
 * its id and a secret token; only a hash of the token is kept.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { inspectSave, SaveLoader, settlementSummary, stableJson, type SaveGame, type SettlementSummary } from "@aetheryon/simulation";
import { hashString } from "@aetheryon/game-engine";
import { pendingReactions, resolveEncounters } from "@aetheryon/world-engine";
import { reactionRevelation, sanctuaryRevelation, type Revelation } from "./divine";
import type { ChronicleAudit } from "./chronicle";
import { advanceSeason, advanceWorld, appointGovernor, buildDepot, buildHarbour, campaignEvents, dismissGovernor, setAutoAppoint, setOrders, type Focus, CAMPAIGN_SEED, foundEmpire, generateWorld, initialWorldState, invade, raiseTroops, setHoldingPolicy, settlementPlan, groundPlan, WORLD_VERSION, type EmpireState, type HoldingPolicy, type World, type WorldState } from "@aetheryon/world-engine";

export type CampaignRecord = {
  format: "aetheryon-campaign";
  version: 1;
  worldVersion: number;
  seed: string;
  id: string;
  tokenHash: string;
  createdAt: string;
  updatedAt: string;
  empire: EmpireState;
  /** The empire as founded: the capital's settlement is always raised from this, so conquests never
   * invalidate its saves (newly integrated peoples join the capital by command instead). */
  origin?: EmpireState;
  /** Secret salt of the campaign's dice (never sent to the browser). */
  salt?: string;
  /** The kingdoms of the planet as they stand in this campaign (Phase 6). */
  politics?: WorldState;
  /** When the world last moved on (ISO time): it keeps living while the player is away. */
  worldAdvancedAt?: string;
  /** What the server has revealed in this campaign (sanctuaries, the watchers), newest first. */
  revelations?: Revelation[];
  /** The empire's other settlements as of their last verified saves, by territory. */
  grounds?: Record<string, SettlementSummary>;
  /** The capital as of its last verified save (absent until first saved). */
  capital?: SettlementSummary;
};

export type PublicCampaign = Omit<CampaignRecord, "tokenHash" | "format" | "salt">;

const hash = (token: string) => createHash("sha256").update(token).digest("hex");

/** While the player is away, the kingdoms live a season every hour, up to a day and a half's worth. */
export const WORLD_SEASON_MS = 60 * 60 * 1000;
const MAX_CATCH_UP = 36;
const ID = /^[0-9a-f-]{36}$/;

export class CampaignService {
  private world: World | null = null;

  constructor(
    private readonly dir: string | null,
    private readonly log: (msg: string) => void = () => {},
    /** The clock (tests move it on). */
    private readonly now: () => number = Date.now,
    /** Where revelations are recorded. */
    private readonly audit: ChronicleAudit | null = null,
  ) {}

  /**
   * Encounters in the empire's lands, and what the server reveals of them: sanctuaries it now
   * truly holds, and the watchers' answer to titles earned. Mutates the record.
   */
  private async reveal(record: CampaignRecord, roll: (key: string) => number): Promise<Revelation[]> {
    const world = this.planet();
    const empire = record.empire;
    const news: Revelation[] = [];
    for (const e of resolveEncounters(world, empire, roll)) {
      if (e.kind === "sanctuary" && e.boon !== undefined) news.push(sanctuaryRevelation(e.season, e.territory, e.boon, world.territories[e.territory]!.name));
    }
    for (const title of pendingReactions(empire)) {
      news.push(reactionRevelation(empire.realm!.season, title, empire.identity.capitalName, empire.identity.name));
      empire.realm!.reactions = [...(empire.realm!.reactions ?? []), title];
    }
    if (news.length) {
      record.revelations = [...news, ...(record.revelations ?? [])].slice(0, 50);
      for (const r of news) await this.audit?.record({ source: "campaign", kind: r.kind, site: r.territory ?? -1, campaign: record.id });
    }
    return news;
  }

  private dice(record: CampaignRecord) {
    const salt = (record.salt ??= randomBytes(16).toString("hex"));
    return (key: string) => (hashString(`${salt}/${key}`) % 1_000_003) / 1_000_003;
  }

  /** The world lived on while the player was away: one season per hour since it last moved. */
  private catchUp(record: CampaignRecord): boolean {
    const world = this.planet();
    let changed = false;
    if (!record.politics) {
      record.politics = initialWorldState(world);
      record.worldAdvancedAt = new Date(this.now()).toISOString();
      changed = true;
    }
    const since = this.now() - Date.parse(record.worldAdvancedAt ?? new Date(this.now()).toISOString());
    const seasons = Math.min(MAX_CATCH_UP, Math.floor(since / WORLD_SEASON_MS));
    if (seasons > 0) {
      const roll = this.dice(record);
      for (let i = 0; i < seasons; i++) record.politics = advanceWorld(world, record.politics, roll, record.empire.territories);
      record.worldAdvancedAt = new Date(this.now()).toISOString();
      changed = true;
    }
    return changed;
  }

  /** The campaign planet, generated on first use (a few seconds) and kept in memory. */
  planet(): World {
    if (!this.world) {
      const t0 = Date.now();
      this.world = generateWorld({ seed: CAMPAIGN_SEED });
      this.log(`campaign planet generated in ${Date.now() - t0} ms (${this.world.territories.length} territories)`);
    }
    return this.world;
  }

  /** Founds an empire after checking the territory and identity against the world's rules. */
  async found(input: { seed?: unknown; worldVersion?: unknown; territory?: unknown; identity?: unknown }): Promise<{ ok: true; campaign: PublicCampaign; token: string } | { ok: false; reasons: string[] }> {
    if (input.seed !== CAMPAIGN_SEED || input.worldVersion !== WORLD_VERSION) return { ok: false, reasons: ["your game is out of date with the server's world; reload the page"] };
    const territory = Number(input.territory);
    const result = foundEmpire(this.planet(), territory, input.identity);
    if (!result.ok) return result;
    const token = randomBytes(24).toString("base64url");
    const now = new Date().toISOString();
    const record: CampaignRecord = {
      format: "aetheryon-campaign",
      version: 1,
      worldVersion: WORLD_VERSION,
      seed: CAMPAIGN_SEED,
      id: randomUUID(),
      tokenHash: hash(token),
      createdAt: now,
      updatedAt: now,
      empire: result.empire,
      origin: result.empire,
      salt: randomBytes(16).toString("hex"),
      politics: initialWorldState(this.planet()),
      worldAdvancedAt: new Date(this.now()).toISOString(),
    };
    await this.save(record);
    this.log(`campaign ${record.id}: "${record.empire.identity.name}" founded in territory ${territory} (${record.empire.path})`);
    return { ok: true, campaign: publicView(record), token };
  }

  async get(id: string, token: string): Promise<{ ok: true; campaign: PublicCampaign } | { ok: false; status: number; reason: string }> {
    const record = await this.load(id);
    if (!record || record.tokenHash !== hash(token)) return { ok: false, status: 404, reason: "no such campaign" };
    if (record.worldVersion !== WORLD_VERSION) return { ok: false, status: 409, reason: "this campaign was made for an older world" };
    if (this.catchUp(record)) await this.save(record);
    return { ok: true, campaign: publicView(record) };
  }

  /**
   * Stores the capital's settlement after checking it: the save must start from exactly the
   * settlement this campaign's territory yields (no invented resources or buildings), and must
   * replay to the checksum it claims. Replays a slice at a time so other games keep running.
   */
  /** The save file of one of the empire's settlements (the capital keeps its original name). */
  private groundFile(record: CampaignRecord, territory: number) {
    return territory === record.empire.founding ? `${record.id}.settlement.json` : `${record.id}.settlement.${territory}.json`;
  }

  /** What a settlement of the empire must start from: the capital as founded, any other land from its own data. */
  private expectedGround(record: CampaignRecord, territory: number) {
    const world = this.planet();
    if (territory === record.empire.founding) {
      const origin = record.origin ?? record.empire;
      return settlementPlan(world, origin, origin.founding).setup;
    }
    return groundPlan(world, territory, "play");
  }

  async saveSettlement(id: string, token: string, data: unknown, at?: number): Promise<{ ok: true; tick: number; capital: SettlementSummary } | { ok: false; status: number; reason: string }> {
    const record = await this.load(id);
    if (!record || record.tokenHash !== hash(token)) return { ok: false, status: 404, reason: "no such campaign" };
    const territory = at ?? record.empire.founding;
    if (!record.empire.territories.includes(territory)) return { ok: false, status: 422, reason: "the empire does not hold that land" };
    const inspected = inspectSave(data);
    if (!inspected.ok) return { ok: false, status: 422, reason: inspected.reason };
    const expected = this.expectedGround(record, territory);
    // Grounds begun before the world's biomes reached the ground keep their climate-only map.
    const legacy = { ...expected, map: { ...expected.map } };
    delete legacy.map.biomes;
    const given = stableJson(inspected.save.setup);
    if (given !== stableJson(expected) && given !== stableJson(legacy)) return { ok: false, status: 422, reason: "that is not this campaign's settlement" };
    // Only peoples the empire has integrated may be adopted in the capital.
    const allowed = new Set(record.empire.realm?.cultures ?? []);
    for (const { command } of inspected.save.log) {
      if (command.type === "adopt-culture" && !allowed.has(command.civ)) return { ok: false, status: 422, reason: `the ${command.civ} have not joined the empire` };
    }
    const loader = new SaveLoader(inspected.save);
    let session;
    for (;;) {
      const r = loader.run(2000);
      if (r !== null) {
        if ("ok" in r) return { ok: false, status: 422, reason: r.reason };
        session = r;
        break;
      }
      await new Promise((resolve) => setImmediate(resolve));
    }
    await this.write(this.groundFile(record, territory), inspected.save);
    // What the replay shows is what the campaign records: battles fought, the settlement standing or fallen.
    const summary = settlementSummary(session);
    if (territory === record.empire.founding) record.capital = summary;
    else record.grounds = { ...(record.grounds ?? {}), [territory]: summary };
    record.updatedAt = new Date().toISOString();
    await this.save(record);
    return { ok: true, tick: inspected.save.tick, capital: summary };
  }

  /** Campaign actions on the planet, applied with the shared rules; the server rolls the dice. */
  async act(
    id: string,
    token: string,
    action: { type?: unknown; territory?: unknown; policy?: unknown; count?: unknown; candidate?: unknown; province?: unknown; focus?: unknown; on?: unknown },
  ): Promise<{ ok: true; campaign: PublicCampaign; text?: string; victory?: boolean; revelations: Revelation[] } | { ok: false; status: number; reason: string }> {
    const record = await this.load(id);
    if (!record || record.tokenHash !== hash(token)) return { ok: false, status: 404, reason: "no such campaign" };
    if (record.worldVersion !== WORLD_VERSION) return { ok: false, status: 409, reason: "this campaign was made for an older world" };
    const world = this.planet();
    const empire = record.empire;
    if (!empire.realm) return { ok: false, status: 409, reason: "this campaign predates conquest" };
    this.catchUp(record);
    const politics = record.politics!;
    const roll = this.dice(record);
    const policy = (action.policy === "garrison" ? "garrison" : "integrate") as HoldingPolicy;
    let result: { ok: true; empire: EmpireState; text?: string; victory?: boolean } | { ok: false; reasons: string[] };
    switch (action.type) {
      case "invade":
        result = invade(world, empire, Number(action.territory), policy, roll, politics);
        break;
      case "policy":
        result = setHoldingPolicy(empire, Number(action.territory), action.policy as HoldingPolicy);
        break;
      case "troops":
        result = raiseTroops(empire, Number(action.count));
        break;
      case "appoint":
        result = appointGovernor(world, empire, Number(action.territory), Number(action.candidate));
        break;
      case "dismiss":
        result = dismissGovernor(empire, Number(action.territory));
        break;
      case "orders":
        result = setOrders(world, empire, action.province !== undefined ? { province: Number(action.province) } : { territory: Number(action.territory) }, action.focus as Focus);
        break;
      case "auto-appoint":
        result = setAutoAppoint(empire, action.on === true);
        break;
      case "depot":
        result = buildDepot(world, empire, Number(action.territory));
        break;
      case "harbour":
        result = buildHarbour(world, empire, Number(action.territory));
        break;
      case "season": {
        // The season's events, then the empire's season, then the world's: the kingdoms trade,
        // march and make peace.
        const before = structuredClone(empire);
        const world_ = structuredClone(politics);
        campaignEvents(world, before, world_, roll);
        const next = advanceSeason(world, before, roll, world_);
        record.politics = advanceWorld(world, world_, roll, next.territories);
        record.worldAdvancedAt = new Date(this.now()).toISOString();
        result = { ok: true, empire: next };
        break;
      }
      default:
        return { ok: false, status: 400, reason: "unknown action" };
    }
    if (!result.ok) return { ok: false, status: 422, reason: result.reasons.join("; ") };
    record.empire = result.empire;
    const revelations = await this.reveal(record, roll);
    record.updatedAt = new Date().toISOString();
    await this.save(record);
    return { ok: true, campaign: publicView(record), text: result.text, victory: result.victory, revelations };
  }

  async loadSettlement(id: string, token: string, at?: number): Promise<{ ok: true; save: SaveGame | null } | { ok: false; status: number; reason: string }> {
    const record = await this.load(id);
    if (!record || record.tokenHash !== hash(token)) return { ok: false, status: 404, reason: "no such campaign" };
    const territory = at ?? record.empire.founding;
    if (!record.empire.territories.includes(territory)) return { ok: false, status: 422, reason: "the empire does not hold that land" };
    const save = await this.read<SaveGame>(this.groundFile(record, territory));
    return { ok: true, save: save ?? null };
  }

  /** Raises the capital anew from its territory (after it fell, or to start over). */
  async resetSettlement(id: string, token: string, at?: number): Promise<boolean> {
    const record = await this.load(id);
    if (!record || record.tokenHash !== hash(token)) return false;
    const territory = at ?? record.empire.founding;
    const file = this.groundFile(record, territory);
    if (this.dir) await rm(join(this.dir, file), { force: true });
    else this.files.delete(file);
    if (territory === record.empire.founding) delete record.capital;
    else if (record.grounds) delete record.grounds[territory];
    record.updatedAt = new Date().toISOString();
    await this.save(record);
    this.log(`campaign ${id}: capital raised anew`);
    return true;
  }

  async abandon(id: string, token: string): Promise<boolean> {
    const record = await this.load(id);
    if (!record || record.tokenHash !== hash(token)) return false;
    const files = record.empire.territories.map((t) => this.groundFile(record, t));
    if (this.dir) {
      await rm(join(this.dir, `${id}.json`), { force: true });
      for (const f of files) await rm(join(this.dir, f), { force: true });
    } else {
      this.memory.delete(id);
      for (const f of files) this.files.delete(f);
    }
    this.log(`campaign ${id} abandoned`);
    return true;
  }

  private memory = new Map<string, CampaignRecord>();
  private files = new Map<string, unknown>();

  private async write(name: string, value: unknown) {
    if (!this.dir) return void this.files.set(name, value);
    await mkdir(this.dir, { recursive: true });
    const path = join(this.dir, name);
    await writeFile(`${path}.tmp`, JSON.stringify(value));
    await rename(`${path}.tmp`, path);
  }

  private async read<T>(name: string): Promise<T | null> {
    if (!this.dir) return (this.files.get(name) as T | undefined) ?? null;
    try {
      return JSON.parse(await readFile(join(this.dir, name), "utf8")) as T;
    } catch {
      return null;
    }
  }

  private async save(r: CampaignRecord) {
    if (!this.dir) return void this.memory.set(r.id, r);
    await mkdir(this.dir, { recursive: true });
    const path = join(this.dir, `${r.id}.json`);
    await writeFile(`${path}.tmp`, JSON.stringify(r));
    await rename(`${path}.tmp`, path);
  }

  private async load(id: string): Promise<CampaignRecord | null> {
    if (!ID.test(id)) return null;
    if (!this.dir) return this.memory.get(id) ?? null;
    try {
      const r = JSON.parse(await readFile(join(this.dir, `${id}.json`), "utf8")) as CampaignRecord;
      return r.format === "aetheryon-campaign" ? r : null;
    } catch {
      return null;
    }
  }
}

function publicView({ tokenHash: _hash, format: _format, salt: _salt, ...rest }: CampaignRecord): PublicCampaign {
  return rest;
}
