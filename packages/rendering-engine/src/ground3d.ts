/**
 * The ground in 3D, as a layer that can live in any scene: in its own (the standalone ground view)
 * or set into the planet's surface at true scale (the campaign's one continuous world).
 *
 * - GroundLayer: the land of a game session in tile units (one tile = one unit; x east, z south,
 *   y up): terrain from the map's elevation, water, forests and deposits, every building, wall,
 *   unit and creature as a procedural model, arrows in arcs and the visual physics of the fallen and
 *   the destroyed. Optionally a ring of land around the map blends it into what lies beyond.
 * - GroundCamera: an RTS camera rig (a target on the ground, a distance, a turn and a tilt), eased
 *   towards its goals, posed in the layer's frame.
 * - GroundInput: clicks, boxes, right-click orders, keys and the wheel, applied through the shared
 *   controller rules and the camera rig.
 *
 * All of it is for the eye: the simulation stays exact and replayable.
 */
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { BuildingState, Construction, Footprint, Health, Kind, Movement, Ownership, Position, Projectile, type Entity } from "@aetheryon/game-engine";
import { creatureDef, type GameSession } from "@aetheryon/simulation";
import { TERRAINS, terrainDef } from "@aetheryon/terrain-engine";
import type { GameController } from "./controller";
import { buildingModel, creatureModel, mat, scaffold, scenery, styleOf, unitModel, wallModel, type CreatureRig, type UnitRig } from "./models3d";
import { PLAYER_COLORS } from "./palette";

/** Metres of elevation per unit of height (tile units). */
export const METRES_PER_UNIT = 230;
export const MIN_DIST = 6;
export const MAX_DIST = 150;
const GRAVITY = -14;

type Shown = {
  obj: THREE.Group;
  signature: string;
  kind: "building" | "unit" | "creature" | "site";
  rig?: UnitRig | CreatureRig;
  last: { x: number; y: number };
  heading: number;
  bar?: THREE.Group;
  ring?: THREE.Mesh;
  phase: number;
};

/** A piece of debris, a falling body or a spent arrow: simple rigid-body motion over the terrain. */
export type Body = { obj: THREE.Object3D; vel: THREE.Vector3; spin: THREE.Vector3; life: number; settled: boolean; fade: boolean; dust?: boolean };

/**
 * The land beyond the map's edge, which goes on as far as the camera travels: sampled in tile
 * coordinates (heights in tile units, in the ground's own frame), with how wooded it is (0–1),
 * whether its trees are conifers and whether it is sea. `ring` is how many tiles the map's edge
 * takes to give way to it.
 */
export type Surroundings = { ring: number; sample: (tx: number, ty: number) => LandSample };
export type LandSample = {
  h: number;
  color: number;
  wood?: number;
  cold?: boolean;
  sea?: boolean;
  /** How strewn with rocks and how covered in shrubs (0–1). */
  rock?: number;
  shrub?: number;
  /** The colour of the beasts that graze here (0 or absent: none). */
  herd?: number;
  /** How settled the land is: the chance of a hamlet in a chunk of it (0–1). */
  people?: number;
};

/** The land around streams in square chunks of this many tiles, a vertex every CHUNK_STEP tiles. */
export const LAND_CHUNK = 64;
const CHUNK_STEP = 2;
/** Tiles past the map's edge over which its own colours give way to the world's. */
const EDGE_TINT = 8;
type Chunk = { cx: number; cy: number; mesh: THREE.Mesh; woods: THREE.Mesh[]; wooded: boolean; samples: LandSample[]; heights: Float32Array; life: LandLife };
/** What stands on a chunk of the land around, counted. */
type LandLife = { trees: number; rocks: number; shrubs: number; houses: number; fields: number; beasts: number; stones: number };
type LandParts = Record<"trunk" | "crown" | "conifer" | "rock" | "shrub" | "walls" | "roof" | "beast" | "stone", THREE.BufferGeometry> &
  Record<"bark" | "leaves" | "needles" | "stoneMat" | "shrubMat" | "tinted" | "fieldMat", THREE.Material>;

