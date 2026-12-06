/**
 * The globe's land in tiles, like a digital map: a cube-sphere whose six faces are quadtrees of
 * terrain tiles that split as the camera comes near, down to tiles under a kilometre across with
 * vertices a couple of dozen metres apart.
 *
 * Every tile samples one terrain model, so the levels agree: the world's own elevation (land
 * heights and the coast), plus ridged mountains and rolling hills that grow sharper the closer you
 * look, and valleys carved along the world's rivers. Relief is exaggerated from orbit (as relief
 * maps are) and eases to nearly true scale near the ground. Pure geometry: no WebGL is needed.
 */
import * as THREE from "three";

/** Kilometres per world cell and the planet's radius follow from the world's size. */
export type TerrainSource = {
  width: number;
  height: number;
  /** Land elevation per cell, 1–255 (0 = sea). */
  relief: Uint8Array;
  /** Per cell RGBA; the alpha channel marks rivers. */
  realm: Uint8Array;
  radiusKm: number;
};

/** Highest land, in metres, for a relief of 255. */
const PEAK_M = 7800;
/** Segments along a tile's edge. */
export const TILE_SEGMENTS = 32;
/** Deepest level of the quadtree (about 0.7 km tiles on a planet of Aetheryon's size). */
export const MAX_LEVEL = 16;

// ───────────── Noise ─────────────

function hash3(x: number, y: number, z: number) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(z | 0, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function vnoise(x: number, y: number, z: number) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const fx = x - xi;
  const fy = y - yi;
  const fz = z - zi;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const w = fz * fz * (3 - 2 * fz);
  const l = (a: number, b: number, t: number) => a + (b - a) * t;
  return l(
    l(l(hash3(xi, yi, zi), hash3(xi + 1, yi, zi), u), l(hash3(xi, yi + 1, zi), hash3(xi + 1, yi + 1, zi), u), v),
    l(l(hash3(xi, yi, zi + 1), hash3(xi + 1, yi, zi + 1), u), l(hash3(xi, yi + 1, zi + 1), hash3(xi + 1, yi + 1, zi + 1), u), v),
    w,
  );
}

// ───────────── The terrain model ─────────────

export class TerrainModel {
  readonly radiusM: number;
  constructor(readonly src: TerrainSource) {
    this.radiusM = src.radiusKm * 1000;
  }

  /** Cell coordinates of a unit direction. */
  cellOf(d: THREE.Vector3) {
    const lat = Math.asin(THREE.MathUtils.clamp(d.y, -1, 1));
    const lon = Math.atan2(d.x, d.z);
    return { x: (lon / (Math.PI * 2) + 0.5) * this.src.width, y: (0.5 - lat / Math.PI) * this.src.height };
  }

  /** Bilinear sample of a per-cell value (land elevation in metres, the sea well below zero). */
  private base(cx: number, cy: number) {
    const W = this.src.width;
    const H = this.src.height;
    const x = cx - 0.5;
    const y = THREE.MathUtils.clamp(cy - 0.5, 0, H - 1.001);
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const fx = x - x0;
    const fy = y - y0;
    const at = (xx: number, yy: number) => {
      const i = Math.min(H - 1, yy) * W + (((xx % W) + W) % W);
      const r = this.src.relief[i]!;
      return r === 0 ? -900 : 20 + Math.pow(r / 255, 1.6) * PEAK_M;
    };
    const river = (xx: number, yy: number) => (this.src.realm[(Math.min(H - 1, yy) * W + (((xx % W) + W) % W)) * 4 + 3]! > 0 ? 1 : 0);
    const l = (a: number, b: number, t: number) => a + (b - a) * t;
    return {
      h: l(l(at(x0, y0), at(x0 + 1, y0), fx), l(at(x0, y0 + 1), at(x0 + 1, y0 + 1), fx), fy),
      river: l(l(river(x0, y0), river(x0 + 1, y0), fx), l(river(x0, y0 + 1), river(x0 + 1, y0 + 1), fx), fy),
    };
  }

  /**
   * Height in metres above sea level of a unit direction (below zero: under the sea). Detail finer
   * than `finestKm` (half the spacing of the vertices that will show it) is left out.
   */
  heightM(d: THREE.Vector3, finestKm = 0): number {
    const c = this.cellOf(d);
    const { h, river } = this.base(c.x, c.y);
    if (h <= 0) return h;
    // Detail on the sphere, in kilometres: ridged ranges where the land is high, rolling hills
    // everywhere, finer and finer roughness down to a couple of hundred metres.
    const km = this.radiusM / 1000;
    const px = d.x * km;
    const py = d.y * km;
    const pz = d.z * km;
    const mountain = THREE.MathUtils.smoothstep(h, 600, 3500);
    let detail = 0;
    let amp = 1;
    let freq = 1 / 180;
    for (let o = 0; o < 10; o++) {
      if (1 / freq < finestKm) break;
      const n = vnoise(px * freq + o * 17.1, py * freq - o * 9.3, pz * freq + o * 3.7);
      const ridge = 1 - Math.abs(n * 2 - 1);
      detail += amp * ((ridge * ridge - 0.35) * (220 + mountain * 2400) + (n - 0.5) * 140);
      amp *= 0.5;
      freq *= 2.03;
    }
    // Rivers cut valleys; near the coast the land eases down to the shore.
    const carved = h + detail * Math.min(1, h / 300) - river * 260;
    return Math.max(2, carved);
  }
}

