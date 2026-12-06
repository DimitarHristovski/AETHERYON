import { Application, Container, Graphics, Rectangle, Sprite, type Texture } from "pixi.js";
import {
  centerOn,
  createCamera,
  edgeScrollDir,
  MIN_ZOOM,
  moveBy,
  panByScreen,
  resize,
  screenToWorld,
  visibleTiles,
  zoomAt,
  type CameraState,
} from "@aetheryon/camera-engine";
import {
  BuildingState,
  Carrying,
  CombatState,
  Construction,
  Farming,
  Footprint,
  Gate,
  Health,
  Kind,
  Movement,
  Occupation,
  Order,
  Ownership,
  Position,
  Production,
  Projectile,
  Renderable,
  Sanctuary,
  StatusEffects,
  Worker,
  type Entity,
} from "@aetheryon/game-engine";
import { DEPOSIT_RESOURCE } from "@aetheryon/simulation";
import type { Command, CommandResult, GameSession, PlacementCheck } from "@aetheryon/simulation";
import { PLAYER_COLORS, shade } from "./palette";
import { drawTile, TILE_PX } from "./terrain-draw";

export { TILE_PX };
export const CHUNK = 32;
/** Baked chunk textures kept on the GPU at once; older ones are released (chunk streaming). */
const MAX_BAKED_CHUNKS = 96;

export type RendererSettings = {
  /** Keyboard / edge-scroll speed in screen pixels per second. */
  cameraSpeed: number;
  edgeScroll: boolean;
  /** Arriving from the planet above: the 3D view swoops down from the sky (the 2D view ignores it). */
  arrival?: "descend";
};

/** `civ`: which of the player's peoples builds it (kingdom slug); omitted = the player's own. */
export type PlacementMode = { building: string; rotated: boolean; civ?: string };

/** Orders that need a click on the map after choosing them (button or hotkey). */
export type CommandMode = "attack-move" | "patrol" | "guard" | "follow" | "rally" | "move" | `cast:${string}`;
export type Formation = "line" | "column" | "square" | "wedge" | "loose";

export type RendererCallbacks = {
  onHover?: (tile: { x: number; y: number } | null) => void;
  onSelect?: (entities: Entity[], tile: { x: number; y: number } | null) => void;
  onCamera?: (camera: CameraState) => void;
  /** Placement preview result whenever it changes (null when not placing). */
  onPlacement?: (mode: PlacementMode | null, check: PlacementCheck | null) => void;
  /** Result of a command the renderer issued (placement, right-click orders). */
  onCommand?: (ok: boolean, message: string) => void;
  /** Targeted-command mode changed (null when cleared). */
  onCommandMode?: (mode: CommandMode | null) => void;
  /** Zooming out past the farthest view (the campaign rises back to the planet). */
  onZoomOutLimit?: () => void;
};

/** Optional approved art. Keys come from definitions' `assetKey`; missing keys draw placeholders. */
export type AssetManifest = Map<string, Texture>;

type ChunkEntry = { sprite: Sprite; lastUsed: number };
type EntityGfx = { root: Container; body: Container; bar: Graphics; signature: string };

/** Placeholder roof colours by building category until approved top-down art exists. */
const WILD_COLOR = 0x8a7a5a;
const SCHOOL_COLOR: Record<string, number> = { divine: 0xf2d27a, arcane: 0x9b7bd8, rune: 0x7ad0ff, nature: 0x9fe07a };

/** Placeholder ancient sanctuary: a ring of standing stones around a pale pool (temporary art). */
function drawSitePlaceholder(g: Graphics, rad: number, claimed: boolean) {
  g.circle(0, 0, rad * 1.6).fill({ color: 0x000000, alpha: 0.25 });
  g.circle(0, 0, rad * 0.55).fill({ color: claimed ? 0x9fd8e0 : 0xd8e8f0, alpha: 0.85 }).stroke({ width: 1, color: 0x5a6a72 });
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2;
    const x = Math.cos(a) * rad * 1.2;
    const y = Math.sin(a) * rad * 1.2;
    g.rect(x - rad * 0.18, y - rad * 0.3, rad * 0.36, rad * 0.6).fill(0xb8b4a8).stroke({ width: 0.8, color: 0x3a3632 });
  }
}

/** Placeholder top-down creature tokens, one silhouette per species. */
function drawCreaturePlaceholder(g: Graphics, id: string, rad: number) {
  g.circle(0, 0, rad + 1.2).fill({ color: 0x000000, alpha: 0.3 });
  switch (id) {
    case "crownhorn-stag":
      g.ellipse(0, 0, rad * 0.7, rad * 1.2).fill(0x8a4a2a);
      g.moveTo(-rad * 0.3, -rad).lineTo(-rad, -rad * 1.8).moveTo(rad * 0.3, -rad).lineTo(rad, -rad * 1.8).stroke({ width: 1.2, color: 0xe0d0b0 });
      break;
    case "vaelmont-horse":
      g.ellipse(0, 0, rad * 0.6, rad * 1.3).fill(0x9a9a92).stroke({ width: 1, color: 0x4a4a44 });
      break;
    case "riverglass-swan":
      g.ellipse(0, 0, rad * 0.8, rad * 1.1).fill(0xf6f6f2);
      g.circle(0, -rad * 0.9, rad * 0.35).fill(0xf6f6f2).stroke({ width: 0.8, color: 0xd9a520 });
      break;
    case "river-boar":
      g.ellipse(0, 0, rad * 0.8, rad * 1.1).fill(0x4a3a2a).stroke({ width: 1, color: 0x1a1512 });
      g.rect(-rad * 0.5, -rad * 1.1, rad * 0.2, rad * 0.4).fill(0xf2efe6).rect(rad * 0.3, -rad * 1.1, rad * 0.2, rad * 0.4).fill(0xf2efe6);
      break;
    case "ashpelt-wolf":
      g.ellipse(0, 0, rad * 0.6, rad * 1.2).fill(0x4a4a4a).stroke({ width: 1, color: 0xc0392b });
      g.poly([-rad * 0.4, -rad, 0, -rad * 1.6, rad * 0.4, -rad]).fill(0x3a3a3a);
      break;
    case "basilica-owl":
      g.circle(0, 0, rad).fill(0xd9d4c7);
      g.circle(-rad * 0.35, -rad * 0.2, rad * 0.25).fill(0xd9a520).circle(rad * 0.35, -rad * 0.2, rad * 0.25).fill(0xd9a520);
      break;
    case "golden-griffin":
      g.poly([-rad * 2, -rad * 0.2, -rad * 0.5, -rad * 0.6, -rad * 0.5, rad * 0.4]).fill(0xe2b93b);
      g.poly([rad * 2, -rad * 0.2, rad * 0.5, -rad * 0.6, rad * 0.5, rad * 0.4]).fill(0xe2b93b);
      g.circle(0, 0, rad * 0.8).fill(0xd9a520).stroke({ width: 1.5, color: 0xfff2c0 });
      break;
    case "sevenfold-serpent":
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2;
        g.circle(Math.cos(a) * rad * 0.7, Math.sin(a) * rad * 0.7, rad * 0.35).fill(0x2f6a5a);
      }
      g.circle(0, 0, rad * 0.45).fill(0x3a8a6a).stroke({ width: 1.5, color: 0xe0c04a });
      break;
    default:
      g.circle(0, 0, rad).fill(WILD_COLOR);
  }
}

const CARRY_COLOR: Record<string, number> = {
  wood: 0x8a5a2a,
  stone: 0xb8b2a6,
  iron: 0x7a4a3a,
  gold: 0xe2b93b,
  food: 0xd9b45a,
  crystals: 0x9b7bd8,
  herbs: 0x9ccf5a,
};

/** Placeholder top-down fields: furrows when fallow, greening rows while growing, gold when ripe. */
function drawFields(g: Graphics, W: number, H: number, stage: string, growth: number, crop: string) {
  g.rect(-W / 2, -H / 2, W, H).fill(0x5a4630).stroke({ width: 1, color: 0x3a2a1a });
  const horizontal = W >= H;
  const rows = Math.floor((horizontal ? H : W) / 3);
  const lerp = (a: number, b: number, t: number) => {
    const ch = (c: number, s: number) => (c >> s) & 255;
    const mix = (s: number) => Math.round(ch(a, s) + (ch(b, s) - ch(a, s)) * t);
    return (mix(16) << 16) | (mix(8) << 8) | mix(0);
  };
  const green = crop === "turnips" ? 0x3f7a3a : 0x5f9a3a;
  const ripe = crop === "turnips" ? 0x9a6a8a : 0xd9b44a;
  const color = stage === "ripe" ? ripe : stage === "growing" ? lerp(0x6b5a3a, green, Math.min(1, growth * 1.4)) : 0x4a3a26;
  for (let r = 0; r < rows; r++) {
    const o = -((horizontal ? H : W) / 2) + 1.5 + r * 3;
    if (horizontal) g.rect(-W / 2 + 1, o, W - 2, 1.6).fill(color);
    else g.rect(o, -H / 2 + 1, 1.6, H - 2).fill(color);
  }
  // A small barn in one corner.
  g.rect(W / 2 - 7, -H / 2 + 1, 6, 5).fill(0x7a3a2a).stroke({ width: 0.5, color: 0x1a1512 });
}