export class GroundLayer {
  /** Everything of the ground, in tile units. Place it in a scene (and scale it) as the host needs. */
  readonly group = new THREE.Group();
  readonly heights: Float32Array;
  terrainMesh: THREE.Mesh | null = null;
  private chunks = new Map<string, Chunk>();
  private chunkGroup = new THREE.Group();
  private chunkMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 });
  private landParts: LandParts | null = null;
  /** The square of land around (in tiles) that is fully built, or null: the globe is cut away beneath it. */
  landBox: [number, number, number, number] | null = null;
  private water: THREE.Mesh | null = null;
  private sceneryGroup = new THREE.Group();
  private ghost = new THREE.Group();
  private prevPos = new Map<Entity, { x: number; y: number }>();
  private shown = new Map<Entity, Shown>();
  private projectiles = new Map<Entity, { mesh: THREE.Mesh; total: number; sh: number }>();
  bodies: Body[] = [];
  private mapVersion = -1;
  private territoryVersion = -1;
  private time = 0;
  private frameNo = 0;
  private windUniform = { value: 0 };
  alpha = 0;

  constructor(
    readonly session: GameSession,
    readonly player: number,
    private readonly surroundings?: Surroundings,
  ) {
    this.heights = this.computeHeights();
  }

  // ───────────── Building the land ─────────────

  /** Ground height of every tile corner, from the map's elevation (water beds lie below the water). */
  private computeHeights(): Float32Array {
    const m = this.session.map;
    const W = m.width;
    const H = m.height;
    const out = new Float32Array((W + 1) * (H + 1));
    for (let y = 0; y <= H; y++)
      for (let x = 0; x <= W; x++) {
        let sum = 0;
        let n = 0;
        let wet = false;
        for (const [dx, dy] of [[-1, -1], [0, -1], [-1, 0], [0, 0]] as const) {
          const tx = x + dx;
          const ty = y + dy;
          if (tx < 0 || ty < 0 || tx >= W || ty >= H) continue;
          const i = m.idx(tx, ty);
          if (terrainDef(m.terrain[i]!).water) wet = true;
          sum += Math.max(0, m.elevation[i]!) / METRES_PER_UNIT;
          n++;
        }
        out[y * (W + 1) + x] = wet ? -0.55 : n ? sum / n : 0;
      }
    return out;
  }

  /** Terrain height at a point in tile coordinates (bilinear; beyond the map, the surrounding land). */
  heightAt(x: number, y: number): number {
    const W = this.session.map.width;
    const H = this.session.map.height;
    if ((x < 0 || y < 0 || x > W || y > H) && this.surroundings) return this.ringHeight(x, y);
    const cx = THREE.MathUtils.clamp(x, 0, W);
    const cy = THREE.MathUtils.clamp(y, 0, H);
    const x0 = Math.min(W - 1, Math.floor(cx));
    const y0 = Math.min(H - 1, Math.floor(cy));
    const fx = cx - x0;
    const fy = cy - y0;
    const h = (xx: number, yy: number) => this.heights[yy * (W + 1) + xx]!;
    return (h(x0, y0) * (1 - fx) + h(x0 + 1, y0) * fx) * (1 - fy) + (h(x0, y0 + 1) * (1 - fx) + h(x0 + 1, y0 + 1) * fx) * fy;
  }

  /** Height beyond the map: the map's edge blending out into the land around it. */
  private ringHeight(x: number, y: number): number {
    const W = this.session.map.width;
    const H = this.session.map.height;
    return this.landHeight(x, y, this.surroundings!.sample(x, y).h, Math.hypot(x - THREE.MathUtils.clamp(x, 0, W), y - THREE.MathUtils.clamp(y, 0, H)));
  }

  /** The land around's height `h` at a point `out` tiles past the map, eased in from the map's edge. */
  private landHeight(x: number, y: number, h: number, out: number): number {
    const s = this.surroundings!;
    if (out >= s.ring * 0.6) return h;
    const W = this.session.map.width;
    const H = this.session.map.height;
    // The map's edge, smoothed more the farther out (so its hills do not streak outwards).
    const spread = out * 0.6;
    let edge = 0;
    for (let k = -2; k <= 2; k++) {
      const ex = THREE.MathUtils.clamp(x + (y < 0 || y > H ? k * spread : 0), 0, W);
      const ey = THREE.MathUtils.clamp(y + (x < 0 || x > W ? k * spread : 0), 0, H);
      edge += Math.max(0, this.heightAt(ex, ey)) / 5;
    }
    return THREE.MathUtils.lerp(edge, h, THREE.MathUtils.smoothstep(out, 0, s.ring * 0.6));
  }

  /** Where a camera or a body meets the land: the map's water surface, or the land around as it lies. */
  surfaceAt(x: number, y: number): number {
    const W = this.session.map.width;
    const H = this.session.map.height;
    const h = this.heightAt(x, y);
    return x >= 0 && y >= 0 && x <= W && y <= H ? Math.max(0, h) : h;
  }

  build() {
    const m = this.session.map;
    const W = m.width;
    const H = m.height;
    const g = new THREE.PlaneGeometry(W, H, W, H);
    g.rotateX(-Math.PI / 2);
    g.translate(W / 2, 0, H / 2);
    const pos = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = Math.round(pos.getX(i));
      const z = Math.round(pos.getZ(i));
      pos.setY(i, this.heights[z * (W + 1) + x]!);
    }
    g.computeVertexNormals();
    g.setAttribute("color", new THREE.BufferAttribute(new Float32Array(pos.count * 3), 3));
    this.terrainMesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }));
    this.terrainMesh.receiveShadow = true;
    this.group.add(this.terrainMesh);
    this.paintTerrain();

    if (this.surroundings) this.group.add(this.chunkGroup);

    const wg = new THREE.PlaneGeometry(W + 2, H + 2, 48, 48);
    wg.rotateX(-Math.PI / 2);
    wg.translate(W / 2, -0.15, H / 2);
    this.water = new THREE.Mesh(wg, new THREE.MeshStandardMaterial({ color: 0x2f6f96, roughness: 0.12, metalness: 0.25, transparent: true, opacity: 0.82 }));
    this.water.receiveShadow = true;
    this.group.add(this.water, this.sceneryGroup, this.ghost);
    this.buildScenery();
    this.mapVersion = this.session.mapVersion;
    this.territoryVersion = this.session.territoryVersion;
  }

  // ───────────── The land around ─────────────

  /**
   * Streams the land around a point (tiles): chunks out to `reach` chunks away are built nearest
   * first within the time budget, woods on those near; chunks far beyond are let go.
   * Returns whether anything changed.
   */
  streamAround(x: number, y: number, reach = 5, budgetMs = 4, woodsReach = 3): boolean {
    if (!this.surroundings) return false;
    const ccx = Math.floor(x / LAND_CHUNK);
    const ccy = Math.floor(y / LAND_CHUNK);
    const t0 = performance.now();
    let changed = false;
    const todo: { cx: number; cy: number; d: number }[] = [];
    for (let dy = -reach; dy <= reach; dy++)
      for (let dx = -reach; dx <= reach; dx++) {
        const c = this.chunks.get(`${ccx + dx},${ccy + dy}`);
        const d = Math.max(Math.abs(dx), Math.abs(dy));
        if (!c || (!c.wooded && d <= woodsReach)) todo.push({ cx: ccx + dx, cy: ccy + dy, d: dx * dx + dy * dy });
      }
    todo.sort((a, b) => a.d - b.d);
    for (const t of todo) {
      if (changed && performance.now() - t0 > budgetMs) break;
      const key = `${t.cx},${t.cy}`;
      let c = this.chunks.get(key);
      if (!c) {
        c = this.buildChunk(t.cx, t.cy);
        this.chunks.set(key, c);
      }
      if (!c.wooded && Math.max(Math.abs(t.cx - ccx), Math.abs(t.cy - ccy)) <= woodsReach) this.plantChunk(c);
      changed = true;
    }
    for (const [key, c] of this.chunks)
      if (Math.max(Math.abs(c.cx - ccx), Math.abs(c.cy - ccy)) > reach + 2) {
        this.dropChunk(c);
        this.chunks.delete(key);
        changed = true;
      }
    // The largest square about the centre that is fully built.
    let k = -1;
    while (k < reach) {
      let all = true;
      for (let dy = -(k + 1); dy <= k + 1 && all; dy++)
        for (let dx = -(k + 1); dx <= k + 1 && all; dx++) if (!this.chunks.has(`${ccx + dx},${ccy + dy}`)) all = false;
      if (!all) break;
      k++;
    }
    this.landBox = k < 0 ? null : [(ccx - k) * LAND_CHUNK, (ccy - k) * LAND_CHUNK, (ccx + k + 1) * LAND_CHUNK, (ccy + k + 1) * LAND_CHUNK];
    return changed;
  }

  /** Shows or hides the land around (hidden from high up, where the globe's own tiles show it). */
  showLand(on: boolean) {
    this.chunkGroup.visible = on;
  }

  /** How many chunks of the land around are built, and what stands in them. */
  landStats() {
    const all: LandLife = { trees: 0, rocks: 0, shrubs: 0, houses: 0, fields: 0, beasts: 0, stones: 0 };
    for (const c of this.chunks.values()) for (const k of Object.keys(all) as (keyof LandLife)[]) all[k] += c.life[k];
    return { chunks: this.chunks.size, ...all };
  }

  private buildChunk(cx: number, cy: number): Chunk {
    const s = this.surroundings!;
    const W = this.session.map.width;
    const H = this.session.map.height;
    const m = this.session.map;
    const n = LAND_CHUNK / CHUNK_STEP;
    const positions = new Float32Array((n + 1) * (n + 1) * 3);
    const colors = new Float32Array((n + 1) * (n + 1) * 3);
    const heights = new Float32Array((n + 1) * (n + 1));
    const samples: LandSample[] = [];
    const c = new THREE.Color();
    const edge = new THREE.Color();
    for (let j = 0; j <= n; j++)
      for (let i = 0; i <= n; i++) {
        const x = cx * LAND_CHUNK + i * CHUNK_STEP;
        const y = cy * LAND_CHUNK + j * CHUNK_STEP;
        const v = j * (n + 1) + i;
        const here = s.sample(x, y);
        samples.push(here);
        const out = Math.hypot(x - THREE.MathUtils.clamp(x, 0, W), y - THREE.MathUtils.clamp(y, 0, H));
        // Inside the map the map's own terrain is drawn; the land around dips just below it there.
        const h = out === 0 ? this.heightAt(x, y) - 0.6 : this.landHeight(x, y, here.h, out);
        heights[v] = h;
        positions.set([x, h, y], v * 3);
        c.setHex(here.color).convertSRGBToLinear();
        if (out > 0 && out < EDGE_TINT && !here.sea) {
          // The map's own land at its edge gives way to the world's within a few tiles.
          const ex = THREE.MathUtils.clamp(Math.floor(x), 0, W - 1);
          const ey = THREE.MathUtils.clamp(Math.floor(y), 0, H - 1);
          edge.setHex(TERRAINS[m.terrain[m.idx(ex, ey)]!]?.color ?? 0x6f9a4a).convertSRGBToLinear();
          c.lerp(edge, 0.7 * (1 - THREE.MathUtils.smoothstep(out, 0, EDGE_TINT)));
        }
        const jitter = ((Math.abs(Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1) - 0.5) * 0.07;
        if (!here.sea) c.multiplyScalar(1 + jitter);
        colors.set([c.r, c.g, c.b], v * 3);
      }
    const index: number[] = [];
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        const a = j * (n + 1) + i;
        index.push(a, a + n + 1, a + 1, a + 1, a + n + 1, a + n + 2);
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    g.setIndex(index);
    g.computeVertexNormals();
    g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, this.chunkMaterial);
    mesh.receiveShadow = true;
    mesh.userData.land = true;
    this.chunkGroup.add(mesh);
    return { cx, cy, mesh, woods: [], wooded: false, samples, heights, life: { trees: 0, rocks: 0, shrubs: 0, houses: 0, fields: 0, beasts: 0, stones: 0 } };
  }

  /** Shared shapes and materials for what stands in the land around. */
  private parts(): LandParts {
    if (this.landParts) return this.landParts;
    const box = (w: number, h: number, d: number, x: number, y: number, z: number) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
    // Open below: a base would flicker against the walls' tops.
    const roof = new THREE.ConeGeometry(1.35, 0.85, 4, 1, true).rotateY(Math.PI / 4).scale(1, 1, 0.8).translate(0, 1.5, 0);
    const beast = mergeGeometries([
      box(0.9, 0.42, 0.38, 0, 0.68, 0),
      box(0.3, 0.3, 0.26, 0.56, 0.9, 0),
      ...[[-0.33, -0.12], [-0.33, 0.12], [0.33, -0.12], [0.33, 0.12]].map(([x, z]) => box(0.1, 0.5, 0.1, x!, 0.25, z!)),
    ])!;
    this.landParts = {
      trunk: scenery.trunk(),
      crown: scenery.crown(),
      conifer: scenery.conifer(),
      rock: new THREE.DodecahedronGeometry(0.5, 0),
      shrub: new THREE.IcosahedronGeometry(0.42, 0).translate(0, 0.25, 0),
      // Tops just under the roof's eaves (1.075), so they never show through it.
      walls: box(1.8, 1.04, 1.4, 0, 0.52, 0),
      roof,
      beast,
      stone: box(0.38, 1.7, 0.26, 0, 0.7, 0),
      bark: mat(0x5a3e26),
      leaves: new THREE.MeshStandardMaterial({ color: 0x3f7a32, roughness: 0.9, flatShading: true }),
      needles: new THREE.MeshStandardMaterial({ color: 0x2f5a3a, roughness: 0.9, flatShading: true }),
      stoneMat: new THREE.MeshStandardMaterial({ color: 0x8a857c, roughness: 1, flatShading: true }),
      shrubMat: new THREE.MeshStandardMaterial({ color: 0x4a6e34, roughness: 0.95, flatShading: true }),
      // Coloured per thing (walls, roofs, fields, beasts).
      tinted: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, flatShading: true }),
      fieldMat: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    };
    return this.landParts;
  }

  /**
   * Everything that stands on a chunk of the land around, as the world map has it there: hamlets
   * with their fields where people live, then woods, shrubs and rocks by the biome, a grazing herd,
   * now and then an old ring of standing stones. All of it stands on the chunk's surface.
   */
  private plantChunk(c: Chunk) {
    c.wooded = true;
    const W = this.session.map.width;
    const H = this.session.map.height;
    const n = LAND_CHUNK / CHUNK_STEP;
    const x0 = c.cx * LAND_CHUNK;
    const y0 = c.cy * LAND_CHUNK;
    const hash = (x: number, y: number, k: number) => Math.abs(Math.sin(x * 127.1 + y * 311.7 + k * 74.7) * 43758.5453) % 1;
    const local = (px: number, py: number) => [Math.min(n - 1e-6, Math.max(0, (px - x0) / CHUNK_STEP)), Math.min(n - 1e-6, Math.max(0, (py - y0) / CHUNK_STEP))] as const;
    const sampleAt = (px: number, py: number) => {
      const [fx, fy] = local(px, py);
      return c.samples[Math.round(fy) * (n + 1) + Math.round(fx)]!;
    };
    const heightAt = (px: number, py: number) => {
      const [fx, fy] = local(px, py);
      const i = Math.floor(fx);
      const j = Math.floor(fy);
      const ax = fx - i;
      const ay = fy - j;
      const hv = (ii: number, jj: number) => c.heights[jj * (n + 1) + ii]!;
      // Exactly on the chunk's triangles (split from the cell's top-right to its bottom-left).
      if (ax + ay <= 1) return hv(i, j) + ax * (hv(i + 1, j) - hv(i, j)) + ay * (hv(i, j + 1) - hv(i, j));
      return hv(i + 1, j + 1) + (1 - ax) * (hv(i, j + 1) - hv(i + 1, j + 1)) + (1 - ay) * (hv(i + 1, j) - hv(i + 1, j + 1));
    };
    const outside = (px: number, py: number, margin: number) => Math.hypot(px - THREE.MathUtils.clamp(px, 0, W), py - THREE.MathUtils.clamp(py, 0, H)) >= margin;
    const lists = new Map<string, { m: THREE.Matrix4; color?: number }[]>();
    const add = (kind: string, x: number, y: number, z: number, sx: number, sy: number, sz: number, rot: number, color?: number, tilt = 0) => {
      const tmp = new THREE.Object3D();
      tmp.position.set(x, y, z);
      tmp.scale.set(sx, sy, sz);
      tmp.rotation.set(tilt, rot, tilt * 0.5);
      tmp.updateMatrix();
      let l = lists.get(kind);
      if (!l) lists.set(kind, (l = []));
      l.push({ m: tmp.matrix, color });
    };
    // Places kept clear of trees and rocks: hamlets, their fields and stone rings.
    const clear: { x: number; y: number; r: number }[] = [];
    const isClear = (px: number, py: number) => !clear.some((k) => Math.hypot(px - k.x, py - k.y) < k.r);
    const mid = sampleAt(x0 + LAND_CHUNK / 2, y0 + LAND_CHUNK / 2);

    // Hamlets where people live: a cluster of houses about a green, ringed by fields.
    const fields: { x: number; y: number; w: number; d: number; turn: number; color: number }[] = [];
    const hamlets = (mid.people ?? 0) * 0.85 > hash(c.cx, c.cy, 20) ? ((mid.people ?? 0) > 0.6 && hash(c.cx, c.cy, 21) < 0.5 ? 2 : 1) : 0;
    const roofs = mid.cold ? [0x5a4a3e, 0x6a6a72, 0x4a3a30] : [0x8e3b2e, 0xa8743a, 0x6b4a2e, 0x7a3a2e];
    const crops = mid.cold ? [0x8a8a5a, 0x7a6a4a] : [0xc9a74a, 0x8fae4a, 0x7a5a3a, 0xb8c05a, 0x9a8a3a];
    for (let k = 0; k < hamlets; k++) {
      const hx = x0 + 12 + hash(c.cx, c.cy, 22 + k) * (LAND_CHUNK - 24);
      const hy = y0 + 12 + hash(c.cx, c.cy, 24 + k) * (LAND_CHUNK - 24);
      if (!outside(hx, hy, 16) || sampleAt(hx, hy).sea) continue;
      const turn = hash(hx, hy, 1) * Math.PI;
      const houses = 3 + Math.floor(hash(hx, hy, 2) * 7);
      clear.push({ x: hx, y: hy, r: 9 });
      const wall = hash(hx, hy, 3) < 0.5 ? 0xd8ccb0 : 0xb8a888;
      const roof = roofs[Math.floor(hash(hx, hy, 4) * roofs.length)]!;
      for (let i = 0; i < houses; i++) {
        const a = (i / houses) * Math.PI * 2 + hash(hx, hy, 10 + i) * 0.6;
        const r = 3.5 + hash(hx, hy, 30 + i) * 3;
        const px = hx + Math.cos(a) * r;
        const py = hy + Math.sin(a) * r;
        if (sampleAt(px, py).sea) continue;
        const h = heightAt(px, py) - 0.1;
        const sc = 0.85 + hash(hx, hy, 40 + i) * 0.4;
        add("walls", px, h, py, sc, sc, sc, -a + Math.PI / 2, wall);
        add("roof", px, h, py, sc, sc, sc, -a + Math.PI / 2, roof);
        c.life.houses++;
      }
      const plots = 2 + Math.floor(hash(hx, hy, 5) * 5);
      for (let i = 0; i < plots; i++) {
        const a = turn + (i / plots) * Math.PI * 2;
        const r = 13 + hash(hx, hy, 50 + i) * 6;
        const px = hx + Math.cos(a) * r;
        const py = hy + Math.sin(a) * r;
        if (sampleAt(px, py).sea || !outside(px, py, 6)) continue;
        const fw = 7 + hash(hx, hy, 60 + i) * 5;
        const fd = 4 + hash(hx, hy, 70 + i) * 4;
        fields.push({ x: px, y: py, w: fw, d: fd, turn, color: crops[Math.floor(hash(hx, hy, 80 + i) * crops.length)]! });
        clear.push({ x: px, y: py, r: Math.max(fw, fd) * 0.6 });
        c.life.fields++;
      }
    }

    // A ring of standing stones, now and then, in the wild.
    if (hash(c.cx, c.cy, 90) < 0.025) {
      const sx = x0 + 16 + hash(c.cx, c.cy, 91) * (LAND_CHUNK - 32);
      const sy = y0 + 16 + hash(c.cx, c.cy, 92) * (LAND_CHUNK - 32);
      if (outside(sx, sy, 10) && !sampleAt(sx, sy).sea && isClear(sx, sy)) {
        const count = 6 + Math.floor(hash(sx, sy, 1) * 5);
        clear.push({ x: sx, y: sy, r: 5 });
        for (let i = 0; i < count; i++) {
          const a = (i / count) * Math.PI * 2;
          const px = sx + Math.cos(a) * 3.2;
          const py = sy + Math.sin(a) * 3.2;
          add("stone", px, heightAt(px, py), py, 1, 0.8 + hash(sx, sy, 10 + i) * 0.5, 1, -a, undefined, (hash(sx, sy, 20 + i) - 0.5) * 0.15);
          c.life.stones++;
        }
      }
    }

    // Woods, shrubs and rocks by the biome.
    const scatter = (spacing: number, seed: number, chance: (l: LandSample) => number, place: (px: number, py: number, h: number, l: LandSample, r: (k: number) => number) => void) => {
      for (let y = y0; y < y0 + LAND_CHUNK; y += spacing)
        for (let x = x0; x < x0 + LAND_CHUNK; x += spacing) {
          const r = (k: number) => hash(x, y, seed + k);
          const px = x + r(1) * spacing;
          const py = y + r(2) * spacing;
          if (!outside(px, py, 1.5) || !isClear(px, py)) continue;
          const l = sampleAt(px, py);
          if (l.sea || r(3) > chance(l)) continue;
          place(px, py, heightAt(px, py), l, r);
        }
    };
    scatter(1.6, 0, (l) => l.wood ?? 0, (px, py, h, l, r) => {
      const sc = 0.8 + r(4) * 0.8;
      add(l.cold ? "conifer" : "tree", px, h, py, sc, sc * (0.9 + r(5) * 0.5), sc, r(6) * 6.28);
      c.life.trees++;
    });
    scatter(2.4, 100, (l) => l.shrub ?? 0, (px, py, h, _l, r) => {
      const sc = 0.6 + r(4) * 0.7;
      add("shrub", px, h - 0.05, py, sc * (1 + r(7) * 0.4), sc * 0.8, sc, r(6) * 6.28);
      c.life.shrubs++;
    });
    scatter(4, 200, (l) => (l.rock ?? 0) * 0.8, (px, py, h, _l, r) => {
      const big = r(8) < 0.15;
      const sc = big ? 1.4 + r(4) * 1.6 : 0.4 + r(4) * 0.7;
      add("rock", px, h - sc * 0.15, py, sc * (0.9 + r(7) * 0.5), sc * (0.6 + r(5) * 0.4), sc, r(6) * 6.28, undefined, (r(9) - 0.5) * 0.6);
      c.life.rocks++;
    });

    // A herd grazing in the open, facing every which way.
    const herdAt = sampleAt(x0 + 32, y0 + 32);
    if (herdAt.herd && hash(c.cx, c.cy, 300) < 0.35) {
      const gx = x0 + 10 + hash(c.cx, c.cy, 301) * (LAND_CHUNK - 20);
      const gy = y0 + 10 + hash(c.cx, c.cy, 302) * (LAND_CHUNK - 20);
      const count = 4 + Math.floor(hash(gx, gy, 1) * 10);
      const big = (herdAt.cold ? 1.15 : 1) * (0.9 + hash(gx, gy, 2) * 0.4);
      for (let i = 0; i < count; i++) {
        const px = gx + (hash(gx, gy, 10 + i) - 0.5) * 12;
        const py = gy + (hash(gx, gy, 30 + i) - 0.5) * 12;
        if (!outside(px, py, 2) || sampleAt(px, py).sea || !isClear(px, py)) continue;
        add("beast", px, heightAt(px, py), py, big, big, big, hash(gx, gy, 50 + i) * 6.28, herdAt.herd);
        c.life.beasts++;
      }
    }

    // Instanced, one mesh per kind (two for a tree: trunk and crown).
    const parts = this.parts();
    const lift = new THREE.Matrix4().makeTranslation(0, 0.25, 0);
    const crownTop = new THREE.Matrix4().makeTranslation(0, 0.75, 0);
    const coniferTop = new THREE.Matrix4().makeTranslation(0, 0.95, 0);
    const meshes: [string, THREE.BufferGeometry, THREE.Material, THREE.Matrix4 | null][] = [
      ["tree", parts.trunk, parts.bark, lift],
      ["tree", parts.crown, parts.leaves, crownTop],
      ["conifer", parts.trunk, parts.bark, lift],
      ["conifer", parts.conifer, parts.needles, coniferTop],
      ["shrub", parts.shrub, parts.shrubMat, null],
      ["rock", parts.rock, parts.stoneMat, null],
      ["stone", parts.stone, parts.stoneMat, null],
      ["walls", parts.walls, parts.tinted, null],
      ["roof", parts.roof, parts.tinted, null],
      ["beast", parts.beast, parts.tinted, null],
    ];
    const tint = new THREE.Color();
    for (const [kind, geometry, material, offset] of meshes) {
      const list = lists.get(kind);
      if (!list?.length) continue;
      const im = new THREE.InstancedMesh(geometry, material, list.length);
      list.forEach((it, k) => {
        im.setMatrixAt(k, offset ? it.m.clone().multiply(offset) : it.m);
        // (setHex already turns the colour linear.)
        if (it.color !== undefined) im.setColorAt(k, tint.setHex(it.color));
      });
      im.castShadow = true;
      im.receiveShadow = true;
      im.computeBoundingSphere();
      this.chunkGroup.add(im);
      c.woods.push(im);
    }

    // Fields lie draped over the land, furrowed along their length.
    if (fields.length) {
      const pos: number[] = [];
      const col: number[] = [];
      const index: number[] = [];
      const base = new THREE.Color();
      const furrow = new THREE.Color();
      for (const f of fields) {
        const nu = Math.max(2, Math.ceil(f.w / 1.2));
        const nv = Math.max(2, Math.ceil(f.d / 1.2));
        const cos = Math.cos(f.turn);
        const sin = Math.sin(f.turn);
        const start = pos.length / 3;
        base.setHex(f.color);
        furrow.copy(base).multiplyScalar(0.72);
        for (let v = 0; v <= nv; v++)
          for (let u = 0; u <= nu; u++) {
            const lu = (u / nu - 0.5) * f.w;
            const lv = (v / nv - 0.5) * f.d;
            const px = f.x + lu * cos - lv * sin;
            const py = f.y + lu * sin + lv * cos;
            pos.push(px, heightAt(px, py) + 0.12, py);
            const k = v % 2 === 0 ? base : furrow;
            col.push(k.r, k.g, k.b);
          }
        for (let v = 0; v < nv; v++)
          for (let u = 0; u < nu; u++) {
            const a = start + v * (nu + 1) + u;
            index.push(a, a + nu + 1, a + 1, a + 1, a + nu + 1, a + nu + 2);
          }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
      g.setIndex(index);
      g.computeVertexNormals();
      g.computeBoundingSphere();
      const mesh = new THREE.Mesh(g, this.parts().fieldMat);
      mesh.receiveShadow = true;
      this.chunkGroup.add(mesh);
      c.woods.push(mesh);
    }
  }

  private dropChunk(c: Chunk) {
    this.chunkGroup.remove(c.mesh);
    c.mesh.geometry.dispose();
    for (const m of c.woods) {
      this.chunkGroup.remove(m);
      // Instanced things share their shapes; a chunk's fields are its own.
      if (m instanceof THREE.InstancedMesh) m.dispose();
      else m.geometry.dispose();
    }
  }

  /** Terrain colours, slope and height shading, and each kingdom's land faintly tinted. */
  paintTerrain() {
    if (!this.terrainMesh) return;
    const m = this.session.map;
    const W = m.width;
    const H = m.height;
    const g = this.terrainMesh.geometry as THREE.PlaneGeometry;
    const pos = g.attributes.position as THREE.BufferAttribute;
    const nrm = g.attributes.normal as THREE.BufferAttribute;
    const col = g.attributes.color as THREE.BufferAttribute;
    const c = new THREE.Color();
    const tint = new THREE.Color();
    const rock = new THREE.Color(0x6e6a66).convertSRGBToLinear();
    const snow = new THREE.Color(0xf2f4f6).convertSRGBToLinear();
    for (let i = 0; i < pos.count; i++) {
      const x = Math.min(W - 1, Math.round(pos.getX(i)));
      const z = Math.min(H - 1, Math.round(pos.getZ(i)));
      const t = m.idx(x, z);
      c.setHex(TERRAINS[m.terrain[t]!]?.color ?? 0x6f9a4a).convertSRGBToLinear();
      const slope = 1 - nrm.getY(i);
      c.lerp(rock, Math.min(0.7, slope * 2.2));
      const y = pos.getY(i);
      if (y > 6.5) c.lerp(snow, Math.min(1, (y - 6.5) / 2));
      const jitter = ((Math.sin(x * 12.9898 + z * 78.233) * 43758.5453) % 1) * 0.06;
      c.multiplyScalar(0.94 + jitter);
      const owner = m.owner[t]!;
      if (owner >= 0) c.lerp(tint.setHex(PLAYER_COLORS[owner % PLAYER_COLORS.length]!).convertSRGBToLinear(), 0.1);
      col.setXYZ(i, c.r, c.g, c.b);
    }
    col.needsUpdate = true;
  }

  /** Forests, rocks, ore, crystals and herbs on their deposits; trees sway in the wind. */
  buildScenery() {
    for (const child of [...this.sceneryGroup.children]) {
      this.sceneryGroup.remove(child);
      (child as THREE.InstancedMesh).dispose?.();
    }
    const m = this.session.map;
    const cold = this.session.generated.config.climate === "cold";
    const at = (x: number, y: number, seed: number) => Math.abs(Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453) % 1;
    const trees: THREE.Matrix4[] = [];
    const rocks: { m: THREE.Matrix4; kind: number }[] = [];
    const tmp = new THREE.Object3D();
    for (let y = 0; y < m.height; y++)
      for (let x = 0; x < m.width; x++) {
        const d = m.deposit[m.idx(x, y)]!;
        if (d === 0) continue;
        if (d === 1) {
          const n = 1 + (at(x, y, 1) > 0.55 ? 1 : 0);
          for (let k = 0; k < n; k++) {
            const px = x + 0.2 + at(x, y, 2 + k) * 0.6;
            const py = y + 0.2 + at(x, y, 5 + k) * 0.6;
            tmp.position.set(px, this.heightAt(px, py), py);
            const sc = 0.8 + at(x, y, 9 + k) * 0.7;
            tmp.scale.set(sc, sc * (0.9 + at(x, y, 11) * 0.5), sc);
            tmp.rotation.set(0, at(x, y, 13) * 6.28, 0);
            tmp.updateMatrix();
            trees.push(tmp.matrix.clone());
          }
        } else if (d >= 2 && d <= 6) {
          const px = x + 0.5;
          const py = y + 0.5;
          tmp.position.set(px, this.heightAt(px, py) + (d === 5 ? 0.2 : 0.05), py);
          const sc = d === 6 ? 0.8 : 0.7 + at(x, y, 3) * 0.6;
          tmp.scale.set(sc, sc * (0.7 + at(x, y, 4) * 0.4), sc);
          tmp.rotation.set(at(x, y, 6), at(x, y, 7) * 6.28, at(x, y, 8));
          tmp.updateMatrix();
          rocks.push({ m: tmp.matrix.clone(), kind: d });
        }
      }
    const sway = (material: THREE.MeshStandardMaterial) => {
      material.onBeforeCompile = (shader) => {
        shader.uniforms.uWind = this.windUniform;
        shader.vertexShader = `uniform float uWind;\n${shader.vertexShader}`.replace(
          "#include <begin_vertex>",
          `#include <begin_vertex>
           #ifdef USE_INSTANCING
             float ph = instanceMatrix[3].x * 0.7 + instanceMatrix[3].z * 0.4;
             transformed.x += sin(uWind * 1.6 + ph) * 0.06 * (position.y + 0.5);
             transformed.z += cos(uWind * 1.3 + ph) * 0.04 * (position.y + 0.5);
           #endif`,
        );
      };
      return material;
    };
    if (trees.length) {
      const trunk = new THREE.InstancedMesh(scenery.trunk(), mat(0x5a3e26), trees.length);
      const leaves = new THREE.MeshStandardMaterial({ color: cold ? 0x2f5a3a : 0x3f7a32, roughness: 0.9, flatShading: true });
      const crown = new THREE.InstancedMesh(cold ? scenery.conifer() : scenery.crown(), sway(leaves), trees.length);
      const lift = new THREE.Matrix4().makeTranslation(0, 0.25, 0);
      const top = new THREE.Matrix4().makeTranslation(0, cold ? 0.95 : 0.75, 0);
      trees.forEach((mtx, k) => {
        trunk.setMatrixAt(k, mtx.clone().multiply(lift));
        crown.setMatrixAt(k, mtx.clone().multiply(top));
      });
      for (const im of [trunk, crown]) {
        im.castShadow = true;
        im.receiveShadow = true;
        this.sceneryGroup.add(im);
      }
    }
    const kinds: Record<number, THREE.Material> = {
      2: mat(0x9a948a),
      3: mat(0x8a4a3a, { metal: 0.3 }),
      4: mat(0xb8a24a, { metal: 0.6, rough: 0.4 }),
      5: mat(0xb89bff, { emissive: 0x6a4ac8, rough: 0.3 }),
      6: mat(0x6a9a3a),
    };
    for (const [kind, material] of Object.entries(kinds)) {
      const list = rocks.filter((r) => r.kind === Number(kind));
      if (!list.length) continue;
      const geo = Number(kind) === 5 ? scenery.crystal() : Number(kind) === 6 ? scenery.bush() : scenery.rock();
      const im = new THREE.InstancedMesh(geo, material, list.length);
      list.forEach((r, k) => im.setMatrixAt(k, r.m));
      im.castShadow = true;
      im.receiveShadow = true;
      this.sceneryGroup.add(im);
    }
  }

  // ───────────── Entities ─────────────

  /** Remembers where everything was before a simulation step, for smooth motion between steps. */
  snapshotPositions() {
    this.prevPos.clear();
    for (const e of this.session.world.query(Movement, Position)) {
      const p = this.session.world.get(e, Position)!;
      this.prevPos.set(e, { x: p.x, y: p.y });
    }
  }

  renderPos(e: Entity) {
    const p = this.session.world.get(e, Position)!;
    const prev = this.prevPos.get(e);
    if (!prev) return { x: p.x / 1000, y: p.y / 1000 };
    return { x: (prev.x + (p.x - prev.x) * this.alpha) / 1000, y: (prev.y + (p.y - prev.y) * this.alpha) / 1000 };
  }

  private colorOf(e: Entity): number {
    const o = this.session.world.get(e, Ownership);
    return o && o.player >= 0 ? PLAYER_COLORS[o.player % PLAYER_COLORS.length]! : 0x8a8a8a;
  }

  /** Which way a wall tile joins its neighbours (1 east, 2 south, 4 west, 8 north). */
  wallMask(e: Entity): number {
    const f = this.session.world.get(e, Footprint)!;
    const at = (x: number, y: number) => {
      const id = this.session.map.inBounds(x, y) ? this.session.occupancy[this.session.map.idx(x, y)]! : 0;
      if (id <= 0) return false;
      const d = this.session.defOf(id);
      return !!d && (!!d.wall || !!d.gate);
    };
    return (at(f.x + 1, f.y) ? 1 : 0) | (at(f.x, f.y + 1) ? 2 : 0) | (at(f.x - 1, f.y) ? 4 : 0) | (at(f.x, f.y - 1) ? 8 : 0);
  }

  private signatureOf(e: Entity): string {
    const w = this.session.world;
    const k = w.get(e, Kind)!;
    const own = w.get(e, Ownership)?.player ?? -1;
    if (k.category === "building") {
      const def = this.session.defOf(e);
      return `b|${k.defId}|${k.civ ?? ""}|${own}|${w.get(e, BuildingState)?.tier ?? 0}|${w.has(e, Construction) ? "c" : ""}|${def?.wall ? this.wallMask(e) : ""}`;
    }
    return `${k.category}|${k.defId}|${k.civ ?? ""}|${own}`;
  }

  private createShown(e: Entity, signature: string): Shown {
    const w = this.session.world;
    const k = w.get(e, Kind)!;
    const race = this.session.civOf(e)?.race;
    let obj = new THREE.Group();
    let rig: Shown["rig"];
    if (k.category === "building") {
      const def = this.session.defOf(e);
      const f = w.get(e, Footprint)!;
      if (def?.wall) obj = wallModel(race, this.wallMask(e), def.id.includes("stone"));
      else obj = buildingModel({ id: def?.id ?? k.defId, category: def?.category ?? "residential", w: f.w, h: f.h, race, color: this.colorOf(e), wall: !!def?.wall, gate: !!def?.gate, tier: w.get(e, BuildingState)?.tier ?? 0 });
      const plinth = new THREE.Mesh(new THREE.BoxGeometry(f.w * 0.98, 0.6, f.h * 0.98), mat(styleOf(race).trim));
      plinth.position.y = -0.28;
      plinth.receiveShadow = true;
      obj.add(plinth);
      if (w.has(e, Construction)) obj.add(scaffold(f.w, f.h));
    } else if (k.category === "unit") {
      rig = unitModel(this.session.unitDef(e)?.tags ?? [], race, this.colorOf(e));
      obj = rig.root;
    } else if (k.category === "creature") {
      const def = creatureDef(this.session, e);
      rig = creatureModel({ name: def?.name ?? "beast", size: def?.size ?? "medium", movement: def?.movement ?? "ground", tags: def?.tags ?? [] });
      obj = rig.root;
    } else {
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2;
        const stone = new THREE.Mesh(new THREE.BoxGeometry(0.35, 1.6, 0.25), mat(0xc8c2b0));
        stone.position.set(Math.cos(a) * 1.3, 0.8, Math.sin(a) * 1.3);
        stone.rotation.y = -a;
        stone.castShadow = true;
        obj.add(stone);
      }
      const glyph = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.6, 0.05, 24), mat(0xf2d27a, { emissive: 0xc9a227 }));
      glyph.position.y = 0.05;
      obj.add(glyph);
    }
    obj.traverse((o) => (o.userData.entity = e));
    this.group.add(obj);
    return { obj, signature, kind: k.category, rig, last: { ...this.renderPos(e) }, heading: 0, phase: (e * 0.37) % 6.28 };
  }

  /** Brings every model up to date with the simulation (call once a frame). */
  update(dt: number, camera: THREE.Camera, selected: ReadonlySet<Entity>) {
    this.time += dt / 1000;
    this.frameNo++;
    this.windUniform.value = this.time;
    if (this.session.mapVersion !== this.mapVersion) {
      this.mapVersion = this.session.mapVersion;
      this.buildScenery();
    }
    if (this.session.territoryVersion !== this.territoryVersion) {
      this.territoryVersion = this.session.territoryVersion;
      this.paintTerrain();
    }
    this.drawEntities(dt, camera, selected);
    this.drawProjectiles();
    this.stepBodies(dt);
    if (this.water && this.frameNo % 2 === 0) {
      const pos = this.water.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) pos.setY(i, -0.15 + Math.sin(this.time * 1.2 + pos.getX(i) * 0.35 + pos.getZ(i) * 0.2) * 0.05);
      pos.needsUpdate = true;
    }
  }

  private drawEntities(dt: number, camera: THREE.Camera, selected: ReadonlySet<Entity>) {
    const w = this.session.world;
    const seen = new Set<Entity>();
    for (const e of w.query(Kind, Position)) {
      seen.add(e);
      const signature = this.signatureOf(e);
      let s = this.shown.get(e);
      if (s && s.signature !== signature) {
        this.group.remove(s.obj);
        s = undefined;
      }
      if (!s) {
        s = this.createShown(e, signature);
        this.shown.set(e, s);
      }
      const k = w.get(e, Kind)!;
      if (k.category === "building") {
        const f = w.get(e, Footprint)!;
        const cx = f.x + f.w / 2;
        const cy = f.y + f.h / 2;
        let sum = 0;
        for (const [ax, ay] of [[f.x, f.y], [f.x + f.w, f.y], [f.x, f.y + f.h], [f.x + f.w, f.y + f.h], [cx, cy]] as const) sum += this.heightAt(ax, ay);
        s.obj.position.set(cx, Math.max(0, sum / 5), cy);
        const c = w.get(e, Construction);
        s.obj.scale.y = c && c.kind === "build" ? Math.max(0.08, c.work / Math.max(1, c.total)) : 1;
      } else {
        const p = this.renderPos(e);
        const dx = p.x - s.last.x;
        const dy = p.y - s.last.y;
        const moving = Math.hypot(dx, dy) > 0.0005;
        if (moving) s.heading = Math.atan2(dx, dy);
        s.obj.rotation.y = THREE.MathUtils.lerp(s.obj.rotation.y, s.heading, 0.25);
        s.last = { ...p };
        const flying = (s.rig as CreatureRig | undefined)?.flying || (this.session.unitDef(e)?.tags ?? []).includes("flying");
        s.obj.position.set(p.x, Math.max(0, this.heightAt(p.x, p.y)) + (flying ? 2.2 + Math.sin(this.time * 2 + s.phase) * 0.15 : 0), p.y);
        if (s.rig) {
          s.phase += dt * (moving ? 0.012 : 0.003);
          const ph = s.phase;
          s.rig.legs.forEach((leg, i) => {
            if (flying) leg.rotation.z = Math.sin(this.time * 10 + ph) * 0.6 * (i % 2 ? 1 : -1);
            else leg.rotation.x = moving ? Math.sin(ph * 3 + (i % 2) * Math.PI) * 0.6 : 0;
          });
          const arm = (s.rig as UnitRig).arm;
          const h = w.get(e, Health);
          const hit = !!h && h.current < h.max;
          if (arm) arm.rotation.x = hit && !moving ? Math.sin(this.time * 9 + ph) * 0.8 : moving ? Math.sin(ph * 3) * 0.3 : 0;
        }
      }
      this.decorate(e, s, selected.has(e), camera);
    }
    for (const [e, s] of this.shown) {
      if (seen.has(e)) continue;
      this.shown.delete(e);
      if (s.kind === "building") this.collapse(s);
      else if (s.kind === "unit" || s.kind === "creature") this.fall(s);
      else this.group.remove(s.obj);
    }
  }

  /** Selection ring and health bar. */
  private decorate(e: Entity, s: Shown, selected: boolean, camera: THREE.Camera) {
    const w = this.session.world;
    const h = w.get(e, Health);
    const hurt = !!h && h.current < h.max;
    const own = w.get(e, Ownership)?.player === this.player;
    if (selected && !s.ring) {
      const f = w.get(e, Footprint);
      const r = f ? Math.max(f.w, f.h) * 0.7 : 0.45;
      s.ring = new THREE.Mesh(new THREE.RingGeometry(r * 0.85, r, 32), new THREE.MeshBasicMaterial({ color: own ? 0x9fe07a : 0xe0503a, transparent: true, opacity: 0.85, depthWrite: false }));
      s.ring.rotation.x = -Math.PI / 2;
      s.ring.position.y = 0.06;
      s.obj.add(s.ring);
    } else if (!selected && s.ring) {
      s.obj.remove(s.ring);
      s.ring = undefined;
    }
    if ((selected || hurt) && h) {
      if (!s.bar) {
        s.bar = new THREE.Group();
        const back = new THREE.Mesh(new THREE.PlaneGeometry(1, 0.1), new THREE.MeshBasicMaterial({ color: 0x1a1410, depthTest: false }));
        const front = new THREE.Mesh(new THREE.PlaneGeometry(1, 0.1), new THREE.MeshBasicMaterial({ color: 0x9fe07a, depthTest: false }));
        front.position.z = 0.001;
        front.name = "front";
        s.bar.add(back, front);
        s.bar.renderOrder = 10;
        this.group.add(s.bar);
      }
      const frac = Math.max(0, h.current / h.max);
      const front = s.bar.getObjectByName("front") as THREE.Mesh;
      front.scale.x = frac;
      front.position.x = -(1 - frac) / 2;
      (front.material as THREE.MeshBasicMaterial).color.setHex(frac > 0.5 ? 0x9fe07a : frac > 0.25 ? 0xe0b03a : 0xe0503a);
      const top = s.kind === "building" ? 2.8 : ((s.rig as UnitRig | undefined)?.height ?? 1) + 0.4;
      s.bar.position.set(s.obj.position.x, s.obj.position.y + top * s.obj.scale.y, s.obj.position.z);
      // Face the camera (in the layer's frame).
      const q = new THREE.Quaternion();
      camera.getWorldQuaternion(q);
      const parent = new THREE.Quaternion();
      this.group.getWorldQuaternion(parent);
      s.bar.quaternion.copy(parent.invert().multiply(q));
      s.bar.scale.setScalar(s.kind === "building" ? 1.6 : 0.8);
    } else if (s.bar) {
      this.group.remove(s.bar);
      s.bar = undefined;
    }
  }

  // ───────────── Visual physics ─────────────

  private fall(s: Shown) {
    if (s.bar) this.group.remove(s.bar);
    if (s.ring) s.obj.remove(s.ring);
    const side = (s.phase * 1000) % 2 < 1 ? -1 : 1;
    this.bodies.push({ obj: s.obj, vel: new THREE.Vector3(side * 0.6, 1.6, 0.2), spin: new THREE.Vector3(0, 0, side * 4.5), life: 5, settled: false, fade: true });
  }

  private collapse(s: Shown) {
    if (s.bar) this.group.remove(s.bar);
    s.obj.updateMatrixWorld(true);
    const box = new THREE.Box3();
    // In the layer's own frame (so it works however the layer is placed in the world).
    s.obj.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.geometry.computeBoundingBox();
      const b = m.geometry.boundingBox!.clone();
      const rel = new THREE.Matrix4().copy(this.group.matrixWorld).invert().multiply(m.matrixWorld);
      box.union(b.applyMatrix4(rel));
    });
    const size = box.getSize(new THREE.Vector3());
    const centre = box.getCenter(new THREE.Vector3());
    this.group.remove(s.obj);
    const n = Math.min(40, Math.max(8, Math.round(size.x * size.z * 3)));
    const pieces = [mat(0x8a857c), mat(0x6b4a2e), mat(0x8e3b2e), mat(0x5a5550)];
    let seed = s.phase * 997;
    const rnd = () => ((seed = (seed * 9301 + 49297) % 233280), seed / 233280);
    for (let i = 0; i < n; i++) {
      const piece = new THREE.Mesh(new THREE.BoxGeometry(0.1 + rnd() * 0.25, 0.08 + rnd() * 0.2, 0.1 + rnd() * 0.25), pieces[i % pieces.length]);
      piece.castShadow = true;
      piece.position.set(centre.x + (rnd() - 0.5) * size.x * 0.8, box.min.y + rnd() * size.y, centre.z + (rnd() - 0.5) * size.z * 0.8);
      this.group.add(piece);
      const out = new THREE.Vector3(piece.position.x - centre.x, 0, piece.position.z - centre.z).normalize().multiplyScalar(1 + rnd() * 2.5);
      this.bodies.push({ obj: piece, vel: new THREE.Vector3(out.x, 2 + rnd() * 3.5, out.z), spin: new THREE.Vector3(rnd() * 8 - 4, rnd() * 8 - 4, rnd() * 8 - 4), life: 7 + rnd() * 3, settled: false, fade: true });
    }
    for (let i = 0; i < 10; i++) {
      const dust = new THREE.Mesh(new THREE.SphereGeometry(0.4 + rnd() * 0.5, 6, 4), new THREE.MeshStandardMaterial({ color: 0xa89a86, transparent: true, opacity: 0.45, depthWrite: false }));
      dust.position.set(centre.x + (rnd() - 0.5) * size.x, box.min.y + 0.3, centre.z + (rnd() - 0.5) * size.z);
      this.group.add(dust);
      this.bodies.push({ obj: dust, vel: new THREE.Vector3((rnd() - 0.5) * 0.8, 0.9 + rnd(), (rnd() - 0.5) * 0.8), spin: new THREE.Vector3(), life: 2.5, settled: false, fade: true, dust: true });
    }
  }

  /** Gravity, bounces on the terrain, friction, rest, then fading away. */
  stepBodies(dt: number) {
    const sdt = dt / 1000;
    for (const b of this.bodies) {
      b.life -= sdt;
      if (!b.settled) {
        if (!b.dust) b.vel.y += GRAVITY * sdt;
        b.obj.position.addScaledVector(b.vel, sdt);
        b.obj.rotation.x += b.spin.x * sdt;
        b.obj.rotation.y += b.spin.y * sdt;
        b.obj.rotation.z += b.spin.z * sdt;
        const ground = Math.max(0, this.heightAt(b.obj.position.x, b.obj.position.z));
        if (!b.dust && b.obj.position.y <= ground) {
          b.obj.position.y = ground;
          if (Math.abs(b.vel.y) < 1.2) {
            b.settled = true;
            if (b.spin.z !== 0 && b.obj.children.length) b.obj.rotation.z = (Math.sign(b.spin.z) * Math.PI) / 2;
          } else {
            b.vel.y *= -0.32;
            b.vel.x *= 0.6;
            b.vel.z *= 0.6;
            b.spin.multiplyScalar(0.5);
          }
        }
        if (b.dust) b.obj.scale.multiplyScalar(1 + sdt * 0.8);
      }
      if (b.fade && b.life < 1.2) {
        b.obj.traverse((o) => {
          const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
          if (!m) return;
          if (!o.userData.faded) {
            (o as THREE.Mesh).material = m.clone();
            o.userData.faded = true;
          }
          const mm = (o as THREE.Mesh).material as THREE.MeshStandardMaterial;
          mm.transparent = true;
          mm.opacity = Math.max(0, b.life / 1.2) * (b.dust ? 0.45 : 1);
        });
      }
    }
    for (const b of this.bodies) if (b.life <= 0) this.group.remove(b.obj);
    this.bodies = this.bodies.filter((b) => b.life > 0);
  }

  /** Arrows and bolts fly true arcs from the archer to the mark; spent arrows drop. */
  private drawProjectiles() {
    const w = this.session.world;
    const live = new Set<Entity>();
    for (const e of w.query(Projectile)) {
      live.add(e);
      const p = w.get(e, Projectile)!;
      const x = p.x / 1000;
      const y = p.y / 1000;
      let shot = this.projectiles.get(e);
      if (!shot) {
        const mesh = p.kind === "bolt" ? new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 6), mat(0xc8a8ff, { emissive: 0x9b7bd8 })) : new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.6, 4), mat(0xe8e2d0));
        if (p.kind !== "bolt") mesh.geometry.rotateX(Math.PI / 2);
        mesh.castShadow = true;
        this.group.add(mesh);
        shot = { mesh, total: Math.hypot(p.tx / 1000 - x, p.ty / 1000 - y) || 1, sh: Math.max(0, this.heightAt(x, y)) + 1 };
        this.projectiles.set(e, shot);
      }
      const tx = p.tx / 1000;
      const ty = p.ty / 1000;
      const t = THREE.MathUtils.clamp(1 - Math.hypot(tx - x, ty - y) / shot.total, 0, 1);
      const groundEnd = Math.max(0, this.heightAt(tx, ty)) + 0.8;
      const arc = p.kind === "bolt" ? 0.6 : Math.min(4, shot.total * 0.25);
      const prev = shot.mesh.position.clone();
      shot.mesh.position.set(x, shot.sh * (1 - t) + groundEnd * t + 4 * arc * t * (1 - t), y);
      if (p.kind !== "bolt" && prev.lengthSq() > 0) {
        const ahead = shot.mesh.position.clone().multiplyScalar(2).sub(prev);
        shot.mesh.lookAt(this.group.localToWorld(ahead));
      }
    }
    for (const [e, shot] of this.projectiles) {
      if (live.has(e)) continue;
      this.projectiles.delete(e);
      if (shot.mesh.geometry instanceof THREE.CylinderGeometry) this.bodies.push({ obj: shot.mesh, vel: new THREE.Vector3(0, -2, 0), spin: new THREE.Vector3(), life: 3, settled: false, fade: true });
      else this.group.remove(shot.mesh);
    }
  }

  /** Arc height of a projectile part-way (t from 0 to 1) along its flight (exposed for tests). */
  static arc(start: number, end: number, distance: number, t: number, kind: "arrow" | "bolt") {
    const arc = kind === "bolt" ? 0.6 : Math.min(4, distance * 0.25);
    return start * (1 - t) + end * t + 4 * arc * t * (1 - t);
  }

  // ───────────── Picking and the placement preview ─────────────

  /** Everything that can be clicked: models and the land. */
  pickables(): THREE.Object3D[] {
    return [...[...this.shown.values()].map((s) => s.obj), ...(this.terrainMesh ? [this.terrainMesh] : []), ...[...this.chunks.values()].map((c) => c.mesh)];
  }

  /** The tile under a ray, and the entity there if a model was hit. */
  pick(raycaster: THREE.Raycaster): { wx: number; wy: number; entity?: Entity } | null {
    // Models move every frame; pick against where they are now, not where they were last drawn.
    this.group.updateMatrixWorld(true);
    const hits = raycaster.intersectObjects(this.pickables(), true);
    for (const hit of hits) {
      const e = hit.object.userData.entity as Entity | undefined;
      if (e !== undefined && this.session.world.isAlive(e)) {
        const pos = this.session.world.get(e, Position)!;
        return { wx: pos.x / 1000, wy: pos.y / 1000, entity: e };
      }
      if (hit.object === this.terrainMesh || hit.object.userData.land) {
        const local = this.group.worldToLocal(hit.point.clone());
        return { wx: local.x, wy: local.z };
      }
    }
    // Over water: the water level.
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0.15).applyMatrix4(this.group.matrixWorld);
    const pt = new THREE.Vector3();
    if (raycaster.ray.intersectPlane(plane, pt)) {
      const local = this.group.worldToLocal(pt);
      return { wx: local.x, wy: local.z };
    }
    return null;
  }

  /** Where an entity is on screen (CSS pixels), or null when out of view. */
  screenOf(e: Entity, camera: THREE.Camera, width: number, height: number): { x: number; y: number } | null {
    const s = this.shown.get(e);
    if (!s) return null;
    const v = s.obj.getWorldPosition(new THREE.Vector3()).project(camera);
    if (v.z > 1 || v.z < -1) return null;
    return { x: ((v.x + 1) / 2) * width, y: ((1 - v.y) / 2) * height };
  }

  shownCount() {
    return this.shown.size;
  }

  rebuildGhost(controller: GameController) {
    for (const c of [...this.ghost.children]) this.ghost.remove(c);
    const def = controller.placementDef();
    if (!def) return;
    const at = controller.placementOrigin();
    const race = this.session.players[this.player]!.civ.race;
    const model = def.wall
      ? wallModel(race, 0, def.id.includes("stone"))
      : buildingModel({ id: def.id, category: def.category, w: at?.w ?? def.footprint.w, h: at?.h ?? def.footprint.h, race, color: PLAYER_COLORS[this.player]!, gate: !!def.gate, tier: 0 });
    model.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.material = new THREE.MeshStandardMaterial({ color: 0x9fe07a, transparent: true, opacity: 0.5, depthWrite: false });
      m.castShadow = false;
    });
    this.ghost.add(model);
  }

  updateGhost(controller: GameController) {
    const at = controller.placementOrigin();
    if (!controller.placement || !at || this.ghost.children.length === 0) {
      this.ghost.visible = false;
      return;
    }
    this.ghost.visible = true;
    const ok = controller.placementCheck?.check.ok ?? false;
    this.ghost.position.set(at.x + at.w / 2, Math.max(0, this.heightAt(at.x + at.w / 2, at.y + at.h / 2)), at.y + at.h / 2);
    this.ghost.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      if (m && (o as THREE.Mesh).isMesh) m.color.setHex(ok ? 0x9fe07a : 0xe0503a);
    });
  }

  dispose() {
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m === this.terrainMesh || m === this.water) m.geometry.dispose();
    });
    for (const c of this.chunks.values()) this.dropChunk(c);
    this.chunks.clear();
    this.chunkMaterial.dispose();
    if (this.landParts) for (const v of Object.values(this.landParts)) v.dispose();
    this.group.removeFromParent();
  }
}

