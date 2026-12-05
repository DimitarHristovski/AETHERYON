/**
 * One multiplayer room: lobby, then the authoritative game. Transport-free (a `Peer` is anything
 * that can receive server messages), so the full rule set is unit-testable without sockets.
 */
import { randomBytes, randomUUID } from "node:crypto";
import {
  buildSetup,
  capacity,
  CHECKSUM_INTERVAL,
  COMMAND_RATE,
  parseCommand,
  roomSettingsSchema,
  type Ack,
  type Chronicle,
  type Joined,
  type LobbyState,
  type RoomSettings,
  type ServerToClient,
  type Snapshot,
} from "@aetheryon/networking";
import { getCivilization } from "@aetheryon/game-config";
import { ChronicleAudit, presenceChronicle, sanctuaryChronicle } from "./chronicle";
import { GameSession, SIMULATION_VERSION, type Command, type GameSetup, type LoggedCommand } from "@aetheryon/simulation";

export type RoomRecord = {
  format: "aetheryon-room";
  version: number;
  code: string;
  settings: RoomSettings;
  phase: LobbyState["phase"];
  host: number;
  seats: { name: string; kingdom: string; ready: boolean; token: string; lastSeq: number }[];
  setup: GameSetup | null;
  log: LoggedCommand[];
  tick: number;
  checksum: string;
};

export interface Peer {
  send<E extends keyof ServerToClient>(event: E, ...args: Parameters<ServerToClient[E]>): void;
}

export type Seat = {
  name: string;
  kingdom: string;
  ready: boolean;
  token: string;
  peer: Peer | null;
  /** Highest command sequence number seen from this seat. */
  lastSeq: number;
  /** Token bucket for rate limiting. */
  bucket: { tokens: number; at: number };
  desyncs: number;
};

/** Checksums kept for comparison with late client reports. */
const CHECKSUM_HISTORY = 30;
/** Commands one player may have waiting for the next tick. */
const MAX_QUEUED = 40;
const TICKS_PER_SECOND = 20;

/** Unambiguous room-code alphabet (no 0/O, 1/I). */
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export function newRoomCode(): string {
  const bytes = randomBytes(5);
  return Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join("");
}

export class Room {
  phase: LobbyState["phase"] = "lobby";
  host = 0;
  readonly seats: Seat[] = [];
  settings: RoomSettings;
  session: GameSession | null = null;
  setup: GameSetup | null = null;
  /** Wall time (ms) when the last human disconnected; null while anyone is connected. */
  emptySince: number | null = null;
  private queue: { seat: number; seq: number; command: Command }[] = [];
  private checksums = new Map<number, string>();

  constructor(
    readonly code: string,
    settings: RoomSettings,
    private readonly log: (msg: string) => void = () => {},
  ) {
    this.settings = settings;
  }

  get ticksPerSecond() {
    return TICKS_PER_SECOND;
  }

  // ───────────── Lobby ─────────────

  join(peer: Peer, name: string, kingdom: string, now: number): Ack<Joined> {
    if (this.phase !== "lobby") return { ok: false, reason: "that game has already begun" };
    if (this.seats.length + this.settings.aiRivals >= capacity(this.settings.size)) return { ok: false, reason: "the room is full" };
    if (!getCivilization(kingdom)) return { ok: false, reason: `${kingdom} is not playable yet` };
    if (this.seats.some((s) => s.name.toLowerCase() === name.toLowerCase())) return { ok: false, reason: "that name is taken in this room" };
    const seat: Seat = { name, kingdom, ready: false, token: randomUUID(), peer, lastSeq: 0, bucket: { tokens: COMMAND_RATE, at: now }, desyncs: 0 };
    this.seats.push(seat);
    this.emptySince = null;
    this.broadcastLobby();
    return { ok: true, code: this.code, seat: this.seats.length - 1, token: seat.token, lastSeq: 0 };
  }

  /** Reclaims a seat by token (reconnect or page reload). */
  rejoin(peer: Peer, token: string): Ack<Joined> {
    const index = this.seats.findIndex((s) => s.token === token);
    if (index < 0) return { ok: false, reason: "that seat no longer exists" };
    const seat = this.seats[index]!;
    if (seat.peer && seat.peer !== peer) seat.peer.send("closed", { reason: "you joined from another window" });
    seat.peer = peer;
    this.emptySince = null;
    this.broadcastLobby();
    if (this.session) {
      peer.send("snapshot", this.snapshotFor(index));
      this.notice(`${seat.name} has reconnected.`, index);
    }
    return { ok: true, code: this.code, seat: index, token: seat.token, lastSeq: seat.lastSeq };
  }

  /** The connection dropped: the seat is kept for the player to reclaim. */
  disconnect(index: number, now: number) {
    const seat = this.seats[index];
    if (!seat) return;
    seat.peer = null;
    if (this.phase === "lobby") seat.ready = false;
    if (this.seats.every((s) => !s.peer)) this.emptySince = now;
    if (this.session) this.notice(`${seat.name} lost connection. Their kingdom stands idle until they return.`);
    this.broadcastLobby();
  }

