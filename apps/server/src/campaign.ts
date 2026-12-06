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
import { CAMPAIGN_SEED, foundEmpire, generateWorld, settlementPlan, WORLD_VERSION, type EmpireState, type World } from "@aetheryon/world-engine";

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
  /** The capital as of its last verified save (absent until first saved). */
  capital?: SettlementSummary;
};

export type PublicCampaign = Omit<CampaignRecord, "tokenHash" | "format">;

const hash = (token: string) => createHash("sha256").update(token).digest("hex");
const ID = /^[0-9a-f-]{36}$/;

export class CampaignService {
  private world: World | null = null;

  constructor(
    private readonly dir: string | null,
    private readonly log: (msg: string) => void = () => {},
  ) {}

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
    };
    await this.save(record);
    this.log(`campaign ${record.id}: "${record.empire.identity.name}" founded in territory ${territory} (${record.empire.path})`);
    return { ok: true, campaign: publicView(record), token };
  }

  async get(id: string, token: string): Promise<{ ok: true; campaign: PublicCampaign } | { ok: false; status: number; reason: string }> {
    const record = await this.load(id);
    if (!record || record.tokenHash !== hash(token)) return { ok: false, status: 404, reason: "no such campaign" };
    if (record.worldVersion !== WORLD_VERSION) return { ok: false, status: 409, reason: "this campaign was made for an older world" };
    return { ok: true, campaign: publicView(record) };
  }

  /**
   * Stores the capital's settlement after checking it: the save must start from exactly the
   * settlement this campaign's territory yields (no invented resources or buildings), and must
   * replay to the checksum it claims. Replays a slice at a time so other games keep running.
   */
  async saveSettlement(id: string, token: string, data: unknown): Promise<{ ok: true; tick: number; capital: SettlementSummary } | { ok: false; status: number; reason: string }> {
    const record = await this.load(id);
    if (!record || record.tokenHash !== hash(token)) return { ok: false, status: 404, reason: "no such campaign" };
    const inspected = inspectSave(data);
    if (!inspected.ok) return { ok: false, status: 422, reason: inspected.reason };
    const expected = settlementPlan(this.planet(), record.empire, record.empire.founding).setup;
    if (stableJson(inspected.save.setup) !== stableJson(expected)) return { ok: false, status: 422, reason: "that is not this campaign's settlement" };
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
    await this.write(`${id}.settlement.json`, inspected.save);
    // What the replay shows is what the campaign records: battles fought, the capital standing or fallen.
    record.capital = settlementSummary(session);
    record.updatedAt = new Date().toISOString();
    await this.save(record);
    return { ok: true, tick: inspected.save.tick, capital: record.capital };
  }

  async loadSettlement(id: string, token: string): Promise<{ ok: true; save: SaveGame | null } | { ok: false; status: number; reason: string }> {
    const record = await this.load(id);
    if (!record || record.tokenHash !== hash(token)) return { ok: false, status: 404, reason: "no such campaign" };
    const save = await this.read<SaveGame>(`${id}.settlement.json`);
    return { ok: true, save: save ?? null };
  }

  /** Raises the capital anew from its territory (after it fell, or to start over). */
  async resetSettlement(id: string, token: string): Promise<boolean> {
    const record = await this.load(id);
    if (!record || record.tokenHash !== hash(token)) return false;
    if (this.dir) await rm(join(this.dir, `${id}.settlement.json`), { force: true });
    else this.files.delete(`${id}.settlement.json`);
    delete record.capital;
    record.updatedAt = new Date().toISOString();
    await this.save(record);
    this.log(`campaign ${id}: capital raised anew`);
    return true;
  }

  async abandon(id: string, token: string): Promise<boolean> {
    const record = await this.load(id);
    if (!record || record.tokenHash !== hash(token)) return false;
    if (this.dir) {
      await rm(join(this.dir, `${id}.json`), { force: true });
      await rm(join(this.dir, `${id}.settlement.json`), { force: true });
    } else {
      this.memory.delete(id);
      this.files.delete(`${id}.settlement.json`);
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

function publicView({ tokenHash: _hash, format: _format, ...rest }: CampaignRecord): PublicCampaign {
  return rest;
}
