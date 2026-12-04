import { describe, expect, it } from "vitest";
import { defineComponent, FixedClock, Rng, World } from "../src/index";

describe("Rng", () => {
  it("is reproducible from a seed and from saved state", () => {
    const a = new Rng("valdoria");
    const b = new Rng("valdoria");
    const seqA = Array.from({ length: 100 }, () => a.nextUint32());
    expect(Array.from({ length: 100 }, () => b.nextUint32())).toEqual(seqA);
    const saved = a.state();
    const x = a.int(0, 1000);
    expect(new Rng(saved).int(0, 1000)).toBe(x);
  });

  it("produces different streams for different seeds and stays in range", () => {
    expect(new Rng(1).nextUint32()).not.toBe(new Rng(2).nextUint32());
    const r = new Rng(42);
    for (let i = 0; i < 10_000; i++) {
      const v = r.int(-3, 3);
      expect(v).toBeGreaterThanOrEqual(-3);
      expect(v).toBeLessThanOrEqual(3);
      const f = r.next();
      expect(f).toBeGreaterThanOrEqual(0);
      expect(f).toBeLessThan(1);
    }
  });
});

describe("World", () => {
  const A = defineComponent<{ v: number }>("A");
  const B = defineComponent<true>("B");

  it("queries entities with all components in ascending id order", () => {
    const w = new World();
    const e1 = w.create();
    const e2 = w.create();
    const e3 = w.create();
    w.add(e3, A, { v: 3 }).add(e3, B, true);
    w.add(e1, A, { v: 1 }).add(e1, B, true);
    w.add(e2, A, { v: 2 });
    expect(w.query(A, B)).toEqual([e1, e3]);
    expect(w.query(A)).toEqual([e1, e2, e3]);
  });

  it("removes all components when an entity is destroyed", () => {
    const w = new World();
    const e = w.create();
    w.add(e, A, { v: 1 });
    w.destroy(e);
    expect(w.isAlive(e)).toBe(false);
    expect(w.query(A)).toEqual([]);
    expect(() => w.add(e, A, { v: 2 })).toThrow();
  });
});

describe("FixedClock", () => {
  it("runs whole ticks and reports interpolation alpha", () => {
    const c = new FixedClock(20);
    const ticks: number[] = [];
    const alpha = c.advance(125, (t) => ticks.push(t));
    expect(ticks).toEqual([0, 1]);
    expect(alpha).toBeCloseTo(0.5);
  });

  it("caps catch-up steps and drops the backlog", () => {
    const c = new FixedClock(20, 5);
    let n = 0;
    c.advance(10_000, () => n++);
    expect(n).toBe(5);
    n = 0;
    c.advance(0, () => n++);
    expect(n).toBe(0);
  });
});
