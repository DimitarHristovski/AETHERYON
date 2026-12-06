/**
 * Campaigns of The Anomaly's Empire: one persistent world per player. The server generates the
 * planet from the campaign seed (the same deterministic world the browser shows), verifies every
 * founding against it with the shared rules, and stores each campaign. A campaign is reached with
 * its id and a secret token; only a hash of the token is kept.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { CAMPAIGN_SEED, foundEmpire, generateWorld, WORLD_VERSION, type EmpireState, type World } from "@aetheryon/world-engine";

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

  async abandon(id: string, token: string): Promise<boolean> {
    const record = await this.load(id);
    if (!record || record.tokenHash !== hash(token)) return false;
    if (this.dir) await rm(join(this.dir, `${id}.json`), { force: true });
    else this.memory.delete(id);
    this.log(`campaign ${id} abandoned`);
    return true;
  }

  private memory = new Map<string, CampaignRecord>();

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