/** Wall segment seen from above: a post with arms toward connected neighbours; gates show doors. */
function drawWall(g: Graphics, mask: number, stone: number, gate: "open" | "locked" | null, owner: number) {
  const T = TILE_PX;
  const t = 5; // wall thickness
  const half = T / 2;
  const dark = shade(stone, -45);
  g.rect(-t / 2 - 1, -t / 2 - 1, t + 2, t + 2).fill(stone).stroke({ width: 1, color: dark });
  if (mask & 1) g.rect(-t / 2, -half, t, half).fill(stone);
  if (mask & 4) g.rect(-t / 2, 0, t, half).fill(stone);
  if (mask & 8) g.rect(-half, -t / 2, half, t).fill(stone);
  if (mask & 2) g.rect(0, -t / 2, half, t).fill(stone);
  if (mask === 0) g.circle(0, 0, t / 2).fill(stone);
  // Crenellation dots along the wall-walk.
  g.circle(0, 0, 1).fill(dark);
  if (gate) {
    const vertical = (mask & 5) !== 0 && (mask & 10) === 0;
    // Gate towers on either side and the doors in between.
    const [ax, ay, bx, by] = vertical ? [0, -half + 2, 0, half - 2] : [-half + 2, 0, half - 2, 0];
    g.circle(ax, ay, 3.2).fill(stone).stroke({ width: 1, color: dark });
    g.circle(bx, by, 3.2).fill(stone).stroke({ width: 1, color: dark });
    if (gate === "locked") {
      if (vertical) g.rect(-t / 2, -half + 4, t, T - 8).fill(0x4a3220);
      else g.rect(-half + 4, -t / 2, T - 8, t).fill(0x4a3220);
      g.rect(-1, -1, 2, 2).fill(0xb8bcc2);
    } else {
      if (vertical) g.rect(-t / 2, -half + 4, t, T - 8).fill({ color: 0x2a2018, alpha: 0.35 });
      else g.rect(-half + 4, -t / 2, T - 8, t).fill({ color: 0x2a2018, alpha: 0.35 });
    }
    g.rect(-1.5, -half - 2, 3, 3).fill(owner);
  }
}

/**
 * Placeholder top-down unit tokens, one silhouette per military role so armies read at a glance.
 * Replaced by approved sprites through the asset manifest.
 */
function drawUnitPlaceholder(g: Graphics, role: string, rad: number, color: number) {
  const rim = 0xf2efe6;
  g.circle(0, 0, rad + 1.5).fill({ color: 0x000000, alpha: 0.35 });
  switch (role) {
    case "scout":
      g.poly([0, -rad - 1, rad + 1, 0, 0, rad + 1, -rad - 1, 0]).fill(color).stroke({ width: 1, color: rim });
      break;
    case "light-infantry":
      g.rect(-rad * 0.8, -rad * 0.8, rad * 1.6, rad * 1.6).fill(color).stroke({ width: 1, color: rim });
      break;
    case "heavy-infantry":
      g.rect(-rad, -rad, rad * 2, rad * 2).fill(color).stroke({ width: 1.8, color: 0xb8bcc2 });
      break;
    case "royal-guard":
      g.rect(-rad, -rad, rad * 2, rad * 2).fill(color).stroke({ width: 1.8, color: 0xecc94b });
      g.circle(0, 0, rad * 0.35).fill(0xecc94b);
      break;
    case "shield-guardian":
      g.rect(-rad, -rad * 0.7, rad * 2, rad * 1.7).fill(color).stroke({ width: 1, color: rim });
      g.rect(-rad - 1, -rad - 1, rad * 2 + 2, 2.5).fill(0xb8bcc2);
      break;
    case "spearman":
      g.circle(0, 0, rad * 0.85).fill(color).stroke({ width: 1, color: rim });
      g.moveTo(0, rad).lineTo(0, -rad * 2).stroke({ width: 1.2, color: 0xd8c690 });
      break;
    case "archer":
      g.poly([0, -rad - 1, rad + 1, rad, -rad - 1, rad]).fill(color).stroke({ width: 1, color: rim });
      break;
    case "cavalry":
      g.ellipse(0, 0, rad * 0.8, rad * 1.5).fill(color).stroke({ width: 1.5, color: 0xb8bcc2 });
      break;
    case "assassin":
      g.poly([0, -rad, rad * 0.7, 0, 0, rad, -rad * 0.7, 0]).fill(0x2a2228).stroke({ width: 1, color });
      break;
    case "battle-mage":
      g.circle(0, 0, rad).fill(color).stroke({ width: 1, color: rim });
      g.circle(0, 0, rad * 0.45).fill(0x9b7bd8);
      break;
    case "healer":
      g.circle(0, 0, rad).fill(0xf2efe6).stroke({ width: 1, color });
      g.rect(-rad * 0.15, -rad * 0.6, rad * 0.3, rad * 1.2).fill(color);
      g.rect(-rad * 0.6, -rad * 0.15, rad * 1.2, rad * 0.3).fill(color);
      break;
    case "battering-ram":
      g.poly([-rad * 1.4, -rad, rad * 1.1, -rad, rad * 1.8, 0, rad * 1.1, rad, -rad * 1.4, rad]).fill(0x6b4a2a).stroke({ width: 1, color });
      g.rect(-rad * 1.2, -rad * 0.25, rad * 3, rad * 0.5).fill(0x3a2a1a);
      break;
    case "catapult":
      g.rect(-rad * 1.2, -rad * 1.2, rad * 2.4, rad * 2.4).fill(0x6b4a2a).stroke({ width: 1, color });
      g.moveTo(0, rad).lineTo(0, -rad * 1.8).stroke({ width: 1.6, color: 0x3a2a1a });
      g.circle(0, -rad * 1.8, rad * 0.45).fill(0x8a8278);
      break;
    case "legendary":
      g.poly([-rad * 2.4, -rad * 0.2, -rad * 0.6, -rad * 0.6, -rad * 0.6, rad * 0.4]).fill(0xd9b44a);
      g.poly([rad * 2.4, -rad * 0.2, rad * 0.6, -rad * 0.6, rad * 0.6, rad * 0.4]).fill(0xd9b44a);
      g.circle(0, 0, rad * 1.1).fill(color).stroke({ width: 1.5, color: 0xecc94b });
      break;
    default:
      // Workers and anything unrecognised.
      g.circle(0, 0, rad).fill(color).stroke({ width: 1, color: rim });
      g.circle(0, 0, rad * 0.35).fill(0xd8c690);
  }
}

/**
 * Where the renderer sends orders and how the simulation advances. Single player executes
 * directly and runs the local clock; multiplayer sends commands to the server and applies the
 * server's tick batches (lockstep).
 */
export interface SimulationDriver {
  /** Issues a command. A networked driver answers before the server decides (rejections arrive later). */
  submit(command: Command): CommandResult;
  /** Advances by wall time; calls `beforeStep` before each tick. Returns the interpolation alpha. */
  advance(elapsedMs: number, beforeStep: () => void): number;
}

/** Single player: commands run at once and the local fixed-step clock drives the game. */
export function localDriver(session: GameSession): SimulationDriver {
  return {
    submit: (c) => session.execute(c),
    advance: (ms, beforeStep) =>
      session.clock.advance(ms, () => {
        beforeStep();
        session.step();
      }),
  };
}

const ROOF: Record<string, number> = {
  government: 0x8a8f9a,
  residential: 0x9a6a4a,
  agricultural: 0xc9a85a,
  resource: 0x7a6a52,
  military: 0x6a5a66,
  defensive: 0x8a8278,
  infrastructure: 0x8a9aa6,
};

/**
 * PixiJS renderer for the settlement / battlefield map. Owns the frame loop: advances the camera
 * and the simulation clock, culls chunks, interpolates movement, and redraws dynamic layers. React
 * only receives callbacks when hover, selection, placement or camera actually change.
 */
export class GameRenderer {
  private app = new Application();
  private world = new Container();
  private terrainLayer = new Container();
  private territory = new Graphics();
  private entityLayer = new Container();
  private overlay = new Graphics();
  private chunks = new Map<number, ChunkEntry>();
  private ascendPull = 0;
  private entityGfx = new Map<Entity, EntityGfx>();
  private prevPos = new Map<Entity, { x: number; y: number }>();
  private alpha = 0;
  private frame = 0;
  private camera!: CameraState;
  private keys = new Set<string>();
  private pointer: { x: number; y: number } | null = null;
  private dragging: { id: number; x: number; y: number; sx: number; sy: number; moved: boolean; pan: boolean } | null = null;
  private box: { x0: number; y0: number; x1: number; y1: number } | null = null;
  private commandMode: CommandMode | null = null;
  private formation: Formation = "line";
  private groups = new Map<string, Entity[]>();
  private lastGroupKey: { key: string; at: number } | null = null;
  private lastClick: { entity: Entity; at: number } | null = null;
  private projectiles = new Graphics();
  private touches = new Map<number, { x: number; y: number }>();
  private pinchDist = 0;
  private spaceHeld = false;
  private shiftHeld = false;
  private hoverTile: { x: number; y: number } | null = null;
  private selected = new Set<Entity>();
  private placement: PlacementMode | null = null;
  private placementCheck: { key: string; at: { x: number; y: number }; check: PlacementCheck } | null = null;
  /** Wall placement: first corner of the line being dragged. */
  private lineStart: { x: number; y: number } | null = null;
  private lineCheck: { key: string; tiles: { x: number; y: number; ok: boolean; reasons: string[] }[] } | null = null;
  private territoryVersion = -1;
  private mapVersion = 0;
  private lastCameraEmit = 0;
  private destroyed = false;
  private cleanup: (() => void)[] = [];

