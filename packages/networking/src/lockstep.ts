/**
 * The client half of lockstep: holds the local copy of the game, applies the server's tick
 * batches in order at the server's pace, rebuilds the game from snapshots (join, reconnect,
 * resync) a slice at a time, and reports checksums. Transport-free, so it is unit-testable and
 * reusable by bots or a headless spectator.
 */
import { GameSession, type Command } from "@aetheryon/simulation";
import { CHECKSUM_INTERVAL, type Snapshot, type TickBatch } from "./protocol";

/** Ticks replayed per `pump` while rebuilding from a snapshot (keeps frames responsive). */
const REPLAY_SLICE = 1500;
/** Buffered ticks beyond which the client fast-forwards to catch up with the server. */
const MAX_LAG = 3;
/** Most ticks applied in one frame when catching up. */
const MAX_CATCH_UP = 40;

export type LockstepStatus = "waiting" | "syncing" | "playing";

export type LockstepEvents = {
  /** A new game object exists (first snapshot or resync); views must rebind to it. */
  onSession?: (session: GameSession, seat: number) => void;
  /** Report a checksum to the server. */
  onChecksum?: (tick: number, checksum: string) => void;
  /** A batch arrived out of order: ask the server for a fresh snapshot. */
  onGap?: (expected: number, got: number) => void;
};

export class LockstepClient {
  session: GameSession | null = null;
  seat = -1;
  status: LockstepStatus = "waiting";
  /** Rebuild progress (0–1) while syncing. */
  progress = 0;
  private building: { session: GameSession; snapshot: Snapshot } | null = null;
  private pending: TickBatch[] = [];
  private accumulator = 0;

  constructor(private readonly events: LockstepEvents = {}) {}

  /** Next tick the local game expects a batch for. */
  get nextTick() {
    return this.building ? this.building.snapshot.tick : (this.session?.tick ?? 0);
  }

  /** Ticks received but not yet applied (how far behind the server this client is). */
  get lag() {
    return this.pending.length;
  }

  receiveSnapshot(snapshot: Snapshot) {
    this.building = { session: new GameSession({ ...snapshot.setup, ticksPerSecond: snapshot.ticksPerSecond }), snapshot };
    this.seat = snapshot.seat;
    this.status = "syncing";
    this.progress = 0;
    // Batches for ticks the snapshot already covers are dropped; later ones wait for the rebuild.
    this.pending = this.pending.filter((b) => b.t >= snapshot.tick);
  }

  receiveTick(batch: TickBatch) {
    const last = this.pending.length ? this.pending[this.pending.length - 1]!.t : this.nextTick - 1;
    if (batch.t <= last) return; // duplicate
    if (this.status !== "waiting" && batch.t !== last + 1) {
      this.events.onGap?.(last + 1, batch.t);
      return;
    }
    this.pending.push(batch);
  }

  /**
   * Called every frame. Rebuilds from a snapshot when one is pending, otherwise applies due
   * batches at the game's tick rate (faster when behind). `beforeStep` runs before each applied
   * tick (renderers record positions for interpolation). Returns the interpolation alpha.
   */
  pump(elapsedMs: number, beforeStep?: () => void): number {
    if (this.building) {
      const { session, snapshot } = this.building;
      const done = session.replayTo(snapshot.log, snapshot.tick, REPLAY_SLICE);
      this.progress = snapshot.tick === 0 ? 1 : session.tick / snapshot.tick;
      if (!done) return 0;
      this.building = null;
      this.session = session;
      this.status = "playing";
      this.accumulator = 0;
      this.events.onSession?.(session, this.seat);
      return 0;
    }
    const s = this.session;
    if (!s) return 0;
    const stepMs = 1000 / s.ticksPerSecond;
    this.accumulator += Math.max(0, elapsedMs);
    let due = Math.floor(this.accumulator / stepMs);
    if (this.pending.length > MAX_LAG) due = Math.max(due, this.pending.length - 1);
    due = Math.min(due, this.pending.length, MAX_CATCH_UP);
    for (let i = 0; i < due; i++) this.apply(this.pending.shift()!, beforeStep);
    // Never bank time while starved of batches: the server sets the pace.
    this.accumulator = this.pending.length === 0 ? Math.min(this.accumulator - due * stepMs, stepMs) : this.accumulator - due * stepMs;
    this.accumulator = Math.max(0, this.accumulator);
    return Math.min(1, this.accumulator / stepMs);
  }

  /** Applies every buffered batch at once (tests, headless clients). */
  drain() {
    while (this.building) this.pump(0);
    while (this.pending.length) this.apply(this.pending.shift()!);
  }

  private apply(batch: TickBatch, beforeStep?: () => void) {
    const s = this.session!;
    if (batch.t !== s.tick) {
      this.events.onGap?.(s.tick, batch.t);
      this.pending = [];
      return;
    }
    beforeStep?.();
    s.advance(batch.c as Command[]);
    if (s.tick % CHECKSUM_INTERVAL === 0) this.events.onChecksum?.(s.tick, s.checksum());
  }
}
