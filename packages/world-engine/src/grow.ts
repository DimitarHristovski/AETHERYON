/**
 * Region growth on the planet grid: a multi-source Dijkstra in which every seed spreads at a cost
 * set by the land it crosses. Mountains, rivers and sea are expensive, so borders settle along
 * them, as real borders do. Labels can be confined to a parent region (provinces inside their
 * kingdom, territories inside their province), and each label has its own strength so that some
 * realms grow far larger than others.
 */

export type Grid = { width: number; height: number };

/** Binary min-heap of cell indices keyed by a cost array. */
class Heap {
  private items: Int32Array;
  private keys: Float64Array;
  size = 0;
  constructor(capacity: number) {
    this.items = new Int32Array(capacity);
    this.keys = new Float64Array(capacity);
  }
  push(item: number, key: number) {
    if (this.size === this.items.length) {
      const items = new Int32Array(this.items.length * 2);
      items.set(this.items);
      const keys = new Float64Array(this.keys.length * 2);
      keys.set(this.keys);
      this.items = items;
      this.keys = keys;
    }
    let i = this.size++;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.keys[parent]! <= key) break;
      this.items[i] = this.items[parent]!;
      this.keys[i] = this.keys[parent]!;
      i = parent;
    }
    this.items[i] = item;
    this.keys[i] = key;
  }
  /** Removes the minimum; returns [item, key]. */
  pop(out: { item: number; key: number }) {
    out.item = this.items[0]!;
    out.key = this.keys[0]!;
    const lastItem = this.items[--this.size]!;
    const lastKey = this.keys[this.size]!;
    let i = 0;
    for (;;) {
      const l = 2 * i + 1;
      if (l >= this.size) break;
      const r = l + 1;
      const c = r < this.size && this.keys[r]! < this.keys[l]! ? r : l;
      if (this.keys[c]! >= lastKey) break;
      this.items[i] = this.items[c]!;
      this.keys[i] = this.keys[c]!;
      i = c;
    }
    this.items[i] = lastItem;
    this.keys[i] = lastKey;
  }
}

export type GrowOptions = {
  grid: Grid;
  /** Seed cell of each label (label = index). */
  seeds: number[];
  /** Cost of entering each cell; Infinity = impassable. */
  stepCost: (cell: number) => number;
  /** Multiplier per label (smaller = spreads further). */
  labelFactor?: (label: number) => number;
  /** Parent region of each cell, and of each label (labels may only claim cells of their parent). */
  parentOfCell?: Int32Array | Uint16Array;
  parentOfLabel?: number[];
  /** Cells that may be crossed but never claimed (sea between islands). */
  claimable: (cell: number) => boolean;
};

/** Returns the label of each cell (−1 = unclaimed). */
export function grow(o: GrowOptions): Int32Array {
  const { width, height } = o.grid;
  const n = width * height;
  const label = new Int32Array(n).fill(-1);
  // 64-bit costs: with 32-bit storage a cell could be "improved" to the same rounded cost again
  // and again, and the duplicate expansions cascade along every equal-cost front.
  const cost = new Float64Array(n).fill(Infinity);
  const heap = new Heap(1 << 16);
  o.seeds.forEach((cell, l) => {
    if (cell < 0) return;
    cost[cell] = 0;
    label[cell] = l;
    heap.push(cell, 0);
  });
  const out = { item: 0, key: 0 };
  while (heap.size > 0) {
    heap.pop(out);
    const cell = out.item;
    if (out.key > cost[cell]!) continue;
    const l = label[cell]!;
    const factor = o.labelFactor ? o.labelFactor(l) : 1;
    const parent = o.parentOfLabel ? o.parentOfLabel[l]! : -1;
    const x = cell % width;
    const y = (cell - x) / width;
    for (let k = 0; k < 4; k++) {
      let nx = x;
      let ny = y;
      if (k === 0) nx = x === width - 1 ? 0 : x + 1;
      else if (k === 1) nx = x === 0 ? width - 1 : x - 1;
      else if (k === 2) ny = y + 1;
      else ny = y - 1;
      if (ny < 0 || ny >= height) continue;
      const next = ny * width + nx;
      if (o.parentOfCell && o.claimable(next) && o.parentOfCell[next] !== parent) continue;
      const step = o.stepCost(next);
      if (!Number.isFinite(step)) continue;
      const c = out.key + step * factor;
      if (c < cost[next]!) {
        cost[next] = c;
        label[next] = l;
        heap.push(next, c);
      }
    }
  }
  // Crossing cells carry labels during growth only.
  for (let i = 0; i < n; i++) if (!o.claimable(i)) label[i] = -1;
  return label;
}

/** Distance in cells between two cells on a planet that wraps east–west. */
export function cellDistance(grid: Grid, a: number, b: number): number {
  const ax = a % grid.width;
  const ay = (a - ax) / grid.width;
  const bx = b % grid.width;
  const by = (b - bx) / grid.width;
  let dx = Math.abs(ax - bx);
  if (dx > grid.width / 2) dx = grid.width - dx;
  return Math.hypot(dx, ay - by);
}
