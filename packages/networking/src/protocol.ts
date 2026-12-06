/**
 * The multiplayer wire protocol, shared by the game server and browser clients.
 *
 * Model: authoritative lockstep. The server owns the real game. Clients send *commands* only;
 * the server validates each one (sender, sequence number, rate, shape and game rules), applies
 * the accepted ones at the start of a tick, steps the simulation and broadcasts the tick's
 * accepted commands. Every client runs the same deterministic simulation from the same setup, so
 * applying the same batches keeps all copies identical. Clients report checksums; a client that
 * diverges, or that (re)connects mid-game, receives a snapshot (setup + command log + tick) and
 * replays it.
 */
import { z } from "zod";
import { pickRivals } from "@aetheryon/game-config";
import type { Command, GameSetup, LoggedCommand } from "@aetheryon/simulation";

export const PROTOCOL_VERSION = 1;
export const DEFAULT_SERVER_PORT = 3001;
/** Clients report their state checksum every this many ticks (5 s at 20 tps). */
export const CHECKSUM_INTERVAL = 100;
export const MAX_PLAYERS = 4;
/** Most commands a player may send per second (sustained; bursts up to the same number). */
export const COMMAND_RATE = 20;
/** Largest unit selection one command may carry. */
export const MAX_UNITS_PER_COMMAND = 200;

// ───────────────────────── Lobby ─────────────────────────

export const roomSettingsSchema = z.object({
  seed: z.string().trim().min(1).max(64),
  size: z.union([z.literal(64), z.literal(128), z.literal(256)]),
  climate: z.enum(["temperate", "cold", "arid", "tropical", "volcanic"]),
  abundance: z.enum(["scarce", "normal", "rich"]),
  aiRivals: z.number().int().min(0).max(3),
  /** AI kingdoms: of the host's race, or drawn from every race. */
  rivals: z.enum(["same", "mixed"]).default("mixed"),
  difficulty: z.enum(["easy", "normal", "hard"]),
  aggression: z.enum(["passive", "balanced", "aggressive"]),
  sandbox: z.boolean(),
  startAtWar: z.boolean(),
});
export type RoomSettings = z.infer<typeof roomSettingsSchema>;

export const DEFAULT_ROOM_SETTINGS: RoomSettings = {
  seed: "aetheryon",
  size: 128,
  climate: "temperate",
  abundance: "normal",
  aiRivals: 0,
  rivals: "mixed",
  difficulty: "normal",
  aggression: "balanced",
  sandbox: true,
  startAtWar: true,
};

/** Most kingdoms (human + AI) a map of this size holds. */
export function capacity(size: number) {
  return size <= 64 ? 2 : MAX_PLAYERS;
}

export const playerNameSchema = z
  .string()
  .trim()
  .min(1, "enter a name")
  .max(24, "names are at most 24 characters")
  .regex(/^[\p{L}\p{N} '._-]+$/u, "names may use letters, digits, spaces and ' . _ -");

export const roomCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z2-9]{5}$/, "room codes are 5 letters/digits");

export type SeatInfo = {
  seat: number;
  name: string;
  kingdom: string;
  ready: boolean;
  connected: boolean;
};

export type LobbyState = {
  code: string;
  phase: "lobby" | "playing" | "finished";
  host: number;
  seats: SeatInfo[];
  settings: RoomSettings;
  /** The receiving player's seat (seats are renumbered when someone leaves the lobby). */
  you?: number;
};

/** The game every client builds: humans take seats 0…n-1, AI rivals follow. */
export function buildSetup(settings: RoomSettings, seats: readonly { kingdom: string }[]): GameSetup {
  return {
    map: { seed: settings.seed, size: settings.size, climate: settings.climate, abundance: settings.abundance },
    sandbox: settings.sandbox,
    ai: { difficulty: settings.difficulty, aggression: settings.aggression },
    diplomacy: { startAtWar: settings.startAtWar },
    players: [
      ...seats.map((s) => ({ kingdom: s.kingdom, controller: "human" as const })),
      ...pickRivals(settings.seed, settings.aiRivals, settings.rivals, seats.map((s) => s.kingdom)).map((kingdom) => ({ kingdom, controller: "ai" as const })),
    ],
  };
}