  constructor(
    private readonly session: GameSession,
    private settings: RendererSettings,
    private readonly callbacks: RendererCallbacks = {},
    private readonly assets: AssetManifest = new Map(),
    /** Player controlled by this client. */
    private readonly player = 0,
    private readonly driver: SimulationDriver = localDriver(session),
  ) {}

  async mount(host: HTMLElement): Promise<void> {
    await this.app.init({
      resizeTo: host,
      background: 0x0d0b0a,
      antialias: true,
      resolution: Math.min(2, window.devicePixelRatio || 1),
      autoDensity: true,
      preference: "webgl",
    });
    if (this.destroyed) {
      this.app.destroy(true);
      return;
    }
    host.appendChild(this.app.canvas);
    this.app.canvas.style.touchAction = "none";
    this.app.canvas.tabIndex = 0;
    this.app.canvas.setAttribute("aria-label", "Game map");

    this.world.addChild(this.terrainLayer, this.territory, this.entityLayer, this.projectiles, this.overlay);
    this.app.stage.addChild(this.world);

    const map = this.session.map;
    const capital = this.session.capitalCentre(this.player);
    this.camera = centerOn(createCamera(map.width, map.height, host.clientWidth, host.clientHeight, 24), capital.x, capital.y);
    this.bindInput(this.app.canvas);
    // elapsedMS is real wall time; Pixi's deltaMS is capped at 100 ms (minFPS 10), which would slow
    // the game below real time on throttled or low-end devices.
    this.app.ticker.add((t) => this.tick(t.elapsedMS));
    this.callbacks.onCamera?.(this.camera);
  }

  destroy(): void {
    this.destroyed = true;
    for (const fn of this.cleanup) fn();
    this.cleanup = [];
    for (const c of this.chunks.values()) c.sprite.texture.destroy(true);
    this.chunks.clear();
    if (this.app.renderer) this.app.destroy(true, { children: true });
  }

  updateSettings(s: Partial<RendererSettings>) {
    this.settings = { ...this.settings, ...s };
  }

  // ───────────── Public commands (HUD, minimap) ─────────────

  getCamera(): CameraState {
    return this.camera;
  }

  centerOn(x: number, y: number) {
    this.camera = centerOn(this.camera, x, y);
    this.emitCamera(true);
  }

  focusSelected(): boolean {
    const first = [...this.selected][0];
    const p = first === undefined ? undefined : this.session.world.get(first, Position);
    if (!p) return false;
    this.centerOn(p.x / 1000, p.y / 1000);
    return true;
  }

  jumpToCapital() {
    const c = this.session.capitalCentre(this.player);
    this.centerOn(c.x, c.y);
  }

  zoomBy(factor: number) {
    if (factor < 1 && this.camera.zoom <= MIN_ZOOM * 1.001 && this.callbacks.onZoomOutLimit) return this.callbacks.onZoomOutLimit();
    this.camera = zoomAt(this.camera, this.camera.viewW / 2, this.camera.viewH / 2, factor);
    this.emitCamera(true);
  }

  getSelection(): Entity[] {
    return [...this.selected].filter((e) => this.session.world.isAlive(e)).sort((a, b) => a - b);
  }

  setSelection(entities: Entity[]) {
    this.selected = new Set(entities);
    this.emitSelection(null);
  }

  /** Enter or leave building placement mode. */
  setPlacement(mode: PlacementMode | null) {
    this.placement = mode;
    this.placementCheck = null;
    this.lineStart = null;
    this.lineCheck = null;
    this.app.canvas.style.cursor = mode ? "crosshair" : "";
    this.refreshPlacement(true);
  }

  rotatePlacement() {
    if (!this.placement) return;
    this.setPlacement({ ...this.placement, rotated: !this.placement.rotated });
  }

  setFormation(f: Formation) {
    this.formation = f;
  }

  /** Enter a targeted-command mode; the next left-click on the map completes it. */
  setCommandMode(mode: CommandMode | null) {
    this.commandMode = mode;
    this.app.canvas.style.cursor = mode ? "crosshair" : "";
    this.callbacks.onCommandMode?.(mode);
  }

  /** Issue an untargeted order to the selected units (hold, stop, retreat). */
  orderSelected(order: "hold" | "stop" | "retreat") {
    const units = this.getSelection().filter((e) => !this.session.world.has(e, Footprint));
    const r = this.driver.submit({ type: "order", player: this.player, units, order, formation: this.formation });
    const label = order === "hold" ? "Holding position" : order === "stop" ? "Stopped" : "Retreating to the capital";
    this.callbacks.onCommand?.(r.ok, r.ok ? label : r.reason);
  }

  private completeCommand(wx: number, wy: number) {
    const mode = this.commandMode!;
    if (mode.startsWith("cast:")) {
      const spell = mode.slice(5);
      const r = this.driver.submit({ type: "cast", player: this.player, spell, x: Math.floor(wx), y: Math.floor(wy) });
      const name = this.session.players[this.player]!.civ.spells.find((x) => x.id === spell)?.name ?? "Spell";
      this.callbacks.onCommand?.(r.ok, r.ok ? `${name} cast` : r.reason);
      if (r.ok || !this.shiftHeld) this.setCommandMode(null);
      return;
    }
    const units = this.getSelection().filter((e) => !this.session.world.has(e, Footprint));
    const x = Math.floor(wx);
    const y = Math.floor(wy);
    const target = this.session.pick(wx, wy);
    let r: { ok: boolean; reason?: string };
    let msg = "";
    if (mode === "rally") {
      const b = this.getSelection().find((e) => this.session.world.has(e, Footprint));
      r = b === undefined ? { ok: false, reason: "select a building" } : this.driver.submit({ type: "set-rally", player: this.player, building: b, x, y });
      msg = "Rally point set";
    } else if (mode === "guard" || mode === "follow") {
      r = target === undefined ? { ok: false, reason: `click a unit or building to ${mode}` } : this.driver.submit({ type: "order", player: this.player, units, order: mode, target });
      msg = mode === "guard" ? "Guarding" : "Following";
    } else {
      const order = mode as "move" | "attack-move" | "patrol"; // spell modes returned earlier
      r = this.driver.submit({ type: "order", player: this.player, units, order, x, y, formation: this.formation });
      msg = order === "attack-move" ? "Attack-moving" : order === "patrol" ? "Patrolling" : "Moving";
    }
    this.callbacks.onCommand?.(r.ok, r.ok ? msg : (r.reason ?? "cannot do that"));
    if (!this.shiftHeld) this.setCommandMode(null);
  }

  /** All own units of the same kind that are on screen. */
  private selectSameType(e: Entity) {
    const w = this.session.world;
    const kind = w.get(e, Kind)?.defId;
    const v = visibleTiles(this.camera, 0);
    const same = w.query(Kind, Ownership, Position).filter((u) => {
      if (w.get(u, Ownership)!.player !== this.player || w.get(u, Kind)!.defId !== kind || w.has(u, Footprint)) return false;
      const p = w.get(u, Position)!;
      return p.x / 1000 >= v.x0 && p.x / 1000 <= v.x1 + 1 && p.y / 1000 >= v.y0 && p.y / 1000 <= v.y1 + 1;
    });
    this.selected = new Set(same);
  }

  private selectBox(x0: number, y0: number, x1: number, y1: number, add: boolean) {
    const w = this.session.world;
    const a = screenToWorld(this.camera, Math.min(x0, x1), Math.min(y0, y1));
    const b = screenToWorld(this.camera, Math.max(x0, x1), Math.max(y0, y1));
    const inside = w.query(Ownership, Position, Renderable).filter((e) => {
      if (w.get(e, Ownership)!.player !== this.player || w.has(e, Footprint)) return false;
      const p = w.get(e, Position)!;
      return p.x / 1000 >= a.x && p.x / 1000 <= b.x && p.y / 1000 >= a.y && p.y / 1000 <= b.y;
    });
    // Prefer soldiers: a box over an army and a few workers selects the army.
    const soldiers = inside.filter((e) => w.has(e, Order));
    const picked = soldiers.length > 0 ? soldiers : inside;
    this.selected = add ? new Set([...this.selected, ...picked]) : new Set(picked);
  }

  /** Ctrl/Cmd+digit stores the selection; digit recalls it; pressing it twice jumps the camera there. */
  private controlGroup(digit: string, store: boolean) {
    if (store) {
      this.groups.set(digit, this.getSelection());
      this.callbacks.onCommand?.(true, `Control group ${digit} set`);
      return;
    }
    const g = (this.groups.get(digit) ?? []).filter((e) => this.session.world.isAlive(e));
    if (g.length === 0) return;
    this.selected = new Set(g);
    this.emitSelection(null);
    const now = performance.now();
    if (this.lastGroupKey?.key === digit && now - this.lastGroupKey.at < 400) this.focusSelected();
    this.lastGroupKey = { key: digit, at: now };
  }

