/**
 * The Socket.IO game server: routes connections to rooms, runs each room's clock at 20 ticks per
 * second, persists games so they survive a restart, and removes abandoned rooms.
 */
import { createServer as createHttpServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from "node:http";
import { CampaignService } from "./campaign";
import { ChronicleAudit, verifyAndNarrate, type ChronicleRequest } from "./chronicle";
import { Server, type Socket } from "socket.io";
import {
  DEFAULT_ROOM_SETTINGS,
  PROTOCOL_VERSION,
  playerNameSchema,
  roomCodeSchema,
  roomSettingsSchema,
  type Ack,
  type ClientToServer,
  type Joined,
  type ServerToClient,
} from "@aetheryon/networking";
import { newRoomCode, Room, type Peer } from "./room";
import type { RoomStore } from "./persistence";

type SocketData = { code?: string; token?: string };
type GameSocket = Socket<ClientToServer, ServerToClient, Record<string, never>, SocketData>;

export type GameServerOptions = {
  port: number;
  /** Origins allowed to connect (the web app). */
  origins: string[];
  store?: RoomStore;
  /** Rooms nobody has been connected to for this long are closed (ms). */
  abandonAfterMs?: number;
  /** Persist running games this often (ms). */
  saveEveryMs?: number;
  log?: (msg: string) => void;
  /** Where every revelation is recorded (append-only JSON lines); null disables. */
  auditFile?: string | null;
  /** Where campaigns are stored; null keeps them in memory (tests). */
  campaignDir?: string | null;
  /** The clock campaigns live by (tests move it on). */
  now?: () => number;
};

/** Largest save accepted for verification (long games carry long command logs). */
const MAX_CHRONICLE_BODY = 16 * 1024 * 1024;
/** Verifications per client address per minute. */
const CHRONICLE_RATE = 6;

const MAX_ROOMS = 200;

export class GameServer {
  readonly rooms = new Map<string, Room>();
  readonly http: HttpServer;
  readonly io: Server<ClientToServer, ServerToClient, Record<string, never>, SocketData>;
  private clock: ReturnType<typeof setInterval> | null = null;
  private started = new Map<string, { at: number; ticks: number }>();
  private lastSave = 0;
  private readonly log: (msg: string) => void;
  readonly audit: ChronicleAudit;
  readonly campaigns: CampaignService;
  private chronicleCalls = new Map<string, number[]>();
  private campaignCalls = new Map<string, number[]>();

  constructor(private readonly options: GameServerOptions) {
    this.log = options.log ?? (() => {});
    this.audit = new ChronicleAudit(options.auditFile ?? null);
    this.campaigns = new CampaignService(options.campaignDir ?? null, this.log, options.now, this.audit);
    this.http = createHttpServer((req, res) => {
      if (req.url === "/campaign" || req.url?.startsWith("/campaign/")) {
        void this.handleCampaign(req, res);
        return;
      }
      if (req.url === "/chronicle") {
        void this.handleChronicle(req, res);
        return;
      }
      if (req.url === "/health") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true, protocol: PROTOCOL_VERSION, rooms: this.rooms.size }));
        return;
      }
      res.writeHead(404).end();
    });
    this.io = new Server(this.http, {
      cors: { origin: options.origins },
      // Clients only ever send small messages (commands, checksums, lobby changes).
      maxHttpBufferSize: 64 * 1024,
      pingInterval: 5000,
      pingTimeout: 8000,
    });
    this.io.on("connection", (socket) => this.onConnection(socket));
  }

  async listen(): Promise<number> {
    if (this.options.store) {
      for (const saved of await this.options.store.loadAll()) {
        try {
          const room = new Room(saved.code, saved.settings, this.log);
          room.audit = this.audit;
          room.restore(saved, Date.now());
          this.rooms.set(room.code, room);
          this.log(`restored room ${room.code} at tick ${room.session?.tick ?? 0}`);
        } catch (e) {
          this.log(`could not restore room ${saved.code}: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
    }
    await new Promise<void>((resolve) => this.http.listen(this.options.port, resolve));
    this.clock = setInterval(() => this.runClocks(), 10);
    const address = this.http.address();
    return typeof address === "object" && address ? address.port : this.options.port;
  }

  async close() {
    if (this.clock) clearInterval(this.clock);
    await this.saveAll();
    await new Promise<void>((resolve) => this.io.close(() => resolve()));
  }

  // ───────────── Clock ─────────────

  /** Drift-free scheduling: each running room catches up to wall time (bounded per call). */
  private runClocks() {
    const now = Date.now();
    for (const room of this.rooms.values()) {
      if (!room.running) {
        this.started.delete(room.code);
        continue;
      }
      let c = this.started.get(room.code);
      if (!c) this.started.set(room.code, (c = { at: now, ticks: 0 }));
      const due = Math.floor(((now - c.at) * room.ticksPerSecond) / 1000);
      let steps = 0;
      while (c.ticks < due && steps < 5) {
        room.tick();
        c.ticks++;
        steps++;
      }
      // Too far behind (server stall): drop the backlog instead of fast-forwarding everyone.
      if (due - c.ticks > room.ticksPerSecond) this.started.set(room.code, { at: now, ticks: 0 });
    }
    this.sweep(now);
    if (this.options.store && now - this.lastSave >= (this.options.saveEveryMs ?? 30_000)) {
      this.lastSave = now;
      void this.saveAll();
    }
  }

  private sweep(now: number) {
    const limit = this.options.abandonAfterMs ?? 30 * 60_000;
    for (const room of this.rooms.values()) {
      const lobbyEmpty = room.phase === "lobby" && room.seats.length === 0;
      if (lobbyEmpty || (room.emptySince !== null && now - room.emptySince > limit)) {
        this.rooms.delete(room.code);
        this.started.delete(room.code);
        void this.options.store?.remove(room.code);
        this.log(`closed room ${room.code}`);
      }
    }
  }

  async saveAll() {
    const store = this.options.store;
    if (!store) return;
    for (const room of this.rooms.values()) {
      if (room.phase === "lobby") continue;
      try {
        await store.save(room);
      } catch (e) {
        this.log(`could not save room ${room.code}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }

  // ───────────── Chronicle (single-player discoveries) ─────────────

  /**
   * POST /chronicle { save, kind, site }: replays the saved game to verify the discovery, then
   * narrates it. Single-player games run in the browser, so this is how their discoveries are told.
   */
  private async handleChronicle(req: IncomingMessage, res: ServerResponse) {
    const origin = req.headers.origin;
    const allowed = typeof origin === "string" && this.options.origins.includes(origin);
    const headers: Record<string, string> = { "content-type": "application/json", vary: "origin" };
    if (allowed) Object.assign(headers, { "access-control-allow-origin": origin, "access-control-allow-methods": "POST", "access-control-allow-headers": "content-type" });
    const reply = (status: number, body: unknown) => {
      res.writeHead(status, headers);
      res.end(JSON.stringify(body));
    };
    if (req.method === "OPTIONS") return void (res.writeHead(allowed ? 204 : 403, headers), res.end());
    if (req.method !== "POST") return reply(405, { ok: false, reason: "use POST" });
    if (!allowed) return reply(403, { ok: false, reason: "origin not allowed" });

    const ip = req.socket.remoteAddress ?? "?";
    const now = Date.now();
    const calls = (this.chronicleCalls.get(ip) ?? []).filter((t) => now - t < 60_000);
    if (calls.length >= CHRONICLE_RATE) return reply(429, { ok: false, reason: "the chroniclers are busy; try again in a minute" });
    calls.push(now);
    this.chronicleCalls.set(ip, calls);

    let body: unknown;
    try {
      body = JSON.parse(await readBody(req, MAX_CHRONICLE_BODY));
    } catch (e) {
      return reply(400, { ok: false, reason: e instanceof Error && e.message === "too large" ? "the save is too large" : "unreadable request" });
    }
    const b = body as Partial<ChronicleRequest> | null;
    const result = await verifyAndNarrate({ save: b?.save, kind: b?.kind as ChronicleRequest["kind"], site: Number(b?.site) });
    if (!result.ok) return reply(422, result);
    await this.audit.record({ source: "save", kind: result.chronicle.kind, site: result.chronicle.site, player: result.player });
    reply(200, { ok: true, chronicle: result.chronicle });
  }

  // ───────────── Campaigns ─────────────

  /**
   * POST /campaign { seed, worldVersion, territory, identity } founds an empire (verified against
   * the server's own planet); POST /campaign/:id/act { type: invade | policy | troops | season | appoint | dismiss | orders | auto-appoint | depot | harbour, … } applies a campaign action
   * (the server rolls the dice); GET and DELETE /campaign/:id with the x-campaign-token header read
   * or abandon it.
   */
  private async handleCampaign(req: IncomingMessage, res: ServerResponse) {
    const origin = req.headers.origin;
    const allowed = typeof origin === "string" && this.options.origins.includes(origin);
    const headers: Record<string, string> = { "content-type": "application/json", vary: "origin" };
    if (allowed)
      Object.assign(headers, {
        "access-control-allow-origin": origin,
        "access-control-allow-methods": "GET, POST, PUT, DELETE",
        "access-control-allow-headers": "content-type, x-campaign-token",
      });
    const reply = (status: number, body: unknown) => {
      res.writeHead(status, headers);
      res.end(JSON.stringify(body));
    };
    if (req.method === "OPTIONS") return void (res.writeHead(allowed ? 204 : 403, headers), res.end());
    if (!allowed) return reply(403, { ok: false, reason: "origin not allowed" });
    const [id, sub, place] = req.url!.slice("/campaign/".length).split("/");
    // /campaign/:id/settlement/:territory addresses one of the empire's settlements (the capital without it).
    const at = place !== undefined && /^\d+$/.test(place) ? Number(place) : undefined;
    if (place !== undefined && at === undefined) return reply(404, { ok: false, reason: "not found" });
    const token = req.headers["x-campaign-token"];
    try {
      if (sub === "settlement") {
        if (typeof token !== "string" || !id) return reply(401, { ok: false, reason: "campaign token required" });
        if (req.method === "GET") {
          const r = await this.campaigns.loadSettlement(id, token, at);
          return reply(r.ok ? 200 : r.status, r);
        }
        if (req.method === "PUT") {
          const r = await this.campaigns.saveSettlement(id, token, JSON.parse(await readBody(req, MAX_CHRONICLE_BODY)), at);
          return reply(r.ok ? 200 : r.status, r);
        }
        if (req.method === "DELETE") return reply((await this.campaigns.resetSettlement(id, token, at)) ? 200 : 404, { ok: true });
        return reply(405, { ok: false, reason: "method not allowed" });
      }
      if (sub === "act") {
        if (typeof token !== "string" || !id) return reply(401, { ok: false, reason: "campaign token required" });
        if (req.method !== "POST") return reply(405, { ok: false, reason: "method not allowed" });
        const r = await this.campaigns.act(id, token, (JSON.parse(await readBody(req, 4 * 1024)) ?? {}) as Record<string, unknown>);
        return reply(r.ok ? 200 : r.status, r);
      }
      if (sub !== undefined) return reply(404, { ok: false, reason: "not found" });
      if (req.method === "POST" && req.url === "/campaign") {
        const ip = req.socket.remoteAddress ?? "?";
        const now = Date.now();
        const calls = (this.campaignCalls.get(ip) ?? []).filter((t) => now - t < 60_000);
        if (calls.length >= 10) return reply(429, { ok: false, reasons: ["too many foundings; wait a minute"] });
        calls.push(now);
        this.campaignCalls.set(ip, calls);
        const body = JSON.parse(await readBody(req, 64 * 1024)) as Record<string, unknown>;
        const r = await this.campaigns.found(body ?? {});
        return reply(r.ok ? 201 : 422, r);
      }
      if (typeof token !== "string" || !id) return reply(401, { ok: false, reason: "campaign token required" });
      if (req.method === "GET") {
        const r = await this.campaigns.get(id, token);
        return reply(r.ok ? 200 : r.status, r);
      }
      if (req.method === "DELETE") return reply((await this.campaigns.abandon(id, token)) ? 200 : 404, { ok: true });
      reply(405, { ok: false, reason: "method not allowed" });
    } catch (e) {
      reply(400, { ok: false, reasons: [e instanceof Error && e.message === "too large" ? "request too large" : "unreadable request"] });
    }
  }

  // ───────────── Connections ─────────────

  private onConnection(socket: GameSocket) {
    const peer: Peer = { send: (event, ...args) => void socket.emit(event, ...args) };
    const seat = () => {
      const room = socket.data.code ? this.rooms.get(socket.data.code) : undefined;
      const index = room ? room.seats.findIndex((s) => s.token === socket.data.token) : -1;
      return room && index >= 0 ? { room, index } : null;
    };
    const bind = (room: Room, r: Ack<Joined>) => {
      if (r.ok) {
        const previous = seat();
        if (previous && previous.room !== room) previous.room.leave(previous.index, Date.now());
        socket.data.code = room.code;
        socket.data.token = r.token;
      }
      return r;
    };
    const versionOk = (protocol: unknown, ack: (r: Ack<Joined>) => void) => {
      if (protocol === PROTOCOL_VERSION) return true;
      ack({ ok: false, reason: "your game client is out of date; reload the page" });
      return false;
    };
    const safeAck = <T>(ack: unknown): ((r: T) => void) => (typeof ack === "function" ? (ack as (r: T) => void) : () => {});

    socket.on("create-room", (msg, rawAck) => {
      const ack = safeAck<Ack<Joined>>(rawAck);
      if (!versionOk(msg?.protocol, ack)) return;
      const name = playerNameSchema.safeParse(msg?.name);
      if (!name.success) return ack({ ok: false, reason: name.error.issues[0]!.message });
      const settings = roomSettingsSchema.safeParse(msg?.settings ?? DEFAULT_ROOM_SETTINGS);
      if (!settings.success) return ack({ ok: false, reason: "invalid game settings" });
      if (this.rooms.size >= MAX_ROOMS) return ack({ ok: false, reason: "the server is full; try again later" });
      let code = newRoomCode();
      while (this.rooms.has(code)) code = newRoomCode();
      const room = new Room(code, settings.data, this.log);
      room.audit = this.audit;
      this.rooms.set(code, room);
      this.log(`room ${code} created`);
      ack(bind(room, room.join(peer, name.data, String(msg.kingdom), Date.now())));
    });

    socket.on("join-room", (msg, rawAck) => {
      const ack = safeAck<Ack<Joined>>(rawAck);
      if (!versionOk(msg?.protocol, ack)) return;
      const code = roomCodeSchema.safeParse(msg?.code);
      const name = playerNameSchema.safeParse(msg?.name);
      if (!code.success) return ack({ ok: false, reason: code.error.issues[0]!.message });
      if (!name.success) return ack({ ok: false, reason: name.error.issues[0]!.message });
      const room = this.rooms.get(code.data);
      if (!room) return ack({ ok: false, reason: `no game with code ${code.data}` });
      ack(bind(room, room.join(peer, name.data, String(msg.kingdom), Date.now())));
    });

    socket.on("rejoin", (msg, rawAck) => {
      const ack = safeAck<Ack<Joined>>(rawAck);
      if (!versionOk(msg?.protocol, ack)) return;
      const code = roomCodeSchema.safeParse(msg?.code);
      const room = code.success ? this.rooms.get(code.data) : undefined;
      if (!room || typeof msg.token !== "string") return ack({ ok: false, reason: "that game is no longer running" });
      ack(bind(room, room.rejoin(peer, msg.token)));
    });

    socket.on("update-seat", (msg) => {
      const s = seat();
      if (s && msg && typeof msg === "object") s.room.updateSeat(s.index, msg);
    });
    socket.on("update-settings", (msg, rawAck) => {
      const ack = safeAck<Ack>(rawAck);
      const s = seat();
      ack(s ? s.room.updateSettings(s.index, msg) : { ok: false, reason: "not in a room" });
    });
    socket.on("start-game", (rawAck) => {
      const ack = safeAck<Ack>(rawAck);
      const s = seat();
      ack(s ? s.room.start(s.index) : { ok: false, reason: "not in a room" });
    });
    socket.on("command", (msg) => {
      const s = seat();
      if (s) s.room.receiveCommand(s.index, msg, Date.now());
    });
    socket.on("checksum", (msg) => {
      const s = seat();
      if (s) s.room.receiveChecksum(s.index, msg?.tick, msg?.checksum);
    });
    socket.on("request-snapshot", () => {
      const s = seat();
      if (s) s.room.requestSnapshot(s.index);
    });
    socket.on("leave", () => {
      const s = seat();
      if (s) s.room.leave(s.index, Date.now());
      socket.data = {};
    });
    socket.on("disconnect", () => {
      const s = seat();
      // Only if this socket still owns the seat (not replaced by a newer connection).
      if (s && s.room.seats[s.index]!.peer && socket.connected === false) {
        const owner = s.room.seats[s.index]!;
        if (owner.peer === peer) s.room.disconnect(s.index, Date.now());
      }
    });
  }
}

function readBody(req: IncomingMessage, limit: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > limit) {
        reject(new Error("too large"));
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}
