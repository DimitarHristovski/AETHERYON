/**
 * Save games. A game is fully described by its setup and the external commands players issued,
 * because the simulation is deterministic. A save stores exactly that, plus the state checksum at
 * the saved tick: loading replays the log and refuses the save if the result differs (a corrupted
 * file or an incompatible engine version).
 */
import type { LoggedCommand } from "./commands";
import { GameSession, type GameSetup } from "./session";

/** Bump when a change to the simulation makes old command logs replay differently. */
export const SIMULATION_VERSION = 10;
export const SAVE_FORMAT = "aetheryon-save";

export type SaveGame = {
  format: typeof SAVE_FORMAT;
  /** Simulation version that produced the log. */
  version: number;
  name: string;
  /** Wall-clock time of the save (ms since epoch); metadata only. */
  savedAt: number;
  /** Player the save belongs to (whose view it restores). */
  player: number;
  setup: GameSetup;
  log: LoggedCommand[];
  tick: number;
  /** `GameSession.checksum()` at `tick`. */
  checksum: string;
  /** Digest of every field above, to detect damaged files before replaying. */
  integrity: string;
};

export function createSave(s: GameSession, meta: { name: string; player: number; savedAt: number }): SaveGame {
  const body = {
    format: SAVE_FORMAT,
    version: SIMULATION_VERSION,
    name: meta.name,
    savedAt: meta.savedAt,
    player: meta.player,
    setup: s.setup,
    log: s.commandLog.map((c) => ({ tick: c.tick, command: c.command })),
    tick: s.tick,
    checksum: s.checksum(),
  } as const;
  return { ...body, integrity: digest(body) };
}

export type SaveProblem = { ok: false; reason: string };

/** Structural and integrity checks that need no replay. */
export function inspectSave(data: unknown): { ok: true; save: SaveGame } | SaveProblem {
  if (!data || typeof data !== "object") return { ok: false, reason: "not a save file" };
  const d = data as Partial<SaveGame>;
  if (d.format !== SAVE_FORMAT) return { ok: false, reason: "not an Aetheryon save file" };
  if (d.version !== SIMULATION_VERSION) {
    return { ok: false, reason: `made by an incompatible version of the game (save v${d.version}, game v${SIMULATION_VERSION})` };
  }
  if (!d.setup || !Array.isArray(d.setup.players) || !Array.isArray(d.log) || typeof d.tick !== "number" || typeof d.checksum !== "string") {
    return { ok: false, reason: "the save is incomplete" };
  }
  const { integrity, ...body } = d as SaveGame;
  if (digest(body) !== integrity) return { ok: false, reason: "the save is damaged (integrity check failed)" };
  for (let i = 1; i < d.log.length; i++) if (d.log[i]!.tick < d.log[i - 1]!.tick) return { ok: false, reason: "the save is damaged (log out of order)" };
  if (d.log.length && d.log[d.log.length - 1]!.tick > d.tick) return { ok: false, reason: "the save is damaged (log beyond the saved tick)" };
  return { ok: true, save: d as SaveGame };
}

/**
 * Loads a save in steps, so a long game can be restored without freezing the page: call `run`
 * repeatedly until it returns a session (or a problem).
 */
export class SaveLoader {
  readonly session: GameSession;
  constructor(readonly save: SaveGame) {
    this.session = new GameSession(save.setup);
  }
  get progress() {
    return this.save.tick === 0 ? 1 : this.session.tick / this.save.tick;
  }
  /** Replays up to `maxTicks`; returns null while unfinished. */
  run(maxTicks = Infinity): GameSession | SaveProblem | null {
    if (!this.session.replayTo(this.save.log, this.save.tick, maxTicks)) return null;
    if (this.session.checksum() !== this.save.checksum) {
      return { ok: false, reason: "the save does not reproduce (it was altered or made by a different game build)" };
    }
    return this.session;
  }
}

/** Inspects and fully replays a save. */
export function loadSave(data: unknown): { ok: true; session: GameSession; save: SaveGame } | SaveProblem {
  const inspected = inspectSave(data);
  if (!inspected.ok) return inspected;
  const r = new SaveLoader(inspected.save).run();
  return r && "ok" in r ? r : { ok: true, session: r!, save: inspected.save };
}

/** Stable JSON (sorted keys) for hashing. */
export function stableJson(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v) ?? "null";
  if (Array.isArray(v)) return `[${v.map(stableJson).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableJson(o[k])}`)
    .join(",")}}`;
}

/** 64-bit FNV-1a style digest (two 32-bit lanes) of the stable JSON. */
export function digest(v: unknown): string {
  const text = stableJson(v);
  let a = 2166136261;
  let b = 0x811c9dc5 ^ 0x5bd1e995;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 16777619);
    b = Math.imul(b ^ c, 0x01000193) ^ (b >>> 15);
  }
  return (a >>> 0).toString(16).padStart(8, "0") + (b >>> 0).toString(16).padStart(8, "0");
}