  /** Leaving for good. In the lobby the seat is freed; in a game the kingdom stays (unattended). */
  leave(index: number, now: number) {
    const seat = this.seats[index];
    if (!seat) return;
    if (this.phase === "lobby") {
      this.seats.splice(index, 1);
      if (this.seats.length === 0) this.emptySince = now;
      else if (this.host === index) this.host = 0;
      else if (this.host > index) this.host--;
      // Seat numbers changed: tell everyone their new index.
      this.broadcastLobby();
      return;
    }
    this.disconnect(index, now);
    this.notice(`${seat.name} has left the game.`);
  }

  updateSeat(index: number, change: { kingdom?: string; ready?: boolean }) {
    const seat = this.seats[index];
    if (!seat || this.phase !== "lobby") return;
    if (typeof change.kingdom === "string" && getCivilization(change.kingdom)) seat.kingdom = change.kingdom;
    if (typeof change.ready === "boolean") seat.ready = change.ready;
    this.broadcastLobby();
  }

  updateSettings(index: number, input: unknown): Ack {
    if (index !== this.host) return { ok: false, reason: "only the host can change the game" };
    if (this.phase !== "lobby") return { ok: false, reason: "the game has begun" };
    const r = roomSettingsSchema.safeParse(input);
    if (!r.success) return { ok: false, reason: "invalid settings" };
    if (this.seats.length + r.data.aiRivals > capacity(r.data.size)) return { ok: false, reason: "too many kingdoms for that map size" };
    this.settings = r.data;
    for (const s of this.seats) s.ready = false; // everyone confirms the new terms
    this.broadcastLobby();
    return { ok: true };
  }

  start(index: number): Ack {
    if (index !== this.host) return { ok: false, reason: "only the host can start the game" };
    if (this.phase !== "lobby") return { ok: false, reason: "the game has begun" };
    if (this.seats.length + this.settings.aiRivals < 2) return { ok: false, reason: "a game needs at least two kingdoms" };
    const waiting = this.seats.filter((s, i) => i !== this.host && !s.ready);
    if (waiting.length) return { ok: false, reason: `waiting for ${waiting.map((s) => s.name).join(", ")} to be ready` };
    if (this.seats.some((s) => !s.peer)) return { ok: false, reason: "a player is disconnected" };
    try {
      this.setup = buildSetup(this.settings, this.seats);
      this.session = new GameSession({ ...this.setup, ticksPerSecond: TICKS_PER_SECOND });
    } catch (e) {
      return { ok: false, reason: e instanceof Error ? e.message : "the map could not be generated" };
    }
    this.phase = "playing";
    this.log(`room ${this.code}: game started with ${this.seats.length} player(s) and ${this.settings.aiRivals} AI`);
    this.broadcastLobby();
    this.seats.forEach((s, i) => s.peer?.send("snapshot", this.snapshotFor(i)));
    return { ok: true };
  }

  /** Restores a game from persistence (server restart). Seats start disconnected. */
  restore(state: RoomRecord, now: number) {
    this.phase = state.phase;
    this.host = state.host;
    this.seats.length = 0;
    for (const s of state.seats) this.seats.push({ ...s, peer: null, bucket: { tokens: COMMAND_RATE, at: now }, desyncs: 0 });
    this.setup = state.setup;
    this.session = state.setup ? GameSession.replay({ ...state.setup, ticksPerSecond: TICKS_PER_SECOND }, state.log, state.tick) : null;
    if (this.session && this.session.checksum() !== state.checksum) throw new Error("the saved game does not reproduce");
    this.emptySince = now;
  }

  /** Everything needed to bring this room back after a server restart. */
  record(): RoomRecord {
    const s = this.session;
    return {
      format: "aetheryon-room",
      version: SIMULATION_VERSION,
      code: this.code,
      settings: this.settings,
      phase: this.phase,
      host: this.host,
      seats: this.seats.map(({ name, kingdom, ready, token, lastSeq }) => ({ name, kingdom, ready, token, lastSeq })),
      setup: this.setup,
      log: s ? s.commandLog.slice() : [],
      tick: s?.tick ?? 0,
      checksum: s?.checksum() ?? "",
    };
  }

  // ───────────── Game ─────────────