// ───────────────────────── Commands ─────────────────────────

const entity = z.number().int().min(1).max(2 ** 31 - 1);
const units = z.array(entity).max(MAX_UNITS_PER_COMMAND);
const coord = z.number().int().min(0).max(4096);
const id = z.string().min(1).max(64);
const amount = z.record(z.string().max(32), z.number().int().min(0).max(1_000_000));
const player = z.number().int().min(0).max(MAX_PLAYERS * 2);

/**
 * Shape of every command a client may send. The server checks this before the game rules see
 * it, so malformed or hostile input can never reach (or throw inside) the simulation.
 */
export const commandSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("place"), player, building: id, x: coord, y: coord, rotated: z.boolean().optional(), builders: units.optional(), queue: z.boolean().optional(), civ: id.optional() }),
  z.strictObject({ type: z.literal("assign"), player, units, target: entity, queue: z.boolean().optional() }),
  z.strictObject({ type: z.literal("move"), player, units, x: coord, y: coord, queue: z.boolean().optional() }),
  z.strictObject({ type: z.literal("stop"), player, units }),
  z.strictObject({ type: z.literal("cancel"), player, building: entity }),
  z.strictObject({ type: z.literal("upgrade"), player, building: entity, builders: units.optional() }),
  z.strictObject({ type: z.literal("demolish"), player, building: entity }),
  z.strictObject({ type: z.literal("gather"), player, units, x: coord, y: coord, queue: z.boolean().optional() }),
  z.strictObject({ type: z.literal("train"), player, building: entity, unit: id }),
  z.strictObject({ type: z.literal("cancel-training"), player, building: entity, index: z.number().int().min(0).max(64) }),
  z.strictObject({ type: z.literal("set-crop"), player, farm: entity, crop: id }),
  z.strictObject({
    type: z.literal("set-economy"),
    player,
    autoAssign: z.boolean().optional(),
    priorities: z.partialRecord(z.enum(["food", "wood", "stone", "iron", "gold"]), z.number().int().min(0).max(5)).optional(),
  }),
  z.strictObject({
    type: z.literal("order"),
    player,
    units,
    order: z.enum(["move", "attack", "attack-move", "patrol", "hold", "guard", "follow", "retreat", "stop"]),
    x: coord.optional(),
    y: coord.optional(),
    target: entity.optional(),
    formation: z.enum(["line", "column", "square", "wedge", "loose"]).optional(),
  }),
  z.strictObject({ type: z.literal("set-rally"), player, building: entity, x: coord, y: coord }),
  z.strictObject({ type: z.literal("place-line"), player, building: id, x1: coord, y1: coord, x2: coord, y2: coord, builders: units.optional(), queue: z.boolean().optional(), civ: id.optional() }),
  z.strictObject({ type: z.literal("set-gate"), player, building: entity, locked: z.boolean() }),
  z.strictObject({ type: z.literal("advance-age"), player }),
  z.strictObject({ type: z.literal("cancel-age"), player }),
  z.strictObject({ type: z.literal("research"), player, building: entity, research: id }),
  z.strictObject({ type: z.literal("cancel-research"), player, building: entity }),
  z.strictObject({ type: z.literal("cast"), player, spell: id, x: coord, y: coord }),
  z.strictObject({ type: z.literal("hunt"), player, units, target: entity, queue: z.boolean().optional() }),
  z.strictObject({ type: z.literal("declare-war"), player, target: player }),
  z.strictObject({
    type: z.literal("propose"),
    player,
    target: player,
    proposal: z.enum(["peace", "alliance", "non-aggression", "trade", "offer-vassalage", "demand-vassalage", "demand-tribute"]),
    amount: amount.optional(),
  }),
  z.strictObject({ type: z.literal("respond"), player, proposal: z.number().int().min(0), accept: z.boolean() }),
  z.strictObject({ type: z.literal("tribute"), player, target: player, amount }),
  z.strictObject({ type: z.literal("embargo"), player, target: player, on: z.boolean() }),
  z.strictObject({ type: z.literal("cancel-treaty"), player, target: player, treaty: z.enum(["alliance", "non-aggression", "trade"]) }),
  z.strictObject({ type: z.literal("release-vassal"), player, target: player }),
  z.strictObject({ type: z.literal("set-tax"), player, level: z.enum(["low", "normal", "high"]) }),
  z.strictObject({ type: z.literal("market"), player, action: z.enum(["buy", "sell"]), resource: id }),
  z.strictObject({ type: z.literal("adopt-culture"), player, civ: id }),
]);