  // ───────────── Frame loop ─────────────

  private tick(dtMs: number) {
    if (!this.camera) return;
    this.frame++;
    const host = this.app.canvas.parentElement;
    if (host && (host.clientWidth !== this.camera.viewW || host.clientHeight !== this.camera.viewH)) {
      this.camera = resize(this.camera, host.clientWidth, host.clientHeight);
    }

    let dx = 0;
    let dy = 0;
    if (this.keys.has("KeyA") || this.keys.has("ArrowLeft")) dx -= 1;
    if (this.keys.has("KeyD") || this.keys.has("ArrowRight")) dx += 1;
    if (this.keys.has("KeyW") || this.keys.has("ArrowUp")) dy -= 1;
    if (this.keys.has("KeyS") || this.keys.has("ArrowDown")) dy += 1;
    if (this.settings.edgeScroll && this.pointer && !this.dragging && document.hasFocus()) {
      const e = edgeScrollDir(this.camera, this.pointer.x, this.pointer.y);
      dx += e.x;
      dy += e.y;
    }
    if (dx || dy) {
      this.camera = moveBy(this.camera, dx, dy, this.settings.cameraSpeed, dtMs);
      this.emitCamera(false);
    }

    // Fixed-step simulation; remember positions before each step for render interpolation.
    this.alpha = this.driver.advance(dtMs, () => this.snapshotPositions());

    if (this.session.territoryVersion !== this.territoryVersion) {
      this.territoryVersion = this.session.territoryVersion;
      this.drawTerritory();
      this.placementCheck = null;
    }
    if (this.session.mapVersion !== this.mapVersion) {
      this.mapVersion = this.session.mapVersion;
      this.rebakeDirtyChunks();
      this.placementCheck = null;
    }
    if (this.frame % 6 === 0) this.refreshPlacement(false); // resources and units change over time

    this.applyCamera();
    this.cullChunks();
    this.drawEntities();
    this.drawProjectiles();
    this.drawOverlay();
    this.drawSelectionExtras();
    this.drawSpellFlashes();
    this.drawTradeRoutes();
  }

  private snapshotPositions() {
    this.prevPos.clear();
    for (const e of this.session.world.query(Movement, Position)) {
      const p = this.session.world.get(e, Position)!;
      this.prevPos.set(e, { x: p.x, y: p.y });
    }
  }

  /** Interpolated tile-space position for smooth movement between ticks. */
  private renderPos(e: Entity) {
    const p = this.session.world.get(e, Position)!;
    const prev = this.prevPos.get(e);
    if (!prev) return { x: p.x / 1000, y: p.y / 1000 };
    return { x: (prev.x + (p.x - prev.x) * this.alpha) / 1000, y: (prev.y + (p.y - prev.y) * this.alpha) / 1000 };
  }

  private applyCamera() {
    const s = this.camera.zoom / TILE_PX;
    this.world.scale.set(s);
    this.world.position.set(
      this.camera.viewW / 2 - this.camera.cx * this.camera.zoom,
      this.camera.viewH / 2 - this.camera.cy * this.camera.zoom,
    );
  }

  private emitCamera(force: boolean) {
    const now = performance.now();
    if (!force && now - this.lastCameraEmit < 100) return;
    this.lastCameraEmit = now;
    this.callbacks.onCamera?.(this.camera);
  }

  private emitSelection(tile: { x: number; y: number } | null) {
    this.callbacks.onSelect?.(this.getSelection(), tile);
  }

  // ───────────── Terrain chunks ─────────────

  private cullChunks() {
    const map = this.session.map;
    const v = visibleTiles(this.camera, 2);
    const cols = Math.ceil(map.width / CHUNK);
    for (const c of this.chunks.values()) c.sprite.visible = false;
    for (let cy = Math.floor(v.y0 / CHUNK); cy <= Math.floor(v.y1 / CHUNK); cy++)
      for (let cx = Math.floor(v.x0 / CHUNK); cx <= Math.floor(v.x1 / CHUNK); cx++) {
        const key = cy * cols + cx;
        const entry = this.chunks.get(key) ?? this.bakeChunk(cx, cy, key);
        entry.sprite.visible = true;
        entry.lastUsed = this.frame;
      }
    if (this.chunks.size > MAX_BAKED_CHUNKS) {
      const stale = [...this.chunks.entries()].filter(([, c]) => !c.sprite.visible).sort((a, b) => a[1].lastUsed - b[1].lastUsed);
      for (const [key, c] of stale.slice(0, this.chunks.size - MAX_BAKED_CHUNKS)) {
        c.sprite.destroy();
        c.sprite.texture.destroy(true);
        this.chunks.delete(key);
      }
    }
  }

