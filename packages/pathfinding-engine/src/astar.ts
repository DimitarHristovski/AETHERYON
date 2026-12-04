/**
 * Grid A* for ground units. Costs are integers (10 = normal tile); 0 means blocked.
 * Buffers are reused between searches and reset with a generation stamp, so a search allocates
 * only its result path.
 */
export type CostGrid = {
  width: number;
  height: number;
  /** Cost to enter (x, y): 0 = blocked, 10 = normal, higher = slower. */
  cost(x: number, y: number): number;
};

export type Goal = {
  /** Any tile for which this returns true ends the search. */
  reached(x: number, y: number): boolean;
  /** Point the heuristic aims at (e.g. the target's centre). */
  hx: number;
  hy: number;
};

export type PathResult = { path: [number, number][]; cost: number; expanded: number } | null;

const DIRS = [
  [0, -1, 10],
  [1, 0, 10],
  [0, 1, 10],
  [-1, 0, 10],
  [1, -1, 14],
  [1, 1, 14],
  [-1, 1, 14],
  [-1, -1, 14],
] as const;

export class Pathfinder {
  private g: Int32Array;
  private parent: Int32Array;
  private stamp: Uint32Array;
  private closed: Uint32Array;
  private generation = 0;
  private heapIdx: Int32Array;
  private heapF: Int32Array;
  private heapSize = 0;

  constructor(private readonly grid: CostGrid) {
    const n = grid.width * grid.height;
    this.g = new Int32Array(n);
    this.parent = new Int32Array(n);
    this.stamp = new Uint32Array(n);
    this.closed = new Uint32Array(n);
    this.heapIdx = new Int32Array(n * 2);
    this.heapF = new Int32Array(n * 2);
  }

  /**
   * Finds a path from (sx, sy) to the first tile satisfying `goal`. The start tile may be blocked
   * (a unit standing inside a just-placed footprint can still walk out). `maxExpanded` bounds the
   * work per search; `null` means no path within the budget.
   */
  find(sx: number, sy: number, goal: Goal, maxExpanded = 40_000): PathResult {
    const { width: W, height: H } = this.grid;
    if (sx < 0 || sy < 0 || sx >= W || sy >= H) return null;
    if (++this.generation === 0xffffffff) {
      this.stamp.fill(0);
      this.closed.fill(0);
      this.generation = 1;
    }
    const gen = this.generation;
    this.heapSize = 0;
    const start = sy * W + sx;
    this.stamp[start] = gen;
    this.g[start] = 0;
    this.parent[start] = -1;
    this.push(start, this.h(sx, sy, goal));
    let expanded = 0;

    while (this.heapSize > 0) {
      const cur = this.pop();
      if (this.closed[cur] === gen) continue;
      this.closed[cur] = gen;
      const cx = cur % W;
      const cy = (cur / W) | 0;
      if (goal.reached(cx, cy)) return { path: this.build(cur), cost: this.g[cur]!, expanded };
      if (++expanded > maxExpanded) return null;

      for (const [dx, dy, step] of DIRS) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const c = this.grid.cost(nx, ny);
        if (c === 0) continue;
        // No corner cutting: a diagonal step needs both orthogonal neighbours open.
        if (dx !== 0 && dy !== 0 && (this.grid.cost(cx + dx, cy) === 0 || this.grid.cost(cx, cy + dy) === 0)) continue;
        const ni = ny * W + nx;
        if (this.closed[ni] === gen) continue;
        // Integer costs: step (10/14) × terrain cost (10 = normal) → 100 per normal orthogonal tile.
        const ng = this.g[cur]! + step * c;
        if (this.stamp[ni] !== gen || ng < this.g[ni]!) {
          this.stamp[ni] = gen;
          this.g[ni] = ng;
          this.parent[ni] = cur;
          this.push(ni, ng + this.h(nx, ny, goal));
        }
      }
    }
    return null;
  }

  /** Octile distance at normal terrain cost, in the same ×100 units as g (admissible: cost ≥ 10). */
  private h(x: number, y: number, goal: Goal): number {
    const dx = Math.abs(x - goal.hx);
    const dy = Math.abs(y - goal.hy);
    return Math.round(100 * (dx + dy) - 60 * Math.min(dx, dy));
  }

  private build(end: number): [number, number][] {
    const W = this.grid.width;
    const out: [number, number][] = [];
    for (let i = end; i !== -1; i = this.parent[i]!) out.push([i % W, (i / W) | 0]);
    return out.reverse();
  }

  // Binary min-heap on f; ties broken by insertion-independent index order for determinism.
  private push(idx: number, f: number) {
    let i = this.heapSize++;
    this.heapIdx[i] = idx;
    this.heapF[i] = f;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.less(i, p)) {
        this.swap(i, p);
        i = p;
      } else break;
    }
  }

  private pop(): number {
    const top = this.heapIdx[0]!;
    const last = --this.heapSize;
    this.heapIdx[0] = this.heapIdx[last]!;
    this.heapF[0] = this.heapF[last]!;
    let i = 0;
    for (;;) {
      const l = 2 * i + 1;
      const r = l + 1;
      let m = i;
      if (l < this.heapSize && this.less(l, m)) m = l;
      if (r < this.heapSize && this.less(r, m)) m = r;
      if (m === i) break;
      this.swap(i, m);
      i = m;
    }
    return top;
  }

  private less(a: number, b: number) {
    const fa = this.heapF[a]!;
    const fb = this.heapF[b]!;
    return fa < fb || (fa === fb && this.heapIdx[a]! < this.heapIdx[b]!);
  }

  private swap(a: number, b: number) {
    const ti = this.heapIdx[a]!;
    const tf = this.heapF[a]!;
    this.heapIdx[a] = this.heapIdx[b]!;
    this.heapF[a] = this.heapF[b]!;
    this.heapIdx[b] = ti;
    this.heapF[b] = tf;
  }
}

/** Goal: any walkable tile touching (8-neighbourhood) a rectangle, e.g. a building footprint. */
export function adjacentToRect(x: number, y: number, w: number, h: number): Goal {
  return {
    reached: (tx, ty) =>
      tx >= x - 1 && tx <= x + w && ty >= y - 1 && ty <= y + h && !(tx >= x && tx < x + w && ty >= y && ty < y + h),
    hx: x + (w - 1) / 2,
    hy: y + (h - 1) / 2,
  };
}

export function atTile(x: number, y: number): Goal {
  return { reached: (tx, ty) => tx === x && ty === y, hx: x, hy: y };
}