// ───────────── Camera rig ─────────────

/** A target on the ground (tile coordinates), a distance, a turn (yaw) and a tilt (pitch from straight down). */
export type GroundPose = { x: number; y: number; dist: number; yaw: number; pitch: number };

export class GroundCamera {
  view: GroundPose;
  goal: GroundPose;
  /** How far past the map's edges (in tiles) the view may travel: on the globe the land goes on. */
  roam = 0;
  constructor(start: GroundPose) {
    this.view = { ...start };
    this.goal = { ...start };
  }

  /** Eases towards the goal and returns the camera position and look-at point in the layer's frame. */
  step(dt: number, layer: GroundLayer, maxDist = MAX_DIST): { eye: THREE.Vector3; target: THREE.Vector3 } {
    const W = layer.session.map.width;
    const H = layer.session.map.height;
    this.goal.x = THREE.MathUtils.clamp(this.goal.x, -this.roam, W + this.roam);
    this.goal.y = THREE.MathUtils.clamp(this.goal.y, -this.roam, H + this.roam);
    this.goal.dist = THREE.MathUtils.clamp(this.goal.dist, MIN_DIST, maxDist);
    const k = 1 - Math.pow(0.0008, dt / 1000);
    for (const key of ["x", "y", "dist", "yaw", "pitch"] as const) this.view[key] += (this.goal[key] - this.view[key]) * k;
    const target = new THREE.Vector3(this.view.x, layer.surfaceAt(this.view.x, this.view.y), this.view.y);
    const eye = target.clone().add(new THREE.Vector3().setFromSphericalCoords(this.view.dist, this.view.pitch, this.view.yaw));
    const floor = layer.surfaceAt(eye.x, eye.z) + 1;
    if (eye.y < floor) eye.y = floor;
    return { eye, target };
  }

  /** Pans the goal by keys or edge scrolling (dx right, dz towards the viewer). */
  pan(dx: number, dz: number, speed: number) {
    const cos = Math.cos(this.goal.yaw);
    const sin = Math.sin(this.goal.yaw);
    // Right is (cos, −sin) and forward (into the screen) is (−sin, −cos) on the ground.
    this.goal.x += (dx * cos + dz * sin) * speed;
    this.goal.y += (-dx * sin + dz * cos) * speed;
  }
}
