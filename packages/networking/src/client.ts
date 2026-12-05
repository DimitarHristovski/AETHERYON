/**
 * Browser/Node client for the game server: lobby calls, command sending with sequence numbers,
 * automatic reconnection (reclaiming the seat with its token and resending unconfirmed commands)
 * and the lockstep game copy.
 */
import { io, type Socket } from "socket.io-client";
import type { Command, GameSession } from "@aetheryon/simulation";
import { LockstepClient } from "./lockstep";
import { PROTOCOL_VERSION, type Ack, type Chronicle, type ClientToServer, type Joined, type LobbyState, type RoomSettings, type ServerToClient } from "./protocol";

export type ConnectionState = "connecting" | "connected" | "reconnecting" | "offline";

export type NetworkGameEvents = {
  onLobby?: (state: LobbyState) => void;
  onSession?: (session: GameSession, seat: number) => void;
  onRejected?: (reason: string, command: Command | undefined) => void;
  onNotice?: (text: string) => void;
  onChronicle?: (c: Chronicle) => void;
  onConnection?: (state: ConnectionState) => void;
  onClosed?: (reason: string) => void;
};

/** Most commands held while disconnected. */
const OUTBOX_LIMIT = 200;

export class NetworkGame {
  readonly lockstep: LockstepClient;
  lobby: LobbyState | null = null;
  joined: Joined | null = null;
  connection: ConnectionState = "connecting";
  private readonly socket: Socket<ServerToClient, ClientToServer>;
  private seq = 0;
  /** Commands issued while disconnected (sent after reconnecting). */
  private outbox: { seq: number; command: Command }[] = [];
  /** Recently sent commands, to explain rejections. */
  private recent: { seq: number; command: Command }[] = [];
  private bound = false;

  constructor(
    readonly url: string,
    private readonly events: NetworkGameEvents = {},
  ) {
    this.lockstep = new LockstepClient({
      onSession: (s, seat) => this.events.onSession?.(s, seat),
      onChecksum: (tick, checksum) => this.bound && this.socket.emit("checksum", { tick, checksum }),
      onGap: () => this.bound && this.socket.emit("request-snapshot"),
    });
    this.socket = io(url, { transports: ["websocket"], reconnectionDelay: 500, reconnectionDelayMax: 4000, timeout: 8000 });
    this.socket.on("connect", () => {
      if (this.joined) void this.reclaim();
      else this.setConnection("connected");
    });
    this.socket.on("disconnect", () => {
      this.bound = false;
      this.setConnection("reconnecting");
    });
    this.socket.on("connect_error", () => this.setConnection(this.joined ? "reconnecting" : "offline"));
    this.socket.on("lobby", (state) => {
      this.lobby = state;
      if (this.joined && state.you !== undefined) this.joined.seat = state.you;
      this.events.onLobby?.(state);
    });
    this.socket.on("snapshot", (s) => this.lockstep.receiveSnapshot(s));
    this.socket.on("tick", (b) => this.lockstep.receiveTick(b));
    this.socket.on("rejected", ({ seq, reason }) => {
      const sent = this.recent.find((o) => o.seq === seq);
      this.events.onRejected?.(reason, sent?.command);
    });
    this.socket.on("notice", ({ text }) => this.events.onNotice?.(text));
    this.socket.on("chronicle", (c) => this.events.onChronicle?.(c));
    this.socket.on("closed", ({ reason }) => {
      this.joined = null;
      this.bound = false;
      this.events.onClosed?.(reason);
    });
  }

  get seat() {
    return this.joined?.seat ?? -1;
  }

  createRoom(name: string, kingdom: string, settings: RoomSettings) {
    return this.call<Joined>((ack) => this.socket.emit("create-room", { name, kingdom, settings, protocol: PROTOCOL_VERSION }, ack)).then((r) => this.onJoined(r));
  }

  joinRoom(code: string, name: string, kingdom: string) {
    return this.call<Joined>((ack) => this.socket.emit("join-room", { code, name, kingdom, protocol: PROTOCOL_VERSION }, ack)).then((r) => this.onJoined(r));
  }

  /** Reclaims a seat saved from an earlier connection (page reload). */
  rejoin(code: string, token: string) {
    return this.call<Joined>((ack) => this.socket.emit("rejoin", { code, token, protocol: PROTOCOL_VERSION }, ack)).then((r) => this.onJoined(r));
  }

  updateSeat(change: { kingdom?: string; ready?: boolean }) {
    this.socket.emit("update-seat", change);
  }

  updateSettings(settings: RoomSettings) {
    return this.call((ack) => this.socket.emit("update-settings", settings, ack));
  }

  start() {
    return this.call((ack) => this.socket.emit("start-game", ack));
  }

  /** Sends a command; the server applies it at an upcoming tick or rejects it with a reason. */
  send(command: Command) {
    const entry = { seq: ++this.seq, command: { ...command, player: this.seat } as Command };
    this.recent.push(entry);
    if (this.recent.length > 32) this.recent.shift();
    if (this.bound) this.socket.emit("command", entry);
    else {
      // Held while reconnecting and sent once the seat is reclaimed.
      this.outbox.push(entry);
      if (this.outbox.length > OUTBOX_LIMIT) this.outbox.shift();
    }
  }

  leave() {
    if (this.bound) this.socket.emit("leave");
    this.joined = null;
    this.bound = false;
    this.socket.disconnect();
  }

  private async reclaim() {
    const j = this.joined!;
    const r = await this.call<Joined>((ack) => this.socket.emit("rejoin", { code: j.code, token: j.token, protocol: PROTOCOL_VERSION }, ack));
    if (!r.ok) {
      this.joined = null;
      this.events.onClosed?.(r.reason);
      return;
    }
    this.bound = true;
    this.setConnection("connected");
    // Resend what the server never received; it ignores anything it already has.
    for (const o of this.outbox) if (o.seq > r.lastSeq) this.socket.emit("command", o);
    this.outbox = [];
  }

  private onJoined(r: Ack<Joined>): Ack<Joined> {
    if (r.ok) {
      this.joined = { code: r.code, seat: r.seat, token: r.token, lastSeq: r.lastSeq };
      this.bound = true;
      this.setConnection("connected");
      // Continue numbering above anything the server has seen from this seat (e.g. after a reload).
      this.seq = Math.max(this.seq, r.lastSeq);
    }
    return r;
  }

  private setConnection(state: ConnectionState) {
    this.connection = state;
    this.events.onConnection?.(state);
  }

  private call<T = object>(emit: (ack: (r: Ack<T>) => void) => void): Promise<Ack<T>> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve({ ok: false, reason: "the server did not answer" }), 8000);
      emit((r) => {
        clearTimeout(timer);
        resolve(r);
      });
    });
  }
}