  /** Felled forests and other terrain changes: drop the affected chunk textures so they rebake. */
  private rebakeDirtyChunks() {
    const map = this.session.map;
    const cols = Math.ceil(map.width / CHUNK);
    const keys = new Set<number>();
    for (const i of this.session.dirtyTiles) {
      const x = i % map.width;
      const y = Math.floor(i / map.width);
      // A tile's autotile edges also affect its neighbours, which may sit in adjacent chunks.
      for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nx = x + dx;
        const ny = y + dy;
        if (map.inBounds(nx, ny)) keys.add(Math.floor(ny / CHUNK) * cols + Math.floor(nx / CHUNK));
      }
    }
    this.session.dirtyTiles.clear();
    for (const key of keys) {
      const c = this.chunks.get(key);
      if (!c) continue;
      c.sprite.destroy();
      c.sprite.texture.destroy(true);
      this.chunks.delete(key);
    }
  }

  private bakeChunk(cx: number, cy: number, key: number): ChunkEntry {
    const map = this.session.map;
    const g = new Graphics();
    const x0 = cx * CHUNK;
    const y0 = cy * CHUNK;
    const x1 = Math.min(map.width, x0 + CHUNK);
    const y1 = Math.min(map.height, y0 + CHUNK);
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) drawTile(g, map, x, y, (x - x0) * TILE_PX, (y - y0) * TILE_PX);
    const texture = this.app.renderer.generateTexture({
      target: g,
      frame: new Rectangle(0, 0, (x1 - x0) * TILE_PX, (y1 - y0) * TILE_PX),
      resolution: 1,
    });
    texture.source.scaleMode = "nearest";
    g.destroy();
    const sprite = new Sprite(texture);
    sprite.position.set(x0 * TILE_PX, y0 * TILE_PX);
    this.terrainLayer.addChild(sprite);
    const entry = { sprite, lastUsed: this.frame };
    this.chunks.set(key, entry);
    return entry;
  }

  private drawTerritory() {
    const map = this.session.map;
    const g = this.territory;
    g.clear();
    for (let y = 0; y < map.height; y++)
      for (let x = 0; x < map.width; x++) {
        const o = map.owner[map.idx(x, y)]!;
        if (o < 0) continue;
        const px = x * TILE_PX;
        const py = y * TILE_PX;
        const other = (nx: number, ny: number) => !map.inBounds(nx, ny) || map.owner[map.idx(nx, ny)] !== o;
        if (other(x, y - 1)) g.rect(px, py, TILE_PX, 1.5);
        if (other(x, y + 1)) g.rect(px, py + TILE_PX - 1.5, TILE_PX, 1.5);
        if (other(x - 1, y)) g.rect(px, py, 1.5, TILE_PX);
        if (other(x + 1, y)) g.rect(px + TILE_PX - 1.5, py, 1.5, TILE_PX);
        g.fill({ color: PLAYER_COLORS[o % PLAYER_COLORS.length]!, alpha: 0.9 });
      }
  }

  // ───────────── Entities (placeholder art unless the manifest provides a texture) ─────────────

  private drawEntities() {
    const w = this.session.world;
    const live = new Set<Entity>();
    const v = visibleTiles(this.camera, 4);
    for (const e of w.query(Position, Renderable, Ownership)) {
      live.add(e);
      const p = this.renderPos(e);
      let gfx = this.entityGfx.get(e);
      const signature = this.signatureOf(e);
      if (!gfx || gfx.signature !== signature) {
        gfx?.root.destroy({ children: true });
        gfx = this.createEntityGfx(e, signature);
        this.entityGfx.set(e, gfx);
        this.entityLayer.addChild(gfx.root);
      }
      gfx.root.visible = p.x >= v.x0 && p.x <= v.x1 + 1 && p.y >= v.y0 && p.y <= v.y1 + 1;
      if (!gfx.root.visible) continue;
      gfx.root.position.set(p.x * TILE_PX, p.y * TILE_PX);
      this.drawBars(e, gfx);
    }
    for (const [e, gfx] of this.entityGfx)
      if (!live.has(e)) {
        gfx.root.destroy({ children: true });
        this.entityGfx.delete(e);
      }
  }

  /** Visual state that requires rebuilding the entity's graphics when it changes. */
  private signatureOf(e: Entity): string {
    const w = this.session.world;
    const s = w.get(e, BuildingState);
    const c = w.get(e, Construction);
    const f = w.get(e, Footprint);
    const farm = w.get(e, Farming);
    const crop = farm ? `|${farm.stage}|${Math.floor(farm.growth / 250_000)}|${farm.crop}` : "";
    const def = s ? this.session.defOf(e) : undefined;
    const wall = def && (def.wall || def.gate) ? `|w${this.wallMask(e)}|${w.get(e, Gate)?.locked ? "L" : "o"}` : "";
    const occ = w.has(e, Occupation) ? `|occ${w.get(e, Occupation)!.originalOwner}` : "";
    const owner = w.get(e, Ownership)?.player ?? -1;
    const sanctum = w.get(e, Sanctuary);
    if (sanctum) return `site|${sanctum.discoveredBy.includes(this.player) ? "claimed" : "open"}`;
    return s ? `${owner}|${s.tier}|${c ? c.kind : "-"}|${f!.w}x${f!.h}${crop}${wall}${occ}` : `unit|${owner}`;
  }

  /** N/E/S/W neighbours that are walls or gates of the same owner (bitmask 1/2/4/8). */
  private wallMask(e: Entity): number {
    const w = this.session.world;
    const f = w.get(e, Footprint)!;
    const owner = w.get(e, Ownership)!.player;
    const map = this.session.map;
    let mask = 0;
    const dirs: [number, number, number][] = [[0, -1, 1], [1, 0, 2], [0, 1, 4], [-1, 0, 8]];
    for (const [dx, dy, bit] of dirs) {
      const x = f.x + dx;
      const y = f.y + dy;
      if (!map.inBounds(x, y)) continue;
      const n = this.session.occupancy[map.idx(x, y)]!;
      if (n === 0 || w.get(n, Ownership)?.player !== owner) continue;
      const d = this.session.defOf(n);
      if (d && (d.wall || d.gate)) mask |= bit;
    }
    return mask;
  }

  private createEntityGfx(e: Entity, signature: string): EntityGfx {
    const w = this.session.world;
    const r = w.get(e, Renderable)!;
    const owner = w.get(e, Ownership)!.player;
    const color = owner < 0 ? WILD_COLOR : PLAYER_COLORS[owner % PLAYER_COLORS.length]!;
    const root = new Container();
    const body = new Container();
    const bar = new Graphics();
    root.label = `entity:${e}`;
    root.addChild(body, bar);
    const fp = w.get(e, Footprint);
    const state = w.get(e, BuildingState);
    const tier = state?.tier ?? 1;
    const tex = tier > 0 ? this.assets.get(tier > 1 ? `${r.assetKey}/tier-0${tier}` : r.assetKey) ?? this.assets.get(r.assetKey) : undefined;
    if (tex) {
      const s = new Sprite(tex);
      s.anchor.set(0.5);
      s.width = (fp ? fp.w : r.radiusTiles * 2) * TILE_PX;
      s.height = (fp ? fp.h : r.radiusTiles * 2) * TILE_PX;
      body.addChild(s);
      return { root, body, bar, signature };
    }
    const g = new Graphics();
    body.label = `placeholder:${r.assetKey}`;
    if (fp) {
      const W = fp.w * TILE_PX;
      const H = fp.h * TILE_PX;
      if (tier === 0) {
        // Construction site: staked outline, timber scaffold and stacked materials.
        g.rect(-W / 2, -H / 2, W, H).fill({ color: 0x6b5a3a, alpha: 0.55 }).stroke({ width: 1.5, color: 0xd8c690 });
        for (let i = -W / 2; i < W / 2; i += 6) g.moveTo(i, -H / 2).lineTo(Math.min(W / 2, i + H), Math.min(H / 2, -H / 2 + (W / 2 - i))).stroke({ width: 1, color: 0x8a6a3a });
        g.rect(-W / 2 + 2, H / 2 - 6, Math.min(8, W - 4), 4).fill(0xb8b2a6);
      } else {
        const def = this.session.defOf(e);
        const farm = w.get(e, Farming);
        if (farm) {
          drawFields(g, W, H, farm.stage, farm.growth / 1_000_000, farm.crop);
          g.rect(-2.5, -H / 2 - 5, 5, 7).fill(color).stroke({ width: 1, color: 0x1a1512 });
          for (let i = 0; i < tier; i++) g.circle(-W / 2 + 4 + i * 4, H / 2 - 4, 1.4).fill(0xecc94b);
          body.addChild(g);
          return { root, body, bar, signature };
        }
        if (def?.trap) {
          // A trap seen from above: a dark square of turf with stake tips showing.
          g.rect(-W / 2 + 2, -H / 2 + 2, W - 4, H - 4).fill({ color: 0x3a2e22, alpha: 0.9 }).stroke({ width: 1, color: color, alpha: 0.7 });
          for (let i = 0; i < 4; i++) g.circle(-W / 4 + (i % 2) * (W / 2), -H / 4 + Math.floor(i / 2) * (H / 2), 1.6).fill(0xd8c690);
          body.addChild(g);
          return { root, body, bar, signature };
        }
        if (def && (def.wall || def.gate)) {
          drawWall(g, this.wallMask(e), def.id === "palisade" ? 0x7a5a32 : 0xb9b2a2, def.gate ? (w.get(e, Gate)?.locked ? "locked" : "open") : null, color);
          body.addChild(g);
          return { root, body, bar, signature };
        }
        if (def?.tiers.some((t) => t.defense)) {
          // Round tower seen from above: conical roof, crenellated rim and the owner's pennant.
          const R = Math.min(W, H) / 2 - 1;
          g.circle(0, 0, R).fill(0x8a8278).stroke({ width: 1.5, color: 0x1a1512 });
          for (let i = 0; i < 8; i++) {
            const a = (i / 8) * Math.PI * 2;
            g.rect(Math.cos(a) * (R - 2) - 1.2, Math.sin(a) * (R - 2) - 1.2, 2.4, 2.4).fill(0x6a645c);
          }
          g.circle(0, 0, R * 0.55).fill(0x6a6f7a);
          g.rect(-2, -R - 5, 4, 6).fill(color).stroke({ width: 1, color: 0x1a1512 });
          for (let i = 0; i < tier; i++) g.circle(-W / 2 + 4 + i * 4, H / 2 - 3, 1.4).fill(0xecc94b);
          body.addChild(g);
          return { root, body, bar, signature };
        }
        const roof = ROOF[def?.category ?? "government"] ?? 0x8a8f9a;
        g.rect(-W / 2, -H / 2, W, H).fill(0x4a3f36).stroke({ width: 1.5, color: 0x1a1512 });
        g.rect(-W / 2 + 2, -H / 2 + 2, W - 4, H - 4).fill(roof);
        // Hipped roof seen from above.
        const ridge = W >= H ? [-W / 2 + H / 2, 0, W / 2 - H / 2, 0] : [0, -H / 2 + W / 2, 0, H / 2 - W / 2];
        g.moveTo(-W / 2 + 2, -H / 2 + 2).lineTo(ridge[0]!, ridge[1]!).lineTo(ridge[2]!, ridge[3]!).lineTo(W / 2 - 2, H / 2 - 2).stroke({ width: 1, color: 0x2a2520, alpha: 0.6 });
        g.moveTo(W / 2 - 2, -H / 2 + 2).lineTo(ridge[2]!, ridge[3]!).moveTo(-W / 2 + 2, H / 2 - 2).lineTo(ridge[0]!, ridge[1]!).stroke({ width: 1, color: 0x2a2520, alpha: 0.6 });
        g.rect(-2.5, -H / 2 - 5, 5, 7).fill(color).stroke({ width: 1, color: 0x1a1512 });
        // Tier pips along the bottom edge.
        for (let i = 0; i < tier; i++) g.circle(-W / 2 + 4 + i * 4, H / 2 - 4, 1.4).fill(0xecc94b);
        if (state && w.has(e, Construction)) g.rect(-W / 2, -H / 2, W, H).stroke({ width: 1, color: 0xecc94b, alpha: 0.8 });
        const occ = w.get(e, Occupation);
        if (occ) {
          // Occupied: the former ruler's colours hang reversed beside the new owner's banner.
          const former = PLAYER_COLORS[occ.originalOwner % PLAYER_COLORS.length]!;
          g.rect(5, -H / 2 - 5, 5, 7).fill(former).stroke({ width: 1, color: 0x1a1512 });
          g.moveTo(5, -H / 2 - 5).lineTo(10, -H / 2 + 2).stroke({ width: 1, color: 0xf2efe6 });
        }
      }
    } else {
      const kind = w.get(e, Kind)!;
      if (kind.category === "site") {
        drawSitePlaceholder(g, r.radiusTiles * TILE_PX, (this.session.world.get(e, Sanctuary)?.discoveredBy ?? []).includes(this.player));
        body.addChild(g);
        return { root, body, bar, signature };
      }
      if (kind.category === "creature") {
        drawCreaturePlaceholder(g, kind.defId, r.radiusTiles * TILE_PX);
        body.addChild(g);
        return { root, body, bar, signature };
      }
      const role = this.session.unitDef(e)?.role ?? kind.defId;
      drawUnitPlaceholder(g, role === "siege" ? kind.defId : role, r.radiusTiles * TILE_PX, color);
    }
    body.addChild(g);
    return { root, body, bar, signature };
  }

  /** Construction progress and health bars (health only when damaged or selected). */
  private drawBars(e: Entity, gfx: EntityGfx) {
    const w = this.session.world;
    const bar = gfx.bar;
    bar.clear();
    const fp = w.get(e, Footprint);
    const width = fp ? fp.w * TILE_PX - 4 : 12;
    const top = fp ? -(fp.h * TILE_PX) / 2 - 9 : -12;
    const con = w.get(e, Construction);
    if (con) {
      bar.rect(-width / 2, top, width, 3).fill(0x1a1512);
      bar.rect(-width / 2, top, (width * con.work) / con.total, 3).fill(0xecc94b);
    }
    const hp = w.get(e, Health);
    if (hp && (hp.current < hp.max || this.selected.has(e)) && !(con && con.kind === "build")) {
      const y = con ? top + 4 : top;
      const f = hp.current / hp.max;
      bar.rect(-width / 2, y, width, 2.5).fill(0x1a1512);
      bar.rect(-width / 2, y, width * f, 2.5).fill(f > 0.6 ? 0x5fbf4a : f > 0.3 ? 0xe0a63a : 0xc0392b);
    }
    const prod = w.get(e, Production);
    if (prod && prod.queue.length > 0 && fp) {
      const u = this.session.players[w.get(e, Ownership)!.player]!.civ.units.find((x) => x.id === prod.queue[0]);
      const f = u ? Math.min(1, prod.work / (u.trainSeconds * this.session.ticksPerSecond)) : 0;
      const y = (fp.h * TILE_PX) / 2 + 3;
      bar.rect(-width / 2, y, width, 3).fill(0x1a1512);
      bar.rect(-width / 2, y, width * f, 3).fill(prod.blocked ? 0xc0392b : 0x6fa3c7);
    }
    const carry = w.get(e, Carrying);
    if (carry && carry.amount > 0) bar.rect(-7, -2, 4, 4).fill(CARRY_COLOR[carry.resource] ?? 0xd8c690).stroke({ width: 0.5, color: 0x1a1512 });
    const ward = fp ? this.session.world.get(e, StatusEffects)?.ward : undefined;
    if (fp && ward && ward.until > this.session.tick) {
      bar.rect((-fp.w * TILE_PX) / 2 - 2, (-fp.h * TILE_PX) / 2 - 2, fp.w * TILE_PX + 4, fp.h * TILE_PX + 4).stroke({ width: 1.5, color: 0x7ad0ff, alpha: 0.8 });
    }
    // Hit flash: a brief outline when the unit strikes or is struck.
    const cs = w.get(e, CombatState);
    if (cs && this.session.tick - cs.lastHit < 3 && !fp) bar.circle(0, 0, 7).stroke({ width: 1, color: 0xfff2c0, alpha: 0.8 });
    // Worker activity hint: a small hammer mark while building or repairing.
    const wk = w.get(e, Worker);
    if (wk && (wk.state === "building" || wk.state === "repairing")) {
      bar.rect(3, -7, 4, 2).fill(0xd8c690);
      bar.rect(4.5, -7, 1, 5).fill(0x8a6a3a);
    }
  }

  private drawProjectiles() {
    const g = this.projectiles;
    g.clear();
    for (const pe of this.session.world.query(Projectile)) {
      const p = this.session.world.get(pe, Projectile)!;
      const x = (p.x / 1000) * TILE_PX;
      const y = (p.y / 1000) * TILE_PX;
      if (p.kind === "bolt") {
        g.circle(x, y, 2.6).fill({ color: 0x9b7bd8, alpha: 0.9 });
        g.circle(x, y, 1.2).fill(0xf0e6ff);
      } else {
        const dx = p.tx - p.x;
        const dy = p.ty - p.y;
        const d = Math.hypot(dx, dy) || 1;
        g.moveTo(x, y).lineTo(x - (dx / d) * 5, y - (dy / d) * 5).stroke({ width: 1, color: 0xf2efe6 });
      }
    }
  }

  private drawOverlay() {
    const g = this.overlay;
    g.clear();
    const w = this.session.world;
    if (this.placement && this.lineStart && this.lineCheck) {
      for (const t of this.lineCheck.tiles) {
        g.rect(t.x * TILE_PX, t.y * TILE_PX, TILE_PX, TILE_PX).fill({ color: t.ok ? 0x5fbf4a : 0xc0392b, alpha: 0.5 });
      }
    } else if (this.placement && this.placementCheck) {
      const { at, check } = this.placementCheck;
      check.tiles.forEach((ok, i) => {
        const tx = at.x + (i % check.w);
        const ty = at.y + Math.floor(i / check.w);
        g.rect(tx * TILE_PX, ty * TILE_PX, TILE_PX, TILE_PX).fill({ color: ok && check.ok ? 0x5fbf4a : ok ? 0xe0a63a : 0xc0392b, alpha: 0.45 });
      });
      g.rect(at.x * TILE_PX, at.y * TILE_PX, check.w * TILE_PX, check.h * TILE_PX).stroke({ width: 1.5, color: check.ok ? 0x9fe07a : 0xe06a5a });
    } else if (this.hoverTile) {
      g.rect(this.hoverTile.x * TILE_PX, this.hoverTile.y * TILE_PX, TILE_PX, TILE_PX).stroke({ width: 1, color: 0xecc94b, alpha: 0.9 });
    }
    for (const e of this.selected) {
      if (!w.isAlive(e)) continue;
      const fp = w.get(e, Footprint);
      if (fp) {
        g.rect(fp.x * TILE_PX - 2, fp.y * TILE_PX - 2, fp.w * TILE_PX + 4, fp.h * TILE_PX + 4).stroke({ width: 2, color: 0xecc94b });
        const tier = w.get(e, BuildingState)?.tier ?? 0;
        const defense = tier > 0 ? this.session.defOf(e)?.tiers[tier - 1]?.defense : undefined;
        if (defense) {
          const reach = (defense.range + Math.max(fp.w, fp.h) / 2) * TILE_PX;
          g.circle((fp.x + fp.w / 2) * TILE_PX, (fp.y + fp.h / 2) * TILE_PX, reach).stroke({ width: 1, color: 0xecc94b, alpha: 0.35 });
        }
      } else {
        const p = this.renderPos(e);
        const r = w.get(e, Renderable)!;
        g.circle(p.x * TILE_PX, p.y * TILE_PX, r.radiusTiles * TILE_PX + 3).stroke({ width: 1.5, color: 0xecc94b });
        // Show the remaining path of selected moving units.
        const m = w.get(e, Movement);
        if (m) {
          g.moveTo(p.x * TILE_PX, p.y * TILE_PX);
          for (let i = m.next; i < m.path.length; i++) g.lineTo((m.path[i]![0] + 0.5) * TILE_PX, (m.path[i]![1] + 0.5) * TILE_PX);
          g.stroke({ width: 1, color: 0xecc94b, alpha: 0.5 });
        }
      }
    }
  }

  /** Dashed gold lines between this player's capital and its trade partners' capitals. */
  private drawTradeRoutes() {
    const g = this.overlay;
    const s = this.session;
    const home = s.world.get(s.players[this.player]!.capital, Position);
    if (!home) return;
    for (const other of s.players) {
      if (other.index === this.player) continue;
      const r = s.diplomacy.rel(this.player, other.index);
      if (!r.trade || r.stance === "war") continue;
      const there = s.world.get(other.capital, Position);
      if (!there) continue;
      const ax = (home.x / 1000) * TILE_PX;
      const ay = (home.y / 1000) * TILE_PX;
      const bx = (there.x / 1000) * TILE_PX;
      const by = (there.y / 1000) * TILE_PX;
      const len = Math.hypot(bx - ax, by - ay);
      const dash = 6;
      for (let d = 0; d < len; d += dash * 2) {
        const t0 = d / len;
        const t1 = Math.min(1, (d + dash) / len);
        g.moveTo(ax + (bx - ax) * t0, ay + (by - ay) * t0).lineTo(ax + (bx - ax) * t1, ay + (by - ay) * t1);
      }
      g.stroke({ width: 1.5, color: 0xecc94b, alpha: 0.6 });
    }
  }

  /** Expanding, fading rings where spells landed. */
  private drawSpellFlashes() {
    const g = this.overlay;
    const tps = this.session.ticksPerSecond;
    for (const f of this.session.spellFlashes) {
      const age = (this.session.tick - f.tick) / (2 * tps);
      if (age < 0 || age > 1) continue;
      const color = SCHOOL_COLOR[f.school] ?? 0xecc94b;
      g.circle(f.x * TILE_PX, f.y * TILE_PX, f.radius * TILE_PX * (0.6 + age * 0.4)).fill({ color, alpha: 0.25 * (1 - age) }).stroke({ width: 2, color, alpha: 1 - age });
    }
  }

  /** Screen-space selection box and the rally flags of selected buildings (drawn in world space). */
  private drawSelectionExtras() {
    const g = this.overlay;
    if (this.box) {
      const a = screenToWorld(this.camera, Math.min(this.box.x0, this.box.x1), Math.min(this.box.y0, this.box.y1));
      const b = screenToWorld(this.camera, Math.max(this.box.x0, this.box.x1), Math.max(this.box.y0, this.box.y1));
      g.rect(a.x * TILE_PX, a.y * TILE_PX, (b.x - a.x) * TILE_PX, (b.y - a.y) * TILE_PX)
        .fill({ color: 0xecc94b, alpha: 0.08 })
        .stroke({ width: 1, color: 0xecc94b, alpha: 0.9 });
    }
    for (const e of this.selected) {
      const rally = this.session.world.get(e, Production)?.rally;
      const pos = this.session.world.get(e, Position);
      if (!rally || !pos) continue;
      const rx = (rally.x + 0.5) * TILE_PX;
      const ry = (rally.y + 0.5) * TILE_PX;
      g.moveTo((pos.x / 1000) * TILE_PX, (pos.y / 1000) * TILE_PX).lineTo(rx, ry).stroke({ width: 1, color: 0xecc94b, alpha: 0.4 });
      g.moveTo(rx, ry).lineTo(rx, ry - 9).stroke({ width: 1.2, color: 0x3a2a1a });
      g.poly([rx, ry - 9, rx + 6, ry - 7, rx, ry - 5]).fill(0xecc94b);
    }
  }

  // ───────────── Placement ─────────────

  private placementDef() {
    return this.placement ? this.session.cultureCiv(this.player, this.placement.civ)?.buildings.find((b) => b.id === this.placement!.building) : undefined;
  }

  private placementOrigin(): { x: number; y: number } | null {
    if (!this.placement || !this.hoverTile) return null;
    const def = this.placementDef();
    if (!def) return null;
    const rot = this.placement.rotated && def.rotatable;
    const w = rot ? def.footprint.h : def.footprint.w;
    const h = rot ? def.footprint.w : def.footprint.h;
    // Centre the footprint on the cursor tile.
    return { x: this.hoverTile.x - Math.floor((w - 1) / 2), y: this.hoverTile.y - Math.floor((h - 1) / 2) };
  }

  private isWallPlacement() {
    return !!this.placement && !!this.placementDef()?.wall;
  }

  private refreshPlacement(force: boolean) {
    if (!this.placement) {
      if (force) this.callbacks.onPlacement?.(null, null);
      return;
    }
    if (this.lineStart && this.hoverTile) {
      const key = `${this.lineStart.x},${this.lineStart.y}>${this.hoverTile.x},${this.hoverTile.y}`;
      if (!force && this.lineCheck?.key === key) return;
      const tiles = this.session.checkLine(this.player, this.placement.building, this.lineStart.x, this.lineStart.y, this.hoverTile.x, this.hoverTile.y, this.placement.civ);
      this.lineCheck = { key, tiles };
      const ok = tiles.filter((t) => t.ok).length;
      const firstBad = tiles.find((t) => !t.ok)?.reasons[0];
      this.callbacks.onPlacement?.(this.placement, {
        ok: ok > 0,
        reasons: [`${ok} of ${tiles.length} segments can be built${firstBad ? ` (${firstBad})` : ""}`],
        tiles: [],
        w: 1,
        h: 1,
      });
      return;
    }
    const at = this.placementOrigin();
    if (!at) {
      this.placementCheck = null;
      if (force) this.callbacks.onPlacement?.(this.placement, null);
      return;
    }
    const check = this.session.checkPlacement(this.player, this.placement.building, at.x, at.y, this.placement.rotated, this.placement.civ);
    const key = `${at.x},${at.y},${this.placement.rotated}|${check.ok}|${check.reasons.join(";")}`;
    if (!force && this.placementCheck?.key === key) return;
    this.placementCheck = { key, at, check };
    this.callbacks.onPlacement?.(this.placement, check);
  }

  private confirmLine() {
    if (!this.placement || !this.lineStart || !this.hoverTile) return;
    const builders = this.getSelection().filter((e) => this.session.world.has(e, Worker));
    const r = this.driver.submit({
      type: "place-line",
      player: this.player,
      building: this.placement.building,
      x1: this.lineStart.x,
      y1: this.lineStart.y,
      x2: this.hoverTile.x,
      y2: this.hoverTile.y,
      builders,
      ...(this.placement.civ ? { civ: this.placement.civ } : {}),
    });
    this.lineStart = null;
    this.lineCheck = null;
    this.callbacks.onCommand?.(r.ok, r.ok ? `${r.count ?? 1} wall segment${(r.count ?? 1) === 1 ? "" : "s"} placed` : r.reason);
    if (r.ok && !this.shiftHeld) this.setPlacement(null);
    else this.refreshPlacement(true);
  }

  private confirmPlacement() {
    const at = this.placementOrigin();
    if (!this.placement || !at) return;
    const builders = this.getSelection().filter((e) => this.session.world.has(e, Worker));
    const r = this.driver.submit({
      type: "place",
      player: this.player,
      building: this.placement.building,
      x: at.x,
      y: at.y,
      rotated: this.placement.rotated,
      builders,
      queue: this.shiftHeld,
      ...(this.placement.civ ? { civ: this.placement.civ } : {}),
    });
    const name = this.placementDef()?.name ?? "Building";
    this.callbacks.onCommand?.(r.ok, r.ok ? `${name} placed` : r.reason);
    if (r.ok && !this.shiftHeld) this.setPlacement(null);
    else this.refreshPlacement(true);
  }

  /** Right-click: contextual order for the selected units. */
  private contextOrder(wx: number, wy: number) {
    const w = this.session.world;
    const selection = this.getSelection();
    const units = selection.filter((e) => !w.has(e, Footprint));
    // A selected training building: right-click sets its rally point.
    if (units.length === 0) {
      const b = selection.find((e) => w.has(e, Footprint) && (this.session.defOf(e)?.trains.length ?? 0) > 0);
      if (b === undefined) return;
      const r = this.driver.submit({ type: "set-rally", player: this.player, building: b, x: Math.floor(wx), y: Math.floor(wy) });
      this.callbacks.onCommand?.(r.ok, r.ok ? "Rally point set" : r.reason);
      return;
    }
    const target = this.session.pick(wx, wy);
    const soldiers = units.filter((u) => w.has(u, Order));
    const targetOwner = target === undefined ? undefined : w.get(target, Ownership)?.player;
    const workers = units.filter((u) => w.has(u, Worker));
    if (target !== undefined && w.get(target, Kind)?.category === "site") {
      // Walk to an ancient sanctuary (reaching it claims its boon).
      const p = w.get(target, Position)!;
      const x = Math.floor(p.x / 1000);
      const y = Math.floor(p.y / 1000);
      const r =
        soldiers.length > 0
          ? this.driver.submit({ type: "order", player: this.player, units, order: "move", x, y, formation: this.formation })
          : this.driver.submit({ type: "move", player: this.player, units, x, y, queue: this.shiftHeld });
      this.callbacks.onCommand?.(r.ok, r.ok ? "Heading for the sanctuary" : r.reason);
      return;
    }
    if (target !== undefined && w.get(target, Kind)?.category === "creature" && workers.length > 0 && soldiers.length === 0) {
      const r = this.driver.submit({ type: "hunt", player: this.player, units: workers, target, queue: this.shiftHeld });
      this.callbacks.onCommand?.(r.ok, r.ok ? "Hunting" : r.reason);
      return;
    }
    if (target !== undefined && targetOwner !== undefined && targetOwner !== this.player && soldiers.length > 0) {
      const r = this.driver.submit({ type: "order", player: this.player, units: soldiers, order: "attack", target });
      this.callbacks.onCommand?.(r.ok, r.ok ? "Attacking" : r.reason);
      return;
    }
    if (target !== undefined && targetOwner === this.player && soldiers.length > 0 && soldiers.length === units.length && !selection.includes(target)) {
      const order = w.has(target, Footprint) ? "guard" : "follow";
      const r = this.driver.submit({ type: "order", player: this.player, units: soldiers, order, target });
      this.callbacks.onCommand?.(r.ok, r.ok ? (order === "guard" ? "Guarding" : "Following") : r.reason);
      return;
    }
    if (target !== undefined && w.has(target, Footprint) && w.get(target, Ownership)?.player === this.player) {
      const r = this.driver.submit({ type: "assign", player: this.player, units, target, queue: this.shiftHeld });
      this.callbacks.onCommand?.(r.ok, r.ok ? "Workers assigned" : r.reason);
      return;
    }
    const tx = Math.floor(wx);
    const ty = Math.floor(wy);
    const map = this.session.map;
    if (map.inBounds(tx, ty) && DEPOSIT_RESOURCE[map.deposit[map.idx(tx, ty)]!] && units.some((u) => w.has(u, Worker))) {
      const r = this.driver.submit({ type: "gather", player: this.player, units, x: tx, y: ty, queue: this.shiftHeld });
      this.callbacks.onCommand?.(r.ok, r.ok ? `Gathering ${DEPOSIT_RESOURCE[map.deposit[map.idx(tx, ty)]!]}` : r.reason);
      return;
    }
    const r =
      soldiers.length > 0
        ? this.driver.submit({ type: "order", player: this.player, units, order: "move", x: tx, y: ty, formation: this.formation })
        : this.driver.submit({ type: "move", player: this.player, units, x: tx, y: ty, queue: this.shiftHeld });
    this.callbacks.onCommand?.(r.ok, r.ok ? "Moving" : r.reason);
  }

  // ───────────── Input ─────────────

  private tileAt(sx: number, sy: number) {
    const p = screenToWorld(this.camera, sx, sy);
    return { wx: p.x, wy: p.y, x: Math.floor(p.x), y: Math.floor(p.y) };
  }

  private local(e: PointerEvent | WheelEvent) {
    const rect = this.app.canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  private setHover(x: number, y: number) {
    const next = this.session.map.inBounds(x, y) ? { x, y } : null;
    if (next?.x === this.hoverTile?.x && next?.y === this.hoverTile?.y) return;
    this.hoverTile = next;
    this.callbacks.onHover?.(next);
    this.refreshPlacement(false);
  }

  private bindInput(canvas: HTMLCanvasElement) {
    const on = <K extends keyof HTMLElementEventMap>(
      t: HTMLElement | Window,
      type: K,
      fn: (e: HTMLElementEventMap[K]) => void,
      opts?: AddEventListenerOptions,
    ) => {
      t.addEventListener(type, fn as EventListener, opts);
      this.cleanup.push(() => t.removeEventListener(type, fn as EventListener, opts));
    };

    on(canvas, "wheel", (e) => {
      e.preventDefault();
      // At the farthest view, keep scrolling out to rise above the land.
      if (e.deltaY > 0 && this.camera.zoom <= MIN_ZOOM * 1.001 && this.callbacks.onZoomOutLimit) {
        this.ascendPull += e.deltaY;
        if (this.ascendPull > 240) {
          this.ascendPull = 0;
          this.callbacks.onZoomOutLimit();
        }
        return;
      }
      if (e.deltaY < 0) this.ascendPull = 0;
      const p = this.local(e);
      this.camera = zoomAt(this.camera, p.x, p.y, Math.exp(-e.deltaY * 0.0015));
      this.emitCamera(true);
    }, { passive: false });

    on(canvas, "contextmenu", (e) => e.preventDefault());

    on(canvas, "pointerdown", (e) => {
      canvas.focus();
      const p = this.local(e);
      this.shiftHeld = e.shiftKey;
      if (e.pointerType === "touch") {
        this.touches.set(e.pointerId, p);
        if (this.touches.size === 2) {
          const [a, b] = [...this.touches.values()];
          this.pinchDist = Math.hypot(a!.x - b!.x, a!.y - b!.y);
          this.dragging = null;
          return;
        }
      }
      if (e.button === 2) {
        if (this.placement) this.setPlacement(null);
        else if (this.commandMode) this.setCommandMode(null);
        else {
          const t = this.tileAt(p.x, p.y);
          this.contextOrder(t.wx, t.wy);
        }
        return;
      }
      const pan = e.button === 1 || (e.button === 0 && this.spaceHeld) || (e.pointerType === "touch" && !this.placement);
      if (e.button !== 0 && e.button !== 1) return;
      if (e.button === 0 && !this.spaceHeld && this.isWallPlacement()) {
        // Walls: press to anchor the line, drag, release to build it.
        const t = this.tileAt(p.x, p.y);
        this.setHover(t.x, t.y);
        this.lineStart = { x: t.x, y: t.y };
        this.refreshPlacement(true);
      }
      this.dragging = { id: e.pointerId, x: p.x, y: p.y, sx: p.x, sy: p.y, moved: false, pan };
      canvas.setPointerCapture(e.pointerId);
    });

    on(canvas, "pointermove", (e) => {
      const p = this.local(e);
      this.pointer = p;
      this.shiftHeld = e.shiftKey;
      if (e.pointerType === "touch" && this.touches.has(e.pointerId)) {
        this.touches.set(e.pointerId, p);
        if (this.touches.size === 2) {
          const [a, b] = [...this.touches.values()];
          const d = Math.hypot(a!.x - b!.x, a!.y - b!.y);
          if (this.pinchDist > 0) {
            this.camera = zoomAt(this.camera, (a!.x + b!.x) / 2, (a!.y + b!.y) / 2, d / this.pinchDist);
            this.emitCamera(false);
          }
          this.pinchDist = d;
          return;
        }
      }
      const t = this.tileAt(p.x, p.y);
      this.setHover(t.x, t.y);
      const d = this.dragging;
      if (d && d.id === e.pointerId) {
        const dx = p.x - d.x;
        const dy = p.y - d.y;
        if (!d.moved && Math.hypot(dx, dy) > 5) d.moved = true;
        if (d.moved && d.pan) {
          this.camera = panByScreen(this.camera, dx, dy);
          d.x = p.x;
          d.y = p.y;
          this.emitCamera(false);
        } else if (d.moved && !this.placement && !this.commandMode) {
          this.box = { x0: d.sx, y0: d.sy, x1: p.x, y1: p.y };
        }
      }
    });

    const end = (e: PointerEvent) => {
      this.touches.delete(e.pointerId);
      if (this.touches.size < 2) this.pinchDist = 0;
      const d = this.dragging;
      if (!d || d.id !== e.pointerId) return;
      this.dragging = null;
      if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
      if (this.lineStart && e.type === "pointerup" && (e.button === 0 || e.pointerType === "touch")) {
        const p = this.local(e);
        const t = this.tileAt(p.x, p.y);
        this.shiftHeld = e.shiftKey;
        this.setHover(t.x, t.y);
        this.confirmLine();
        this.emitCamera(true);
        return;
      }
      if (this.box && e.type === "pointerup") {
        this.selectBox(this.box.x0, this.box.y0, this.box.x1, this.box.y1, e.shiftKey);
        this.box = null;
        this.emitSelection(null);
      }
      this.box = null;
      if (!d.moved && !this.spaceHeld && (e.button === 0 || e.pointerType === "touch") && e.type === "pointerup") {
        const p = this.local(e);
        const t = this.tileAt(p.x, p.y);
        this.shiftHeld = e.shiftKey;
        if (this.placement) {
          this.setHover(t.x, t.y);
          this.confirmPlacement();
        } else if (this.commandMode) {
          this.completeCommand(t.wx, t.wy);
        } else {
          const hit = this.session.pick(t.wx, t.wy);
          const now = performance.now();
          const doubleClick = hit !== undefined && this.lastClick?.entity === hit && now - this.lastClick.at < 350;
          this.lastClick = hit === undefined ? null : { entity: hit, at: now };
          if (doubleClick && this.session.world.get(hit, Ownership)?.player === this.player && !this.session.world.has(hit, Footprint)) {
            this.selectSameType(hit);
          } else if (e.shiftKey && hit !== undefined && this.session.world.get(hit, Ownership)?.player === this.player) {
            // Shift-click toggles units in a multi-selection.
            if (this.selected.has(hit)) this.selected.delete(hit);
            else this.selected.add(hit);
          } else this.selected = new Set(hit === undefined ? [] : [hit]);
          this.emitSelection(this.session.map.inBounds(t.x, t.y) ? { x: t.x, y: t.y } : null);
        }
      }
      this.emitCamera(true);
    };
    on(canvas, "pointerup", end);
    on(canvas, "pointercancel", end);
    on(canvas, "pointerleave", () => {
      this.pointer = null;
      this.setHover(-1, -1);
    });

    on(window, "keydown", (e) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT")) return;
      this.shiftHeld = e.shiftKey;
      if (e.code === "Space") {
        this.spaceHeld = true;
        if (target === canvas) e.preventDefault();
      }
      if (["KeyW", "KeyA", "KeyS", "KeyD", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.code)) {
        this.keys.add(e.code);
        if (e.code.startsWith("Arrow")) e.preventDefault();
      }
      if (e.code === "Escape") {
        if (this.placement) this.setPlacement(null);
        else if (this.commandMode) this.setCommandMode(null);
        else this.setSelection([]);
      }
      const digit = /^Digit([1-9])$/.exec(e.code)?.[1];
      if (digit) {
        e.preventDefault();
        this.controlGroup(digit, e.ctrlKey || e.metaKey);
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.code === "KeyR") this.rotatePlacement();
      if (e.code === "KeyF") this.focusSelected();
      if (e.code === "KeyC" || e.code === "Home") this.jumpToCapital();
      const hasSoldiers = this.getSelection().some((u) => this.session.world.has(u, Order));
      if (hasSoldiers) {
        if (e.code === "KeyQ") this.setCommandMode("attack-move");
        if (e.code === "KeyE") this.setCommandMode("patrol");
        if (e.code === "KeyG") this.setCommandMode("guard");
        if (e.code === "KeyH") this.orderSelected("hold");
        if (e.code === "KeyX") this.orderSelected("stop");
        if (e.code === "KeyZ") this.orderSelected("retreat");
      }
      if (e.code === "Equal" || e.code === "NumpadAdd") this.zoomBy(1.25);
      if (e.code === "Minus" || e.code === "NumpadSubtract") this.zoomBy(0.8);
    });
    on(window, "keyup", (e) => {
      this.keys.delete(e.code);
      this.shiftHeld = e.shiftKey;
      if (e.code === "Space") this.spaceHeld = false;
    });
    on(window, "blur", () => {
      this.keys.clear();
      this.spaceHeld = false;
      this.shiftHeld = false;
    });
  }
}
