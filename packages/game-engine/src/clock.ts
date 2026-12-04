/**
 * Fixed-timestep accumulator. Simulation advances in whole ticks; rendering interpolates with `alpha`.
 */
export class FixedClock {
  readonly stepMs: number;
  private accumulator = 0;
  tick = 0;

  constructor(
    readonly ticksPerSecond = 20,
    /** Upper bound on catch-up steps per frame (prevents the spiral of death). */
    readonly maxStepsPerFrame = 5,
  ) {
    if (ticksPerSecond < 1 || ticksPerSecond > 60) throw new RangeError("ticksPerSecond must be 1–60");
    this.stepMs = 1000 / ticksPerSecond;
  }

  /** Feed elapsed wall time; calls `step` once per due tick. Returns interpolation alpha in [0,1). */
  advance(elapsedMs: number, step: (tick: number) => void): number {
    this.accumulator += Math.max(0, elapsedMs);
    let steps = 0;
    while (this.accumulator >= this.stepMs && steps < this.maxStepsPerFrame) {
      step(this.tick);
      this.tick++;
      this.accumulator -= this.stepMs;
      steps++;
    }
    if (steps === this.maxStepsPerFrame && this.accumulator >= this.stepMs) {
      this.accumulator = 0; // drop backlog rather than freeze
    }
    return this.accumulator / this.stepMs;
  }
}