// ───────────── The cube-sphere quadtree ─────────────

const FACES: { n: THREE.Vector3; u: THREE.Vector3; v: THREE.Vector3 }[] = [
  { n: new THREE.Vector3(1, 0, 0), u: new THREE.Vector3(0, 0, -1), v: new THREE.Vector3(0, 1, 0) },
  { n: new THREE.Vector3(-1, 0, 0), u: new THREE.Vector3(0, 0, 1), v: new THREE.Vector3(0, 1, 0) },
  { n: new THREE.Vector3(0, 1, 0), u: new THREE.Vector3(1, 0, 0), v: new THREE.Vector3(0, 0, -1) },
  { n: new THREE.Vector3(0, -1, 0), u: new THREE.Vector3(1, 0, 0), v: new THREE.Vector3(0, 0, 1) },
  { n: new THREE.Vector3(0, 0, 1), u: new THREE.Vector3(1, 0, 0), v: new THREE.Vector3(0, 1, 0) },
  { n: new THREE.Vector3(0, 0, -1), u: new THREE.Vector3(-1, 0, 0), v: new THREE.Vector3(0, 1, 0) },
];

/** Unit direction of a point (s, t in −1…1) on a cube face (spherified for even tiles). */
export function faceDir(face: number, s: number, t: number, out = new THREE.Vector3()): THREE.Vector3 {
  const f = FACES[face]!;
  out.copy(f.n).addScaledVector(f.u, s).addScaledVector(f.v, t);
  // Spherified cube: tiles of nearly equal size everywhere on the globe.
  const x = out.x;
  const y = out.y;
  const z = out.z;
  out.set(x * Math.sqrt(1 - (y * y) / 2 - (z * z) / 2 + (y * y * z * z) / 3), y * Math.sqrt(1 - (z * z) / 2 - (x * x) / 2 + (z * z * x * x) / 3), z * Math.sqrt(1 - (x * x) / 2 - (y * y) / 2 + (x * x * y * y) / 3));
  return out.normalize();
}

/** Relief exaggeration by depth: ×40 from orbit, easing to ×1.5 near the ground. */
export function exaggeration(level: number) {
  return THREE.MathUtils.lerp(40, 1.5, THREE.MathUtils.smoothstep(level, 2, 13));
}

export class TileNode {
  children: TileNode[] | null = null;
  mesh: THREE.Mesh | null = null;
  /** Centre on the sea-level sphere (globe units) and the tile's angular half-size. */
  readonly centre: THREE.Vector3;
  readonly radius: number;
  lastUsed = 0;
  queued = false;
  constructor(
    readonly face: number,
    readonly level: number,
    readonly i: number,
    readonly j: number,
  ) {
    const n = 1 << level;
    const size = 2 / n;
    const s = -1 + (i + 0.5) * size;
    const t = -1 + (j + 0.5) * size;
    this.centre = faceDir(face, s, t);
    const corner = faceDir(face, -1 + i * size, -1 + j * size);
    this.radius = this.centre.distanceTo(corner);
  }

  get key() {
    return `${this.face}/${this.level}/${this.i}/${this.j}`;
  }

  split(): TileNode[] {
    if (!this.children) {
      const l = this.level + 1;
      this.children = [
        new TileNode(this.face, l, this.i * 2, this.j * 2),
        new TileNode(this.face, l, this.i * 2 + 1, this.j * 2),
        new TileNode(this.face, l, this.i * 2, this.j * 2 + 1),
        new TileNode(this.face, l, this.i * 2 + 1, this.j * 2 + 1),
      ];
    }
    return this.children;
  }
}

/** Whether a tile should be divided for a camera at `eye` (globe units). */
export function shouldSplit(node: TileNode, eye: THREE.Vector3, detail = 2.4) {
  if (node.level >= MAX_LEVEL) return false;
  return eye.distanceTo(node.centre) < node.radius * detail;
}

/** Whether a tile can be seen at all from `eye` (not wholly beyond the horizon). */
export function aboveHorizon(node: TileNode, eye: THREE.Vector3) {
  const dist = eye.length();
  if (dist <= 1.0001) return true;
  // The horizon's angle from the point below the eye, plus the tile's own size.
  const horizon = Math.acos(Math.min(1, 1 / dist));
  const angle = Math.acos(THREE.MathUtils.clamp(node.centre.dot(eye) / dist, -1, 1));
  return angle - node.radius * 1.2 < horizon + 0.02;
}