  /** Validates a command on arrival; accepted ones run at the start of the next tick. */
  receiveCommand(index: number, input: { seq?: unknown; command?: unknown } | undefined, now: number) {
    const seat = this.seats[index];
    if (!seat || !this.session || this.phase === "lobby") return;
    const seq = input?.seq;
    if (typeof seq !== "number" || !Number.isSafeInteger(seq) || seq <= 0) return;
    if (seq <= seat.lastSeq) return; // duplicate (resent after a reconnect)
    seat.lastSeq = seq;
    const reject = (reason: string) => seat.peer?.send("rejected", { seq, reason });

    // Rate limit: a token bucket refilled at COMMAND_RATE per second.
    const b = seat.bucket;
    b.tokens = Math.min(COMMAND_RATE, b.tokens + ((now - b.at) / 1000) * COMMAND_RATE);
    b.at = now;
    if (b.tokens < 1) return reject("too many orders at once");
    b.tokens -= 1;

    if (this.queue.filter((q) => q.seat === index).length >= MAX_QUEUED) return reject("too many orders at once");
    if (this.session.players[index]?.defeated) return reject("your kingdom has fallen");
    const parsed = parseCommand(input?.command, index);
    if (!parsed.ok) return reject(parsed.reason);
    this.queue.push({ seat: index, seq, command: parsed.command });
  }

  /** One authoritative tick: apply queued commands (game rules decide), step, broadcast. */
  tick() {
    if (!this.session) return;
    const t = this.session.tick;
    const accepted: Command[] = [];
    for (const q of this.queue) {
      let result;
      try {
        result = this.session.execute(q.command);
      } catch (e) {
        // A simulation bug must never split the server from its clients: rebuild from the log
        // (which does not contain the failed command) and refuse the command.
        this.log(`room ${this.code}: command ${q.command.type} threw: ${e instanceof Error ? e.message : String(e)}`);
        this.rebuild();
        result = { ok: false as const, reason: "that order could not be carried out" };
      }
      if (result.ok) accepted.push(q.command);
      else this.seats[q.seat]?.peer?.send("rejected", { seq: q.seq, reason: result.reason });
    }
    this.queue = [];
    this.session!.step();
    this.session!.clock.tick++;
    // Discoveries are narrated to the players whose units made them.
    for (const e of this.session!.drainEvents()) {
      if (e.type === "sanctuary-found") this.narrate(e.player, sanctuaryChronicle(e.index, e.site));
      else if (e.type === "stillness" && e.witness) this.narrate(e.player, presenceChronicle(e.site));
    }
    for (const seat of this.seats) seat.peer?.send("tick", { t, c: accepted });

    const now = this.session!.tick;
    if (now % CHECKSUM_INTERVAL === 0) {
      this.checksums.set(now, this.session!.checksum());
      this.checksums.delete(now - CHECKSUM_INTERVAL * CHECKSUM_HISTORY);
    }
    if (this.phase === "playing" && this.session!.winner !== null) {
      this.phase = "finished";
      this.broadcastLobby();
    }
  }

  /** A client's state digest: on mismatch it receives a fresh snapshot (automatic resync). */
  receiveChecksum(index: number, tick: unknown, checksum: unknown) {
    const seat = this.seats[index];
    if (!seat?.peer || typeof tick !== "number" || typeof checksum !== "string") return;
    const expected = this.checksums.get(tick);
    if (expected === undefined || expected === checksum) return;
    seat.desyncs++;
    this.log(`room ${this.code}: seat ${index} desynchronised at tick ${tick}; resyncing`);
    seat.peer.send("snapshot", this.snapshotFor(index));
  }

  requestSnapshot(index: number) {
    const seat = this.seats[index];
    if (seat?.peer && this.session) seat.peer.send("snapshot", this.snapshotFor(index));
  }

  snapshotFor(seat: number): Snapshot {
    const s = this.session!;
    return { setup: this.setup!, log: s.commandLog.slice(), tick: s.tick, seat, ticksPerSecond: TICKS_PER_SECOND };
  }

  /** Whether the clock should run: a game in progress with someone watching. */
  get running() {
    return !!this.session && this.phase !== "lobby" && this.seats.some((s) => s.peer);
  }

  lobbyState(): LobbyState {
    return {
      code: this.code,
      phase: this.phase,
      host: this.host,
      settings: this.settings,
      seats: this.seats.map((s, seat) => ({ seat, name: s.name, kingdom: s.kingdom, ready: s.ready, connected: !!s.peer })),
    };
  }

  /** Lobby state for each seat (seat numbers can shift when someone leaves the lobby). */
  broadcastLobby() {
    const state = this.lobbyState();
    this.seats.forEach((s, you) => s.peer?.send("lobby", { ...state, you }));
  }

  /** Optional audit sink for narrations (set by the server). */
  audit: ChronicleAudit | null = null;

  private narrate(player: number, c: Chronicle) {
    const seat = this.seats[player];
    if (!seat) return; // AI kingdoms are not told stories
    seat.peer?.send("chronicle", c);
    void this.audit?.record({ source: "room", kind: c.kind, site: c.site, player, room: this.code, tick: this.session?.tick });
  }

  private notice(text: string, except?: number) {
    this.seats.forEach((s, i) => i !== except && s.peer?.send("notice", { text }));
  }

  private rebuild() {
    const s = this.session!;
    this.session = GameSession.replay({ ...this.setup!, ticksPerSecond: TICKS_PER_SECOND }, s.commandLog, s.tick);
  }
}