/** Commands only the campaign may issue (verified against the campaign by the server). */
const CAMPAIGN_ONLY = new Set(["adopt-culture"]);

// Compile-time guarantee that the schema and the simulation's Command type stay in step.
type Parsed = z.infer<typeof commandSchema>;
const _schemaCoversCommands: (c: Parsed) => Command = (c) => c;
const _commandsCoverSchema: (c: Command) => Parsed["type"] = (c) => c.type;
void _schemaCoversCommands;
void _commandsCoverSchema;

/** Validates untrusted input as a command for `seat` (the seat always comes from the connection). */
export function parseCommand(input: unknown, seat: number): { ok: true; command: Command } | { ok: false; reason: string } {
  if (!input || typeof input !== "object") return { ok: false, reason: "malformed command" };
  if (CAMPAIGN_ONLY.has((input as { type?: unknown }).type as string)) return { ok: false, reason: "that command belongs to the campaign" };
  const r = commandSchema.safeParse({ ...(input as object), player: seat });
  if (!r.success) {
    const issue = r.error.issues[0];
    return { ok: false, reason: `malformed command${issue ? ` (${issue.path.join(".") || "type"}: ${issue.message})` : ""}` };
  }
  return { ok: true, command: r.data as Command };
}

// ───────────────────────── Messages ─────────────────────────

/** A game in a form any client can rebuild exactly: setup + external commands up to `tick`. */
export type Snapshot = {
  setup: GameSetup;
  log: LoggedCommand[];
  tick: number;
  /** The receiving client's seat (player index). */
  seat: number;
  ticksPerSecond: number;
};

/** The commands applied at the start of `t`. Sent once per tick, in order. */
export type TickBatch = { t: number; c: Command[] };

/**
 * Narration of a discovery, sent only by the game server after it has verified the discovery.
 * Clients carry no lore of their own for it.
 */
export type Chronicle = { kind: "sanctuary" | "presence"; site: number; title: string; paragraphs: string[] };

export type Ack<T = object> = ({ ok: true } & T) | { ok: false; reason: string };
/** `lastSeq`: highest command sequence number the server has accepted from this seat. */
export type Joined = { code: string; seat: number; token: string; lastSeq: number };

export type ClientToServer = {
  "create-room": (msg: { name: string; kingdom: string; settings: RoomSettings; protocol: number }, ack: (r: Ack<Joined>) => void) => void;
  "join-room": (msg: { code: string; name: string; kingdom: string; protocol: number }, ack: (r: Ack<Joined>) => void) => void;
  /** Reclaim a seat after a disconnect (same token). */
  rejoin: (msg: { code: string; token: string; protocol: number }, ack: (r: Ack<Joined>) => void) => void;
  "update-seat": (msg: { kingdom?: string; ready?: boolean }) => void;
  "update-settings": (msg: RoomSettings, ack: (r: Ack) => void) => void;
  "start-game": (ack: (r: Ack) => void) => void;
  leave: () => void;
  /** `seq` increases by one per command; repeats are ignored (safe to resend). */
  command: (msg: { seq: number; command: unknown }) => void;
  checksum: (msg: { tick: number; checksum: string }) => void;
  "request-snapshot": () => void;
};

export type ServerToClient = {
  lobby: (state: LobbyState) => void;
  snapshot: (s: Snapshot) => void;
  tick: (b: TickBatch) => void;
  rejected: (msg: { seq: number; reason: string }) => void;
  notice: (msg: { text: string }) => void;
  chronicle: (c: Chronicle) => void;
  /** The server is closing the room (host left before the game, or the game was abandoned). */
  closed: (msg: { reason: string }) => void;
};
