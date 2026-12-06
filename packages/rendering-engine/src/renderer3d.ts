/**
 * The ground in 3D. The same simulation the 2D renderer draws, shown as a real 3D world:
 * height-mapped terrain from the map's elevation, water, sky, sunlight and soft shadows; forests,
 * rocks and crystals on their deposits; every building, wall, unit and creature as a procedural
 * model in its race's style, walking, flapping and swinging; and visual physics (arrows and bolts
 * in true arcs, the fallen tumbling to the ground, buildings collapsing into debris). The physics is
 * for the eye only: the game rules stay exact and replayable.
 *
 * It drives the same controller rules as the 2D renderer and offers the same methods to the game
 * view, so the two are interchangeable.
 */
import * as THREE from "three";
import { Sky } from "three/examples/jsm/objects/Sky.js";
import { BuildingState, Construction, Footprint, Health, Kind, Movement, Ownership, Position, Projectile, type Entity } from "@aetheryon/game-engine";
import { creatureDef, type GameSession } from "@aetheryon/simulation";
import { TERRAINS, terrainDef } from "@aetheryon/terrain-engine";
import type { CameraState } from "@aetheryon/camera-engine";
import { GameController } from "./controller";
import { buildingModel, creatureModel, mat, scaffold, scenery, styleOf, unitModel, wallModel, type CreatureRig, type UnitRig } from "./models3d";
import { PLAYER_COLORS } from "./palette";
import { localDriver, type CommandMode, type Formation, type PlacementMode, type RendererCallbacks, type RendererSettings, type SimulationDriver } from "./renderer";

/** Metres of elevation per world unit of height. */
const METRES_PER_UNIT = 230;
const MIN_DIST = 6;
const MAX_DIST = 150;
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
type Body = { obj: THREE.Object3D; vel: THREE.Vector3; spin: THREE.Vector3; life: number; settled: boolean; fade: boolean };

export class GameRenderer3D {
  private renderer: THREE.WebGLRenderer | null = null;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(42, 1, 0.1, 900);
  private sun = new THREE.DirectionalLight(0xfff1d8, 2.4);
  private controller: GameController;
  private host: HTMLElement | null = null;
  private raf = 0;
  private last = 0;
  private alpha = 0;
  private prevPos = new Map<Entity, { x: number; y: number }>();
  private shown = new Map<Entity, Shown>();
  private projectiles = new Map<Entity, { mesh: THREE.Mesh; sx: number; sy: number; sh: number; total: number }>();
  private bodies: Body[] = [];
  private heights: Float32Array;
  private terrainMesh: THREE.Mesh | null = null;
  private water: THREE.Mesh | null = null;
  private sceneryGroup = new THREE.Group();
  private ghost = new THREE.Group();
  private mapVersion = -1;
  private territoryVersion = -1;
  private time = 0;
  private windUniform = { value: 0 };
  private cleanup: (() => void)[] = [];
  private keys = new Set<string>();
  private pointer: { x: number; y: number } | null = null;
  private drag: { x: number; y: number; button: number; moved: boolean; yaw: number; pitch: number } | null = null;
  private boxEl: HTMLDivElement | null = null;
  private lastClick = 0;
  private ascendPull = 0;
  private hoverFrame = 0;
  // Camera: a target on the ground, seen from a distance, turned and tilted; smoothed towards goals.
  private view = { x: 0, y: 0, dist: 34, yaw: 0.6, pitch: 0.95 };
  private goal = { x: 0, y: 0, dist: 34, yaw: 0.6, pitch: 0.95 };
  private raycaster = new THREE.Raycaster();

  constructor(
    private readonly session: GameSession,
    private settings: RendererSettings,
    private readonly callbacks: RendererCallbacks = {},
    _assets?: unknown,
    private readonly player = 0,
    private readonly driver: SimulationDriver = localDriver(session),
  ) {
    this.controller = new GameController(session, driver, player, callbacks, (c) => {
      if (this.renderer) this.renderer.domElement.style.cursor = c;
    });
    this.heights = this.computeHeights();
    const c = session.capitalCentre(player);
    this.view.x = this.goal.x = c.x;
    this.view.y = this.goal.y = c.y;
    // Coming down from the planet: start high above, looking straight down, and swoop in.
    if (settings.arrival === "descend") {
      this.view.dist = MAX_DIST * 1.4;
      this.view.pitch = 0.12;
      this.goal.dist = 42;
    }
  }

  // ───────────── Lifecycle ─────────────

  async mount(host: HTMLElement): Promise<void> {
    this.host = host;
    const r = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    r.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    r.setSize(host.clientWidth, host.clientHeight);
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 0.9;
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.domElement.tabIndex = 0;
    r.domElement.style.outline = "none";
    host.appendChild(r.domElement);
    this.renderer = r;
    this.buildWorld();
    this.bindInput(r.domElement);
    const box = document.createElement("div");
    box.style.cssText = "position:absolute;border:1px solid #9fe07a;background:rgba(159,224,122,0.12);pointer-events:none;display:none";
    host.appendChild(box);
    this.boxEl = box;
    this.last = performance.now();
    const loop = (now: number) => {
      this.raf = requestAnimationFrame(loop);
      this.frame(Math.min(100, now - this.last));
      this.last = now;
    };
    this.raf = requestAnimationFrame(loop);
  }

  destroy(): void {
    cancelAnimationFrame(this.raf);
    for (const c of this.cleanup) c();
    this.cleanup = [];
    this.boxEl?.remove();
    if (this.renderer) {
      this.renderer.dispose();
      this.renderer.domElement.remove();
    }
    this.scene.traverse((o) => {
      if (o instanceof THREE.Mesh && o.geometry && !(o.geometry as { shared?: boolean }).shared) {
        // Shared geometries live in the model cache; only per-world meshes are disposed.
        if (o === this.terrainMesh || o === this.water) o.geometry.dispose();
      }
    });
  }