export type TileGeometry = { geometry: THREE.BufferGeometry; origin: THREE.Vector3 };

/**
 * A tile's mesh: its grid of vertices raised by the terrain (relative to `origin`, so it stays
 * precise however small the tile), with a skirt hanging from its edges to hide cracks between
 * levels. Attributes: `dir` (unit direction, for the map textures) and `elev` (metres, below zero
 * under the sea; the surface there is the sea itself).
 */
export function buildTile(model: TerrainModel, node: TileNode): TileGeometry {
  const N = TILE_SEGMENTS;
  const n = 1 << node.level;
  const size = 2 / n;
  const s0 = -1 + node.i * size;
  const t0 = -1 + node.j * size;
  const exag = exaggeration(node.level) / model.radiusM;
  const origin = node.centre.clone();
  const count = (N + 1) * (N + 1) + 4 * (N + 1);
  const pos = new Float32Array(count * 3);
  const dirs = new Float32Array(count * 3);
  const elev = new Float32Array(count);
  const d = new THREE.Vector3();
  const p = new THREE.Vector3();
  const skirt = node.radius * 0.08;
  const finestKm = ((node.radius * 2) / N) * (model.radiusM / 1000) * 0.5;
  let k = 0;
  const put = (s: number, t: number, drop: number) => {
    faceDir(node.face, s, t, d);
    const h = model.heightM(d, finestKm);
    p.copy(d).multiplyScalar(1 + Math.max(0, h) * exag - drop).sub(origin);
    pos.set([p.x, p.y, p.z], k * 3);
    dirs.set([d.x, d.y, d.z], k * 3);
    elev[k] = h;
    k++;
  };
  for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) put(s0 + (i / N) * size, t0 + (j / N) * size, 0);
  // Skirts: the four edges again, hanging down.
  for (let i = 0; i <= N; i++) put(s0 + (i / N) * size, t0, skirt);
  for (let i = 0; i <= N; i++) put(s0 + (i / N) * size, t0 + size, skirt);
  for (let j = 0; j <= N; j++) put(s0, t0 + (j / N) * size, skirt);
  for (let j = 0; j <= N; j++) put(s0 + size, t0 + (j / N) * size, skirt);
  const index: number[] = [];
  const g = (i: number, j: number) => j * (N + 1) + i;
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const a = g(i, j);
      const b = g(i + 1, j);
      const c = g(i, j + 1);
      const e = g(i + 1, j + 1);
      // Counter-clockwise seen from outside (each face's u × v points out of the planet).
      index.push(a, b, c, b, e, c);
    }
  const base = (N + 1) * (N + 1);
  const edges: [number, (q: number) => number][] = [
    [base, (q) => g(q, 0)],
    [base + (N + 1), (q) => g(q, N)],
    [base + 2 * (N + 1), (q) => g(0, q)],
    [base + 3 * (N + 1), (q) => g(N, q)],
  ];
  for (const [start, top] of edges)
    for (let q = 0; q < N; q++) {
      // Both windings, so the skirt shows from either side.
      index.push(top(q), start + q, top(q + 1), top(q + 1), start + q, start + q + 1);
      index.push(top(q), top(q + 1), start + q, top(q + 1), start + q + 1, start + q);
    }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geometry.setAttribute("dir", new THREE.BufferAttribute(dirs, 3));
  geometry.setAttribute("elev", new THREE.BufferAttribute(elev, 1));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return { geometry, origin };
}

/** The six faces' roots. */
export function rootTiles(): TileNode[] {
  return [0, 1, 2, 3, 4, 5].map((f) => new TileNode(f, 0, 0, 0));
}

/**
 * The tiles to draw for a camera at `eye`: split near the camera, never drawing a tile together
 * with any of its children. A tile not built yet is asked for (`want`) and covered by its parent.
 */
export function selectTiles(roots: TileNode[], eye: THREE.Vector3, frame: number, want: (n: TileNode) => void, detail = 2.4): TileNode[] {
  const out: TileNode[] = [];
  const visit = (node: TileNode): boolean => {
    if (!aboveHorizon(node, eye)) return true;
    node.lastUsed = frame;
    if (shouldSplit(node, eye, detail)) {
      const kids = node.split();
      for (const c of kids) if (!c.mesh) want(c);
      if (kids.every((c) => c.mesh || !aboveHorizon(c, eye))) {
        for (const c of kids) visit(c);
        return true;
      }
    }
    if (node.mesh) {
      out.push(node);
      return true;
    }
    want(node);
    return false;
  };
  for (const r of roots) visit(r);
  return out;
}