  updateSettings(s: Partial<RendererSettings>) {
    this.settings = { ...this.settings, ...s };
  }

  // ───────────── The game view's controls ─────────────

  getCamera(): CameraState {
    const host = this.host;
    const viewW = host?.clientWidth ?? 1;
    const viewH = host?.clientHeight ?? 1;
    // Pixels per tile at the target, as a top-down camera would have it (for the minimap frame).
    const visible = 2 * this.view.dist * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    return { cx: this.view.x, cy: this.view.y, zoom: viewH / visible, viewW, viewH, mapW: this.session.map.width, mapH: this.session.map.height };
  }

  centerOn(x: number, y: number) {
    this.goal.x = x;
    this.goal.y = y;
  }

  focusSelected(): boolean {
    const sel = this.controller.getSelection();
    if (sel.length === 0) return false;
    let x = 0;
    let y = 0;
    for (const e of sel) {
      const p = this.session.world.get(e, Position)!;
      x += p.x / 1000;
      y += p.y / 1000;
    }
    this.centerOn(x / sel.length, y / sel.length);
    return true;
  }

  jumpToCapital() {
    const c = this.session.capitalCentre(this.player);
    this.centerOn(c.x, c.y);
  }

  zoomBy(factor: number) {
    if (factor < 1 && this.goal.dist >= MAX_DIST * 0.999 && this.callbacks.onZoomOutLimit) return this.callbacks.onZoomOutLimit();
    this.goal.dist = THREE.MathUtils.clamp(this.goal.dist / factor, MIN_DIST, MAX_DIST);
  }

  getSelection(): Entity[] {
    return this.controller.getSelection();
  }

  setSelection(entities: Entity[]) {
    this.controller.setSelection(entities);
    this.emitSelection(null);
  }

  setPlacement(mode: PlacementMode | null) {
    this.controller.setPlacement(mode);
    this.rebuildGhost();
  }

  rotatePlacement() {
    this.controller.rotatePlacement();
    this.rebuildGhost();
  }

  setFormation(f: Formation) {
    this.controller.formation = f;
  }

  setCommandMode(mode: CommandMode | null) {
    this.controller.setCommandMode(mode);
  }

  orderSelected(order: "hold" | "stop" | "retreat") {
    this.controller.orderSelected(order);
  }

  // ───────────── The world ─────────────

  /** Ground height of every tile corner, from the map's elevation (water lies at zero). */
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
        // Water beds lie well below the water's surface (at −0.15).
        out[y * (W + 1) + x] = wet ? -0.55 : n ? sum / n : 0;
      }
    return out;
  }

  /** Terrain height at a point in tile coordinates (bilinear). */
  heightAt(x: number, y: number): number {
    const W = this.session.map.width;
    const H = this.session.map.height;
    const cx = THREE.MathUtils.clamp(x, 0, W);
    const cy = THREE.MathUtils.clamp(y, 0, H);
    const x0 = Math.min(W - 1, Math.floor(cx));
    const y0 = Math.min(H - 1, Math.floor(cy));
    const fx = cx - x0;
    const fy = cy - y0;
    const h = (xx: number, yy: number) => this.heights[yy * (W + 1) + xx]!;
    return (h(x0, y0) * (1 - fx) + h(x0 + 1, y0) * fx) * (1 - fy) + (h(x0, y0 + 1) * (1 - fx) + h(x0 + 1, y0 + 1) * fx) * fy;
  }

  private buildWorld() {
    const m = this.session.map;
    this.scene.background = new THREE.Color(0x9fc4e6);
    this.scene.fog = new THREE.Fog(0xb8d0e6, 60, 260);

    // Sky with the twin suns' light.
    const sky = new Sky();
    sky.scale.setScalar(800);
    const u = sky.material.uniforms;
    u.turbidity!.value = 6;
    u.rayleigh!.value = 1.6;
    u.mieCoefficient!.value = 0.006;
    u.mieDirectionalG!.value = 0.86;
    const sunDir = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(52), THREE.MathUtils.degToRad(140));
    u.sunPosition!.value.copy(sunDir);
    this.scene.add(sky);

    this.scene.add(new THREE.HemisphereLight(0xcfe4ff, 0x5a4a32, 0.9));
    this.sun.position.copy(sunDir).multiplyScalar(80);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.03;
    this.scene.add(this.sun, this.sun.target);
    const ember = new THREE.DirectionalLight(0xff9a6a, 0.35);
    ember.position.set(-40, 30, 60);
    this.scene.add(ember);

    // Terrain: one mesh, a vertex per tile corner, coloured by its terrain.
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
    this.terrainMesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: false }));
    this.terrainMesh.receiveShadow = true;
    this.scene.add(this.terrainMesh);
    this.paintTerrain();

    // Water: a gently moving sheet at sea level.
    const wg = new THREE.PlaneGeometry(W + 40, H + 40, 64, 64);
    wg.rotateX(-Math.PI / 2);
    wg.translate(W / 2, -0.15, H / 2);
    this.water = new THREE.Mesh(wg, new THREE.MeshStandardMaterial({ color: 0x2f6f96, roughness: 0.12, metalness: 0.25, transparent: true, opacity: 0.82 }));
    this.water.receiveShadow = true;
    this.scene.add(this.water);

    this.scene.add(this.sceneryGroup, this.ghost);
    this.buildScenery();
    this.mapVersion = this.session.mapVersion;
    this.territoryVersion = this.session.territoryVersion;
  }

  /** Terrain colours, slope and height shading, and each kingdom's land faintly tinted. */
  private paintTerrain() {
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
    for (let i = 0; i < pos.count; i++) {
      const x = Math.min(W - 1, Math.round(pos.getX(i)));
      const z = Math.min(H - 1, Math.round(pos.getZ(i)));
      const t = m.idx(x, z);
      c.setHex(TERRAINS[m.terrain[t]!]?.color ?? 0x6f9a4a).convertSRGBToLinear();
      // Steep ground shows rock; high ground carries snow.
      const slope = 1 - nrm.getY(i);
      c.lerp(new THREE.Color(0x6e6a66).convertSRGBToLinear(), Math.min(0.7, slope * 2.2));
      const y = pos.getY(i);
      if (y > 6.5) c.lerp(new THREE.Color(0xf2f4f6).convertSRGBToLinear(), Math.min(1, (y - 6.5) / 2));
      const jitter = ((Math.sin(x * 12.9898 + z * 78.233) * 43758.5453) % 1) * 0.06;
      c.multiplyScalar(0.94 + jitter);
      const owner = m.owner[t]!;
      if (owner >= 0) c.lerp(tint.setHex(PLAYER_COLORS[owner % PLAYER_COLORS.length]!).convertSRGBToLinear(), 0.1);
      col.setXYZ(i, c.r, c.g, c.b);
    }
    col.needsUpdate = true;
  }

  /** Forests, rocks, ore, crystals and herbs on their deposits; trees sway in the wind. */
  private buildScenery() {
    for (const child of [...this.sceneryGroup.children]) {
      this.sceneryGroup.remove(child);
      (child as THREE.InstancedMesh).dispose?.();
    }
    const m = this.session.map;
    const cold = this.session.generated.config.climate === "cold";
    const at = (x: number, y: number, seed: number) => {
      const j = Math.abs(Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453) % 1;
      return j;
    };
    const trees: THREE.Matrix4[] = [];
    const rocks: { m: THREE.Matrix4; kind: number }[] = [];
    const tmp = new THREE.Object3D();
    for (let y = 0; y < m.height; y++)
      for (let x = 0; x < m.width; x++) {
        const i = m.idx(x, y);
        const d = m.deposit[i]!;
        if (d === 0) continue;
        if (d === 1) {
          const n = 1 + (at(x, y, 1) > 0.55 ? 1 : 0);
          for (let k = 0; k < n; k++) {
            const px = x + 0.2 + at(x, y, 2 + k) * 0.6;
            const py = y + 0.2 + at(x, y, 5 + k) * 0.6;
            tmp.position.set(px, this.heightAt(px, py), py);
            const s = 0.8 + at(x, y, 9 + k) * 0.7;
            tmp.scale.set(s, s * (0.9 + at(x, y, 11) * 0.5), s);
            tmp.rotation.set(0, at(x, y, 13) * 6.28, 0);
            tmp.updateMatrix();
            trees.push(tmp.matrix.clone());
          }
        } else if (d >= 2 && d <= 6) {
          const px = x + 0.5;
          const py = y + 0.5;
          tmp.position.set(px, this.heightAt(px, py) + (d === 5 ? 0.2 : 0.05), py);
          const s = d === 6 ? 0.8 : 0.7 + at(x, y, 3) * 0.6;
          tmp.scale.set(s, s * (0.7 + at(x, y, 4) * 0.4), s);
          tmp.rotation.set(at(x, y, 6), at(x, y, 7) * 6.28, at(x, y, 8));
          tmp.updateMatrix();
          rocks.push({ m: tmp.matrix.clone(), kind: d });
        }
      }
    // Trees: trunks and crowns (conifers in cold lands, broadleaf elsewhere), with wind in the leaves.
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
    const rockKinds: Record<number, THREE.Material> = {
      2: mat(0x9a948a),
      3: mat(0x8a4a3a, { metal: 0.3 }),
      4: mat(0xb8a24a, { metal: 0.6, rough: 0.4 }),
      5: mat(0xb89bff, { emissive: 0x6a4ac8, rough: 0.3 }),
      6: mat(0x6a9a3a),
    };
    for (const [kind, material] of Object.entries(rockKinds)) {
      const list = rocks.filter((r) => r.kind === Number(kind));
      if (!list.length) continue;
      const g = Number(kind) === 5 ? scenery.crystal() : Number(kind) === 6 ? scenery.bush() : scenery.rock();
      const im = new THREE.InstancedMesh(g, material, list.length);
      list.forEach((r, k) => im.setMatrixAt(k, r.m));
      im.castShadow = true;
      im.receiveShadow = true;
      this.sceneryGroup.add(im);
    }
  }

  // ───────────── Entities ─────────────

  private snapshotPositions() {
    this.prevPos.clear();
    for (const e of this.session.world.query(Movement, Position)) {
      const p = this.session.world.get(e, Position)!;
      this.prevPos.set(e, { x: p.x, y: p.y });
    }
  }

  private renderPos(e: Entity) {
    const p = this.session.world.get(e, Position)!;
    const prev = this.prevPos.get(e);
    if (!prev) return { x: p.x / 1000, y: p.y / 1000 };
    return { x: (prev.x + (p.x - prev.x) * this.alpha) / 1000, y: (prev.y + (p.y - prev.y) * this.alpha) / 1000 };
  }

  private colorOf(e: Entity): number {
    const o = this.session.world.get(e, Ownership);
    return o && o.player >= 0 ? PLAYER_COLORS[o.player % PLAYER_COLORS.length]! : 0x8a8a8a;
  }

  /** Which way a wall tile joins its neighbours. */
  private wallMask(e: Entity): number {
    const w = this.session.world;
    const f = w.get(e, Footprint)!;
    let mask = 0;
    const at = (x: number, y: number) => {
      const id = this.session.map.inBounds(x, y) ? this.session.occupancy[this.session.map.idx(x, y)]! : 0;
      if (id <= 0) return false;
      const d = this.session.defOf(id);
      return !!d && (!!d.wall || !!d.gate);
    };
    if (at(f.x + 1, f.y)) mask |= 1;
    if (at(f.x, f.y + 1)) mask |= 2;
    if (at(f.x - 1, f.y)) mask |= 4;
    if (at(f.x, f.y - 1)) mask |= 8;
    return mask;
  }

  private signatureOf(e: Entity): string {
    const w = this.session.world;
    const k = w.get(e, Kind)!;
    const own = w.get(e, Ownership)?.player ?? -1;
    if (k.category === "building") {
      const c = w.get(e, Construction);
      const tier = w.get(e, BuildingState)?.tier ?? 0;
      const def = this.session.defOf(e);
      return `b|${k.defId}|${k.civ ?? ""}|${own}|${tier}|${c ? "c" : ""}|${def?.wall ? this.wallMask(e) : ""}`;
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
      const tier = w.get(e, BuildingState)?.tier ?? 0;
      if (def?.wall) obj = wallModel(race, this.wallMask(e), def.id.includes("stone"));
      else obj = buildingModel({ id: def?.id ?? k.defId, category: def?.category ?? "residential", w: f.w, h: f.h, race, color: this.colorOf(e), wall: !!def?.wall, gate: !!def?.gate, tier });
      // A stone plinth levels the ground beneath it.
      const plinth = new THREE.Mesh(new THREE.BoxGeometry(f.w * 0.98, 0.6, f.h * 0.98), mat(styleOf(race).trim));
      plinth.position.y = -0.28;
      plinth.receiveShadow = true;
      obj.add(plinth);
      if (w.has(e, Construction)) obj.add(scaffold(f.w, f.h));
    } else if (k.category === "unit") {
      const tags = this.session.unitDef(e)?.tags ?? [];
      rig = unitModel(tags, race, this.colorOf(e));
      obj = rig.root;
    } else if (k.category === "creature") {
      const def = creatureDef(this.session, e);
      rig = creatureModel({ name: def?.name ?? "beast", size: def?.size ?? "medium", movement: def?.movement ?? "ground", tags: def?.tags ?? [] });
      obj = rig.root;
    } else {
      // An ancient sanctuary: a ring of standing stones about a glowing glyph.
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
    this.scene.add(obj);
    const p = this.renderPos(e);
    return { obj, signature, kind: k.category, rig, last: { ...p }, heading: 0, phase: (e * 0.37) % 6.28 };
  }

  private drawEntities(dt: number) {
    const w = this.session.world;
    const seen = new Set<Entity>();
    const selected = new Set(this.controller.getSelection());
    for (const e of w.query(Kind, Position)) {
      seen.add(e);
      const signature = this.signatureOf(e);
      let s = this.shown.get(e);
      if (s && s.signature !== signature) {
        this.scene.remove(s.obj);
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
        // Rest on the mean ground beneath the footprint.
        let sum = 0;
        for (const [ax, ay] of [[f.x, f.y], [f.x + f.w, f.y], [f.x, f.y + f.h], [f.x + f.w, f.y + f.h], [cx, cy]] as const) sum += this.heightAt(ax, ay);
        s.obj.position.set(cx, Math.max(0, sum / 5), cy);
        // A building under construction rises as the work is done.
        const c = w.get(e, Construction);
        const grow = c && c.kind === "build" ? Math.max(0.08, c.work / Math.max(1, c.total)) : 1;
        s.obj.scale.y = grow;
      } else {
        const p = this.renderPos(e);
        const dx = p.x - s.last.x;
        const dy = p.y - s.last.y;
        const moving = Math.hypot(dx, dy) > 0.0005;
        if (moving) s.heading = Math.atan2(dx, dy);
        s.obj.rotation.y = THREE.MathUtils.lerp(s.obj.rotation.y, s.heading, 0.25);
        s.last = { ...p };
        const flying = (s.rig as CreatureRig | undefined)?.flying || (this.session.unitDef(e)?.tags ?? []).includes("flying");
        const ground = this.heightAt(p.x, p.y);
        s.obj.position.set(p.x, Math.max(0, ground) + (flying ? 2.2 + Math.sin(this.time * 2 + s.phase) * 0.15 : 0), p.y);
        // Walking legs, beating wings, a swinging weapon arm when fighting.
        if (s.rig) {
          s.phase += dt * (moving ? 0.012 : 0.003);
          s.rig.legs.forEach((leg, i) => {
            if (flying) leg.rotation.z = Math.sin(this.time * 10 + s!.phase) * 0.6 * (i % 2 ? 1 : -1);
            else leg.rotation.x = moving ? Math.sin(s!.phase * 3 + (i % 2) * Math.PI) * 0.6 : 0;
          });
          const arm = (s.rig as UnitRig).arm;
          const hit = (w.get(e, Health)?.current ?? 1) < (w.get(e, Health)?.max ?? 1);
          if (arm) arm.rotation.x = hit && !moving ? Math.sin(this.time * 9 + s.phase) * 0.8 : moving ? Math.sin(s.phase * 3) * 0.3 : 0;
        }
      }
      this.decorate(e, s, selected.has(e));
    }
    // What has gone: the fallen tumble, buildings collapse into debris.
    for (const [e, s] of this.shown) {
      if (seen.has(e)) continue;
      this.shown.delete(e);
      if (s.kind === "building") this.collapse(s);
      else if (s.kind === "unit" || s.kind === "creature") this.fall(s);
      else this.scene.remove(s.obj);
    }
  }

  /** Selection ring and health bar. */
  private decorate(e: Entity, s: Shown, selected: boolean) {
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
        this.scene.add(s.bar);
      }
      const frac = Math.max(0, h.current / h.max);
      const front = s.bar.getObjectByName("front") as THREE.Mesh;
      front.scale.x = frac;
      front.position.x = -(1 - frac) / 2;
      (front.material as THREE.MeshBasicMaterial).color.setHex(frac > 0.5 ? 0x9fe07a : frac > 0.25 ? 0xe0b03a : 0xe0503a);
      const top = s.kind === "building" ? 2.8 : ((s.rig as UnitRig | undefined)?.height ?? 1) + 0.4;
      s.bar.position.set(s.obj.position.x, s.obj.position.y + top * s.obj.scale.y, s.obj.position.z);
      s.bar.quaternion.copy(this.camera.quaternion);
      s.bar.scale.setScalar(s.kind === "building" ? 1.6 : 0.8);
    } else if (s.bar) {
      this.scene.remove(s.bar);
      s.bar = undefined;
    }
  }

  // ───────────── Visual physics ─────────────

  /** A fallen unit or creature topples over and lies still a while before fading. */
  private fall(s: Shown) {
    if (s.bar) this.scene.remove(s.bar);
    if (s.ring) s.obj.remove(s.ring);
    const side = Math.random() < 0.5 ? -1 : 1;
    this.bodies.push({ obj: s.obj, vel: new THREE.Vector3(side * 0.6, 1.6, 0.2), spin: new THREE.Vector3(0, 0, side * 4.5), life: 5, settled: false, fade: true });
  }

  /** A building gone (destroyed or demolished) collapses into tumbling debris and dust. */
  private collapse(s: Shown) {
    if (s.bar) this.scene.remove(s.bar);
    const box = new THREE.Box3().setFromObject(s.obj);
    const size = box.getSize(new THREE.Vector3());
    const centre = box.getCenter(new THREE.Vector3());
    this.scene.remove(s.obj);
    const n = Math.min(40, Math.max(8, Math.round(size.x * size.z * 3)));
    const pieces = [mat(0x8a857c), mat(0x6b4a2e), mat(0x8e3b2e), mat(0x5a5550)];
    for (let i = 0; i < n; i++) {
      const piece = new THREE.Mesh(new THREE.BoxGeometry(0.1 + Math.random() * 0.25, 0.08 + Math.random() * 0.2, 0.1 + Math.random() * 0.25), pieces[i % pieces.length]);
      piece.castShadow = true;
      piece.position.set(centre.x + (Math.random() - 0.5) * size.x * 0.8, box.min.y + Math.random() * size.y, centre.z + (Math.random() - 0.5) * size.z * 0.8);
      this.scene.add(piece);
      const out = new THREE.Vector3(piece.position.x - centre.x, 0, piece.position.z - centre.z).normalize().multiplyScalar(1 + Math.random() * 2.5);
      this.bodies.push({ obj: piece, vel: new THREE.Vector3(out.x, 2 + Math.random() * 3.5, out.z), spin: new THREE.Vector3(Math.random() * 8 - 4, Math.random() * 8 - 4, Math.random() * 8 - 4), life: 7 + Math.random() * 3, settled: false, fade: true });
    }
    for (let i = 0; i < 10; i++) {
      const dust = new THREE.Mesh(new THREE.SphereGeometry(0.4 + Math.random() * 0.5, 6, 4), new THREE.MeshStandardMaterial({ color: 0xa89a86, transparent: true, opacity: 0.45, depthWrite: false }));
      dust.position.set(centre.x + (Math.random() - 0.5) * size.x, box.min.y + 0.3, centre.z + (Math.random() - 0.5) * size.z);
      this.scene.add(dust);
      this.bodies.push({ obj: dust, vel: new THREE.Vector3((Math.random() - 0.5) * 0.8, 0.9 + Math.random(), (Math.random() - 0.5) * 0.8), spin: new THREE.Vector3(), life: 2.5, settled: false, fade: true });
    }
  }

  /** Gravity, bounces on the terrain, friction, rest, then fading away. */
  private stepBodies(dt: number) {
    const sdt = dt / 1000;
    for (const b of this.bodies) {
      b.life -= sdt;
      const isDust = (b.obj as THREE.Mesh).material instanceof THREE.MeshStandardMaterial && ((b.obj as THREE.Mesh).material as THREE.MeshStandardMaterial).opacity === 0.45 && !b.settled && b.spin.lengthSq() === 0;
      if (!b.settled) {
        if (!isDust) b.vel.y += GRAVITY * sdt;
        b.obj.position.addScaledVector(b.vel, sdt);
        b.obj.rotation.x += b.spin.x * sdt;
        b.obj.rotation.y += b.spin.y * sdt;
        b.obj.rotation.z += b.spin.z * sdt;
        const ground = Math.max(0, this.heightAt(b.obj.position.x, b.obj.position.z));
        if (b.obj.position.y <= ground && !isDust) {
          b.obj.position.y = ground;
          if (Math.abs(b.vel.y) < 1.2) {
            b.settled = true;
            // Lie flat after the fall.
            if (b.spin.z !== 0 && b.obj.children.length) b.obj.rotation.z = Math.sign(b.spin.z) * Math.PI / 2;
          } else {
            b.vel.y *= -0.32;
            b.vel.x *= 0.6;
            b.vel.z *= 0.6;
            b.spin.multiplyScalar(0.5);
          }
        }
        if (isDust) b.obj.scale.multiplyScalar(1 + sdt * 0.8);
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
          mm.opacity = Math.max(0, b.life / 1.2) * (isDust ? 0.45 : 1);
        });
      }
    }
    for (const b of this.bodies.filter((x) => x.life <= 0)) this.scene.remove(b.obj);
    this.bodies = this.bodies.filter((b) => b.life > 0);
  }

  /** Arrows and bolts fly true arcs from the archer to the mark; spent arrows stick in the ground. */
  private drawProjectiles() {
    const w = this.session.world;
    const live = new Set<Entity>();
    for (const e of w.query(Projectile)) {
      live.add(e);
      const p = w.get(e, Projectile)!;
      let shot = this.projectiles.get(e);
      const x = p.x / 1000;
      const y = p.y / 1000;
      if (!shot) {
        const mesh =
          p.kind === "bolt"
            ? new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 6), mat(0xc8a8ff, { emissive: 0x9b7bd8 }))
            : new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.6, 4), mat(0xe8e2d0));
        if (p.kind !== "bolt") mesh.geometry.rotateX(Math.PI / 2);
        mesh.castShadow = true;
        this.scene.add(mesh);
        const total = Math.hypot(p.tx / 1000 - x, p.ty / 1000 - y) || 1;
        shot = { mesh, sx: x, sy: y, sh: Math.max(0, this.heightAt(x, y)) + 1, total };
        this.projectiles.set(e, shot);
      }
      const tx = p.tx / 1000;
      const ty = p.ty / 1000;
      const left = Math.hypot(tx - x, ty - y);
      const t = THREE.MathUtils.clamp(1 - left / shot.total, 0, 1);
      const groundEnd = Math.max(0, this.heightAt(tx, ty)) + 0.8;
      const arc = p.kind === "bolt" ? 0.6 : Math.min(4, shot.total * 0.25);
      const hgt = shot.sh * (1 - t) + groundEnd * t + 4 * arc * t * (1 - t);
      const prev = shot.mesh.position.clone();
      shot.mesh.position.set(x, hgt, y);
      if (p.kind !== "bolt" && prev.lengthSq() > 0) shot.mesh.lookAt(prev.multiplyScalar(-1).add(shot.mesh.position.clone().multiplyScalar(2)));
    }
    for (const [e, shot] of this.projectiles) {
      if (live.has(e)) continue;
      this.projectiles.delete(e);
      if (shot.mesh.geometry instanceof THREE.CylinderGeometry) {
        // The arrow drops where it struck and stays a moment.
        this.bodies.push({ obj: shot.mesh, vel: new THREE.Vector3(0, -2, 0), spin: new THREE.Vector3(), life: 3, settled: false, fade: true });
      } else this.scene.remove(shot.mesh);
    }
  }

  // ───────────── Placement preview ─────────────

  private rebuildGhost() {
    for (const c of [...this.ghost.children]) this.ghost.remove(c);
    const def = this.controller.placementDef();
    if (!def) return;
    const at = this.controller.placementOrigin();
    const w = at?.w ?? def.footprint.w;
    const h = at?.h ?? def.footprint.h;
    const model = def.wall ? wallModel(this.session.players[this.player]!.civ.race, 0, def.id.includes("stone")) : buildingModel({ id: def.id, category: def.category, w, h, race: this.session.players[this.player]!.civ.race, color: PLAYER_COLORS[this.player]!, gate: !!def.gate, tier: 0 });
    model.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.material = new THREE.MeshStandardMaterial({ color: 0x9fe07a, transparent: true, opacity: 0.5, depthWrite: false });
        m.castShadow = false;
      }
    });
    this.ghost.add(model);
  }

  private updateGhost() {
    const at = this.controller.placementOrigin();
    if (!this.controller.placement || !at || this.ghost.children.length === 0) {
      this.ghost.visible = false;
      return;
    }
    this.ghost.visible = true;
    const ok = this.controller.placementCheck?.check.ok ?? false;
    this.ghost.position.set(at.x + at.w / 2, Math.max(0, this.heightAt(at.x + at.w / 2, at.y + at.h / 2)), at.y + at.h / 2);
    this.ghost.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      if (m && (o as THREE.Mesh).isMesh) m.color.setHex(ok ? 0x9fe07a : 0xe0503a);
    });
  }

  // ───────────── Frame ─────────────

  private frame(dt: number) {
    const r = this.renderer;
    const host = this.host;
    if (!r || !host) return;
    this.time += dt / 1000;
    this.windUniform.value = this.time;
    if (r.domElement.width !== Math.floor(host.clientWidth * r.getPixelRatio()) || r.domElement.height !== Math.floor(host.clientHeight * r.getPixelRatio())) {
      r.setSize(host.clientWidth, host.clientHeight);
      this.camera.aspect = host.clientWidth / Math.max(1, host.clientHeight);
      this.camera.updateProjectionMatrix();
    }
    this.moveCamera(dt);
    this.alpha = this.driver.advance(dt, () => this.snapshotPositions());
    if (this.session.mapVersion !== this.mapVersion) {
      this.mapVersion = this.session.mapVersion;
      this.buildScenery();
    }
    if (this.session.territoryVersion !== this.territoryVersion) {
      this.territoryVersion = this.session.territoryVersion;
      this.paintTerrain();
    }
    if (this.hoverFrame++ % 6 === 0) this.controller.refreshPlacement(false);
    this.drawEntities(dt);
    this.drawProjectiles();
    this.stepBodies(dt);
    this.updateGhost();
    // Water swells.
    if (this.water && this.hoverFrame % 2 === 0) {
      const pos = this.water.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) pos.setY(i, -0.15 + Math.sin(this.time * 1.2 + pos.getX(i) * 0.35 + pos.getZ(i) * 0.2) * 0.05);
      pos.needsUpdate = true;
      this.water.geometry.computeVertexNormals();
    }
    r.render(this.scene, this.camera);
  }

  private moveCamera(dt: number) {
    const sdt = dt / 1000;
    let dx = 0;
    let dz = 0;
    if (this.keys.has("KeyA") || this.keys.has("ArrowLeft")) dx -= 1;
    if (this.keys.has("KeyD") || this.keys.has("ArrowRight")) dx += 1;
    if (this.keys.has("KeyW") || this.keys.has("ArrowUp")) dz -= 1;
    if (this.keys.has("KeyS") || this.keys.has("ArrowDown")) dz += 1;
    if (this.settings.edgeScroll && this.pointer && !this.drag && document.hasFocus() && this.host) {
      const m = 14;
      if (this.pointer.x < m) dx -= 1;
      if (this.pointer.x > this.host.clientWidth - m) dx += 1;
      if (this.pointer.y < m) dz -= 1;
      if (this.pointer.y > this.host.clientHeight - m) dz += 1;
    }
    if (dx || dz) {
      // Pan relative to where the camera looks.
      const speed = (this.settings.cameraSpeed / 900) * (this.goal.dist / 30) * 22 * sdt;
      const cos = Math.cos(this.goal.yaw);
      const sin = Math.sin(this.goal.yaw);
      // Right is (cos, −sin) and forward (into the screen) is (−sin, −cos) on the ground.
      this.goal.x += (dx * cos + dz * sin) * speed;
      this.goal.y += (-dx * sin + dz * cos) * speed;
    }
    if (this.keys.has("BracketLeft")) this.goal.yaw -= sdt * 1.4;
    if (this.keys.has("BracketRight")) this.goal.yaw += sdt * 1.4;
    const W = this.session.map.width;
    const H = this.session.map.height;
    this.goal.x = THREE.MathUtils.clamp(this.goal.x, 0, W);
    this.goal.y = THREE.MathUtils.clamp(this.goal.y, 0, H);
    // Smooth: every camera value eases towards its goal.
    const k = 1 - Math.pow(0.0008, sdt);
    for (const key of ["x", "y", "dist", "yaw", "pitch"] as const) this.view[key] += (this.goal[key] - this.view[key]) * k;
    const ground = Math.max(0, this.heightAt(this.view.x, this.view.y));
    const target = new THREE.Vector3(this.view.x, ground, this.view.y);
    const offset = new THREE.Vector3().setFromSphericalCoords(this.view.dist, this.view.pitch, this.view.yaw);
    this.camera.position.copy(target).add(offset);
    const floor = Math.max(0, this.heightAt(this.camera.position.x, this.camera.position.z)) + 1;
    if (this.camera.position.y < floor) this.camera.position.y = floor;
    this.camera.lookAt(target);
    // The sun's shadows follow the view.
    const span = THREE.MathUtils.clamp(this.view.dist * 1.1, 20, 120);
    const sc = this.sun.shadow.camera;
    sc.left = -span;
    sc.right = span;
    sc.top = span;
    sc.bottom = -span;
    sc.near = 1;
    sc.far = 400;
    sc.updateProjectionMatrix();
    this.sun.target.position.copy(target);
    this.sun.position.copy(target).add(new THREE.Vector3().setFromSphericalCoords(160, THREE.MathUtils.degToRad(52), THREE.MathUtils.degToRad(140)));
    if (this.scene.fog instanceof THREE.Fog) {
      this.scene.fog.near = this.view.dist * 1.8;
      this.scene.fog.far = this.view.dist * 7 + 120;
    }
    this.callbacks.onCamera?.(this.getCamera());
  }

  // ───────────── Input ─────────────

  private local(e: { clientX: number; clientY: number }) {
    const rect = this.renderer!.domElement.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  private ndc(p: { x: number; y: number }) {
    const el = this.renderer!.domElement;
    return new THREE.Vector2((p.x / el.clientWidth) * 2 - 1, -(p.y / el.clientHeight) * 2 + 1);
  }

  /** The tile under a screen point, and the entity there if one was hit. */
  private pickAt(p: { x: number; y: number }): { wx: number; wy: number; entity?: Entity } | null {
    this.raycaster.setFromCamera(this.ndc(p), this.camera);
    const objects = [...this.shown.values()].map((s) => s.obj);
    const hit = this.raycaster.intersectObjects(objects, true)[0];
    if (hit) {
      const e = hit.object.userData.entity as Entity | undefined;
      if (e !== undefined && this.session.world.isAlive(e)) {
        const pos = this.session.world.get(e, Position)!;
        return { wx: pos.x / 1000, wy: pos.y / 1000, entity: e };
      }
    }
    if (!this.terrainMesh) return null;
    const t = this.raycaster.intersectObject(this.terrainMesh)[0];
    if (t) return { wx: t.point.x, wy: t.point.z };
    // Over water: the sea-level plane.
    const pt = new THREE.Vector3();
    if (this.raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), pt)) return { wx: pt.x, wy: pt.z };
    return null;
  }

  private screenOf(e: Entity): { x: number; y: number } | null {
    const s = this.shown.get(e);
    if (!s || !this.renderer) return null;
    const v = s.obj.position.clone().project(this.camera);
    if (v.z > 1) return null;
    const el = this.renderer.domElement;
    return { x: ((v.x + 1) / 2) * el.clientWidth, y: ((1 - v.y) / 2) * el.clientHeight };
  }

  private emitSelection(tile: { x: number; y: number } | null) {
    this.callbacks.onSelect?.(this.controller.getSelection(), tile);
  }

  private bindInput(el: HTMLCanvasElement) {
    const on = <K extends keyof HTMLElementEventMap>(t: EventTarget, type: K | string, fn: (e: HTMLElementEventMap[K]) => void, opts?: AddEventListenerOptions) => {
      t.addEventListener(type, fn as EventListener, opts);
      this.cleanup.push(() => t.removeEventListener(type, fn as EventListener, opts));
    };
    on(el, "contextmenu", (e: Event) => e.preventDefault());
    on(el, "wheel", (e: WheelEvent) => {
      e.preventDefault();
      if (e.deltaY > 0 && this.goal.dist >= MAX_DIST * 0.999 && this.callbacks.onZoomOutLimit) {
        this.ascendPull += e.deltaY;
        if (this.ascendPull > 240) {
          this.ascendPull = 0;
          this.callbacks.onZoomOutLimit();
        }
        return;
      }
      if (e.deltaY < 0) this.ascendPull = 0;
      this.goal.dist = THREE.MathUtils.clamp(this.goal.dist * Math.exp(e.deltaY * 0.0012), MIN_DIST, MAX_DIST);
    }, { passive: false });
    on(el, "pointerdown", (e: PointerEvent) => {
      el.focus();
      el.setPointerCapture(e.pointerId);
      const p = this.local(e);
      this.controller.shiftHeld = e.shiftKey;
      this.drag = { x: p.x, y: p.y, button: e.altKey && e.button === 0 ? 1 : e.button, moved: false, yaw: this.goal.yaw, pitch: this.goal.pitch };
    });
    on(el, "pointermove", (e: PointerEvent) => {
      const p = this.local(e);
      this.pointer = p;
      const d = this.drag;
      if (d) {
        if (Math.hypot(p.x - d.x, p.y - d.y) > 5) d.moved = true;
        if (d.button === 1) {
          // Middle (or Alt) drag turns and tilts the view.
          this.goal.yaw = d.yaw - (p.x - d.x) * 0.006;
          this.goal.pitch = THREE.MathUtils.clamp(d.pitch - (p.y - d.y) * 0.004, 0.35, 1.35);
        } else if (d.button === 0 && d.moved && !this.controller.placement && this.boxEl) {
          Object.assign(this.boxEl.style, { display: "block", left: `${Math.min(d.x, p.x)}px`, top: `${Math.min(d.y, p.y)}px`, width: `${Math.abs(p.x - d.x)}px`, height: `${Math.abs(p.y - d.y)}px` });
        }
      }
      const hit = this.pickAt(p);
      const tile = hit ? { x: Math.floor(hit.wx), y: Math.floor(hit.wy) } : null;
      if (tile?.x !== this.controller.hoverTile?.x || tile?.y !== this.controller.hoverTile?.y) {
        this.controller.hoverTile = tile;
        this.callbacks.onHover?.(tile && this.session.map.inBounds(tile.x, tile.y) ? tile : null);
        this.controller.refreshPlacement(true);
      }
    });
    on(el, "pointerleave", () => {
      this.pointer = null;
    });
    on(el, "pointerup", (e: PointerEvent) => {
      const d = this.drag;
      this.drag = null;
      if (this.boxEl) this.boxEl.style.display = "none";
      if (!d) return;
      const p = this.local(e);
      if (d.button === 1) return;
      if (d.button === 2) {
        if (d.moved) return;
        if (this.controller.placement) return this.setPlacement(null);
        if (this.controller.commandMode) return this.setCommandMode(null);
        const hit = this.pickAt(p);
        if (hit) this.controller.contextOrder(hit.wx, hit.wy);
        return;
      }
      if (d.moved && !this.controller.placement) {
        const x0 = Math.min(d.x, p.x);
        const x1 = Math.max(d.x, p.x);
        const y0 = Math.min(d.y, p.y);
        const y1 = Math.max(d.y, p.y);
        this.controller.selectBox((ent) => {
          const s = this.screenOf(ent);
          return !!s && s.x >= x0 && s.x <= x1 && s.y >= y0 && s.y <= y1;
        }, e.shiftKey);
        this.emitSelection(null);
        return;
      }
      const hit = this.pickAt(p);
      if (!hit) return;
      const now = performance.now();
      const double = now - this.lastClick < 300;
      this.lastClick = now;
      const host = this.host!;
      this.controller.leftClick(hit.wx, hit.wy, e.shiftKey, double, (ent) => {
        const s = this.screenOf(ent);
        return !!s && s.x >= 0 && s.y >= 0 && s.x <= host.clientWidth && s.y <= host.clientHeight;
      });
      if (this.controller.placement) this.rebuildGhost();
      this.emitSelection(this.controller.getSelection().length ? null : { x: Math.floor(hit.wx), y: Math.floor(hit.wy) });
    });
    on(el, "keydown", (e: KeyboardEvent) => {
      this.keys.add(e.code);
      this.controller.shiftHeld = e.shiftKey;
      if (e.code === "Escape") {
        if (this.controller.placement) this.setPlacement(null);
        else if (this.controller.commandMode) this.setCommandMode(null);
        else this.setSelection([]);
      }
      if (e.code === "KeyR") this.rotatePlacement();
      if (e.code === "KeyF") this.focusSelected();
      if (e.code === "KeyC" || e.code === "Home") this.jumpToCapital();
      if (this.controller.getSelection().length) {
        if (e.code === "KeyQ") this.setCommandMode("attack-move");
        if (e.code === "KeyE") this.setCommandMode("patrol");
        if (e.code === "KeyG") this.setCommandMode("guard");
        if (e.code === "KeyH") this.orderSelected("hold");
        if (e.code === "KeyX") this.orderSelected("stop");
        if (e.code === "KeyZ") this.orderSelected("retreat");
      }
      if (/^Digit[1-9]$/.test(e.code)) {
        const focus = this.controller.controlGroup(e.code.slice(5), e.ctrlKey || e.metaKey);
        this.emitSelection(null);
        if (focus) this.focusSelected();
      }
      if (e.code === "Equal" || e.code === "NumpadAdd") this.zoomBy(1.25);
      if (e.code === "Minus" || e.code === "NumpadSubtract") this.zoomBy(0.8);
    });
    on(el, "keyup", (e: KeyboardEvent) => {
      this.keys.delete(e.code);
      this.controller.shiftHeld = e.shiftKey;
    });
    on(window, "blur", () => this.keys.clear());
  }
}
