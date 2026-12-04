import { Application, Container, Graphics, Rectangle, Sprite, type Texture } from "pixi.js";
import {
  centerOn,
  createCamera,
  edgeScrollDir,
  moveBy,
  panByScreen,
  resize,
  screenToWorld,
  visibleTiles,
  zoomAt,
  type CameraState,
} from "@aetheryon/camera-engine";
import { Footprint, Kind, Ownership, Position, Renderable, type Entity } from "@aetheryon/game-engine";
import type { GameSession } from "@aetheryon/simulation";
import { DepositId, terrainDef, type TileMap } from "@aetheryon/terrain-engine";
import { PLAYER_COLORS, shade, tileJitter } from "./palette";

/** Pixels per tile in baked chunk textures (world space). Camera zoom scales this. */
export const TILE_PX = 16;
export const CHUNK = 32;
/** Baked chunk textures kept on the GPU at once; older ones are released (chunk streaming). */
const MAX_BAKED_CHUNKS = 96;

export type RendererSettings = {
  /** Keyboard / edge-scroll speed in screen pixels per second. */
  cameraSpeed: number;
  edgeScroll: boolean;
};

export type RendererCallbacks = {
  onHover?: (tile: { x: number; y: number } | null) => void;
  onSelect?: (entity: Entity | null, tile: { x: number; y: number } | null) => void;
  onCamera?: (camera: CameraState) => void;
};

/** Optional approved art. Keys come from definitions' `assetKey`; missing keys draw placeholders. */
export type AssetManifest = Map<string, Texture>;

type ChunkEntry = { sprite: Sprite; lastUsed: number };

/**
 * PixiJS renderer for the settlement / battlefield map. Owns the frame loop: advances the camera
 * and the simulation clock, culls chunks, and redraws dynamic layers. React only receives
 * callbacks when hover, selection or camera actually change.
 */
export class GameRenderer {
  private app = new Application();
  private world = new Container();
  private terrainLayer = new Container();
  private territory = new Graphics();
  private entityLayer = new Container();
  private overlay = new Graphics();
  private chunks = new Map<number, ChunkEntry>();
  private entityGfx = new Map<Entity, Container>();
  private frame = 0;
  private camera!: CameraState;
  private keys = new Set<string>();
  private pointer: { x: number; y: number } | null = null;
  private dragging: { id: number; x: number; y: number; moved: boolean; pan: boolean } | null = null;
  private touches = new Map<number, { x: number; y: number }>();
  private pinchDist = 0;
  private spaceHeld = false;
  private hoverTile: { x: number; y: number } | null = null;
  private selected: Entity | null = null;
  private lastCameraEmit = 0;
  private destroyed = false;
  private cleanup: (() => void)[] = [];

  constructor(
    private readonly session: GameSession,
    private settings: RendererSettings,
    private readonly callbacks: RendererCallbacks = {},
    private readonly assets: AssetManifest = new Map(),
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

    this.world.addChild(this.terrainLayer, this.territory, this.entityLayer, this.overlay);
    this.app.stage.addChild(this.world);

    const map = this.session.map;
    const capital = this.session.capitalCentre(0);
    this.camera = centerOn(createCamera(map.width, map.height, host.clientWidth, host.clientHeight, 24), capital.x, capital.y);
    this.drawTerritory();
    this.bindInput(this.app.canvas);
    this.app.ticker.add((t) => this.tick(t.deltaMS));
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

  // ───────────── Public camera commands (used by HUD and minimap) ─────────────

  getCamera(): CameraState {
    return this.camera;
  }

  centerOn(x: number, y: number) {
    this.camera = centerOn(this.camera, x, y);
    this.emitCamera(true);
  }

  focusSelected(): boolean {
    if (this.selected === null) return false;
    const p = this.session.world.get(this.selected, Position);
    if (!p) return false;
    this.centerOn(p.x / 1000, p.y / 1000);
    return true;
  }

  jumpToCapital() {
    const c = this.session.capitalCentre(0);
    this.centerOn(c.x, c.y);
  }

  zoomBy(factor: number) {
    this.camera = zoomAt(this.camera, this.camera.viewW / 2, this.camera.viewH / 2, factor);
    this.emitCamera(true);
  }

  select(entity: Entity | null) {
    this.selected = entity;
    const p = entity === null ? null : this.session.world.get(entity, Position);
    this.callbacks.onSelect?.(entity, p ? { x: Math.floor(p.x / 1000), y: Math.floor(p.y / 1000) } : null);
  }

  // ───────────── Frame loop ─────────────

  private tick(dtMs: number) {
    if (!this.camera) return;
    this.frame++;
    const host = this.app.canvas.parentElement;
    if (host && (host.clientWidth !== this.camera.viewW || host.clientHeight !== this.camera.viewH)) {
      this.camera = resize(this.camera, host.clientWidth, host.clientHeight);
    }

    // Keyboard and edge scrolling.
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

    // Fixed-step simulation, independent of render rate.
    this.session.clock.advance(dtMs, () => this.session.step());

    this.applyCamera();
    this.cullChunks();
    this.drawEntities();
    this.drawOverlay();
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

  // ───────────── Terrain chunks ─────────────

  private cullChunks() {
    const map = this.session.map;
    const v = visibleTiles(this.camera, 2);
    const cx0 = Math.floor(v.x0 / CHUNK);
    const cy0 = Math.floor(v.y0 / CHUNK);
    const cx1 = Math.floor(v.x1 / CHUNK);
    const cy1 = Math.floor(v.y1 / CHUNK);
    const cols = Math.ceil(map.width / CHUNK);
    for (const c of this.chunks.values()) c.sprite.visible = false;
    for (let cy = cy0; cy <= cy1; cy++)
      for (let cx = cx0; cx <= cx1; cx++) {
        const key = cy * cols + cx;
        let entry = this.chunks.get(key);
        if (!entry) entry = this.bakeChunk(cx, cy, key);
        entry.sprite.visible = true;
        entry.lastUsed = this.frame;
      }
    if (this.chunks.size > MAX_BAKED_CHUNKS) {
      const stale = [...this.chunks.entries()]
        .filter(([, c]) => !c.sprite.visible)
        .sort((a, b) => a[1].lastUsed - b[1].lastUsed);
      for (const [key, c] of stale.slice(0, this.chunks.size - MAX_BAKED_CHUNKS)) {
        c.sprite.destroy();
        c.sprite.texture.destroy(true);
        this.chunks.delete(key);
      }
    }
  }

  private bakeChunk(cx: number, cy: number, key: number): ChunkEntry {
    const map = this.session.map;
    const g = new Graphics();
    const x0 = cx * CHUNK;
    const y0 = cy * CHUNK;
    const x1 = Math.min(map.width, x0 + CHUNK);
    const y1 = Math.min(map.height, y0 + CHUNK);
    for (let y = y0; y < y1; y++)
      for (let x = x0; x < x1; x++) drawTile(g, map, x, y, (x - x0) * TILE_PX, (y - y0) * TILE_PX);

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
        const color = PLAYER_COLORS[o % PLAYER_COLORS.length]!;
        const px = x * TILE_PX;
        const py = y * TILE_PX;
        const other = (nx: number, ny: number) => !map.inBounds(nx, ny) || map.owner[map.idx(nx, ny)] !== o;
        if (other(x, y - 1)) g.rect(px, py, TILE_PX, 1.5);
        if (other(x, y + 1)) g.rect(px, py + TILE_PX - 1.5, TILE_PX, 1.5);
        if (other(x - 1, y)) g.rect(px, py, 1.5, TILE_PX);
        if (other(x + 1, y)) g.rect(px + TILE_PX - 1.5, py, 1.5, TILE_PX);
        g.fill({ color, alpha: 0.9 });
      }
  }

  // ───────────── Entities (placeholder art unless the manifest provides a texture) ─────────────

  private drawEntities() {
    const w = this.session.world;
    const live = new Set<Entity>();
    const v = visibleTiles(this.camera, 4);
    for (const e of w.query(Position, Renderable, Ownership)) {
      live.add(e);
      const p = w.get(e, Position)!;
      const tx = p.x / 1000;
      const ty = p.y / 1000;
      let gfx = this.entityGfx.get(e);
      if (!gfx) {
        gfx = this.createEntityGfx(e);
        this.entityGfx.set(e, gfx);
        this.entityLayer.addChild(gfx);
      }
      gfx.visible = tx >= v.x0 && tx <= v.x1 + 1 && ty >= v.y0 && ty <= v.y1 + 1;
      gfx.position.set(tx * TILE_PX, ty * TILE_PX);
    }
    for (const [e, gfx] of this.entityGfx)
      if (!live.has(e)) {
        gfx.destroy({ children: true });
        this.entityGfx.delete(e);
      }
  }

  private createEntityGfx(e: Entity): Container {
    const w = this.session.world;
    const r = w.get(e, Renderable)!;
    const owner = w.get(e, Ownership)!.player;
    const color = PLAYER_COLORS[owner % PLAYER_COLORS.length]!;
    const tex = this.assets.get(r.assetKey);
    const c = new Container();
    c.label = `placeholder:${r.assetKey}`;
    const fp = w.get(e, Footprint);
    if (tex) {
      const s = new Sprite(tex);
      s.anchor.set(0.5);
      s.width = (fp ? fp.w : r.radiusTiles * 2) * TILE_PX;
      s.height = (fp ? fp.h : r.radiusTiles * 2) * TILE_PX;
      c.addChild(s);
      return c;
    }
    const g = new Graphics();
    if (fp) {
      // Placeholder top-down building: hipped roof seen from above, with the owner's banner.
      const W = fp.w * TILE_PX;
      const H = fp.h * TILE_PX;
      g.rect(-W / 2, -H / 2, W, H).fill(0x4a3f36).stroke({ width: 1.5, color: 0x1a1512 });
      g.rect(-W / 2 + 3, -H / 2 + 3, W - 6, H - 6).fill(0x8a8f9a);
      g.poly([-W / 2 + 3, -H / 2 + 3, 0, -4, W / 2 - 3, -H / 2 + 3]).fill(0x7a7f8a);
      g.poly([-W / 2 + 3, H / 2 - 3, 0, 4, W / 2 - 3, H / 2 - 3]).fill(0x6a6f7a);
      g.rect(-W / 2 + 3, -4, W - 6, 8).fill(0x5b5f69);
      g.moveTo(-W / 2 + 3, 0).lineTo(W / 2 - 3, 0).stroke({ width: 1, color: 0x3a3d44 });
      g.rect(-3, -H / 2 - 6, 6, 9).fill(color).stroke({ width: 1, color: 0x1a1512 });
    } else {
      const kind = w.get(e, Kind)!;
      const rad = r.radiusTiles * TILE_PX;
      g.circle(0, 0, rad + 1.5).fill({ color: 0x000000, alpha: 0.35 });
      if (kind.defId === "scout") {
        g.poly([0, -rad - 1, rad + 1, 0, 0, rad + 1, -rad - 1, 0]).fill(color).stroke({ width: 1, color: 0xf2efe6 });
      } else {
        g.circle(0, 0, rad).fill(color).stroke({ width: 1, color: 0xf2efe6 });
        g.circle(0, 0, rad * 0.35).fill(0xd8c690);
      }
    }
    c.addChild(g);
    return c;
  }

  private drawOverlay() {
    const g = this.overlay;
    g.clear();
    if (this.hoverTile) {
      g.rect(this.hoverTile.x * TILE_PX, this.hoverTile.y * TILE_PX, TILE_PX, TILE_PX).stroke({
        width: 1,
        color: 0xecc94b,
        alpha: 0.9,
      });
    }
    if (this.selected !== null && this.session.world.isAlive(this.selected)) {
      const w = this.session.world;
      const fp = w.get(this.selected, Footprint);
      if (fp) {
        g.rect(fp.x * TILE_PX - 2, fp.y * TILE_PX - 2, fp.w * TILE_PX + 4, fp.h * TILE_PX + 4).stroke({ width: 2, color: 0xecc94b });
      } else {
        const p = w.get(this.selected, Position)!;
        const r = w.get(this.selected, Renderable)!;
        g.circle((p.x / 1000) * TILE_PX, (p.y / 1000) * TILE_PX, r.radiusTiles * TILE_PX + 3).stroke({ width: 1.5, color: 0xecc94b });
      }
    }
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
    const inside = this.session.map.inBounds(x, y);
    const next = inside ? { x, y } : null;
    if (next?.x === this.hoverTile?.x && next?.y === this.hoverTile?.y) return;
    this.hoverTile = next;
    this.callbacks.onHover?.(next);
  }

  private bindInput(canvas: HTMLCanvasElement) {
    const on = <K extends keyof HTMLElementEventMap>(t: HTMLElement | Window, type: K, fn: (e: HTMLElementEventMap[K]) => void, opts?: AddEventListenerOptions) => {
      t.addEventListener(type, fn as EventListener, opts);
      this.cleanup.push(() => t.removeEventListener(type, fn as EventListener, opts));
    };

    on(canvas, "wheel", (e) => {
      e.preventDefault();
      const p = this.local(e);
      this.camera = zoomAt(this.camera, p.x, p.y, Math.exp(-e.deltaY * 0.0015));
      this.emitCamera(true);
    }, { passive: false });

    on(canvas, "contextmenu", (e) => e.preventDefault());

    on(canvas, "pointerdown", (e) => {
      canvas.focus();
      const p = this.local(e);
      if (e.pointerType === "touch") {
        this.touches.set(e.pointerId, p);
        if (this.touches.size === 2) {
          const [a, b] = [...this.touches.values()];
          this.pinchDist = Math.hypot(a!.x - b!.x, a!.y - b!.y);
          this.dragging = null;
          return;
        }
      }
      const pan = e.button === 1 || (e.button === 0 && this.spaceHeld) || e.pointerType === "touch";
      if (e.button !== 0 && e.button !== 1) return;
      this.dragging = { id: e.pointerId, x: p.x, y: p.y, moved: false, pan };
      canvas.setPointerCapture(e.pointerId);
    });

    on(canvas, "pointermove", (e) => {
      const p = this.local(e);
      this.pointer = p;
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
      if (!d.moved && !this.spaceHeld && (e.button === 0 || e.pointerType === "touch") && e.type === "pointerup") {
        const p = this.local(e);
        const t = this.tileAt(p.x, p.y);
        const hit = this.session.pick(t.wx, t.wy);
        this.selected = hit ?? null;
        this.callbacks.onSelect?.(this.selected, this.session.map.inBounds(t.x, t.y) ? { x: t.x, y: t.y } : null);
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
      if (e.code === "Space") {
        this.spaceHeld = true;
        if (target === canvas) e.preventDefault();
      }
      if (["KeyW", "KeyA", "KeyS", "KeyD", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.code)) {
        this.keys.add(e.code);
        if (e.code.startsWith("Arrow")) e.preventDefault();
      }
      if (e.code === "KeyF") this.focusSelected();
      if (e.code === "KeyH" || e.code === "Home") this.jumpToCapital();
      if (e.code === "Equal" || e.code === "NumpadAdd") this.zoomBy(1.25);
      if (e.code === "Minus" || e.code === "NumpadSubtract") this.zoomBy(0.8);
    });
    on(window, "keyup", (e) => {
      this.keys.delete(e.code);
      if (e.code === "Space") this.spaceHeld = false;
    });
    on(window, "blur", () => {
      this.keys.clear();
      this.spaceHeld = false;
    });
  }
}

/** Draws one terrain tile with autotiled edges and its deposit marker into a chunk. */
function drawTile(g: Graphics, map: TileMap, x: number, y: number, px: number, py: number) {
  const i = map.idx(x, y);
  const def = terrainDef(map.terrain[i]!);
  const base = shade(def.color, tileJitter(x, y));
  g.rect(px, py, TILE_PX, TILE_PX).fill(base);

  // Autotile edges: where a neighbour differs, draw a transition strip (shoreline for land next to water).
  const mask = map.autotileMask(x, y);
  const strip = 2;
  const edgeColor = def.water ? shade(def.color, 25) : shade(def.color, -28);
  const shore = 0xcdb98a;
  const sides: [number, number, number, number, number, number][] = [
    [1, px, py, TILE_PX, strip, y - 1],
    [2, px + TILE_PX - strip, py, strip, TILE_PX, x + 1],
    [4, px, py + TILE_PX - strip, TILE_PX, strip, y + 1],
    [8, px, py, strip, TILE_PX, x - 1],
  ];
  for (const [bit, rx, ry, rw, rh] of sides) {
    if (mask & bit) continue;
    const nx = bit === 2 ? x + 1 : bit === 8 ? x - 1 : x;
    const ny = bit === 1 ? y - 1 : bit === 4 ? y + 1 : y;
    const neighbourWater = map.inBounds(nx, ny) && terrainDef(map.terrain[map.idx(nx, ny)]!).water;
    g.rect(rx, ry, rw, rh).fill(!def.water && neighbourWater ? shore : edgeColor);
  }

  // Terrain texture hints (placeholder): mountain ridges and hill contours.
  if (def.key === "mountains") {
    g.poly([px + 3, py + 13, px + 8, py + 3, px + 13, py + 13]).fill(shade(def.color, 30));
  } else if (def.key === "hills") {
    g.moveTo(px + 3, py + 10).quadraticCurveTo(px + 8, py + 4, px + 13, py + 10).stroke({ width: 1, color: shade(def.color, -25) });
  }

  // Deposits.
  const dep = map.deposit[i]!;
  const cx = px + TILE_PX / 2;
  const cy = py + TILE_PX / 2;
  if (dep === DepositId.wood) {
    g.circle(cx - 3, cy - 2, 4).fill(0x1f4a24);
    g.circle(cx + 3, cy + 2, 4.5).fill(0x255a2a);
    g.circle(cx + 1, cy - 4, 3).fill(0x2f6a33);
  } else if (dep === DepositId.stone) {
    g.poly([cx - 5, cy + 3, cx - 2, cy - 4, cx + 4, cy - 3, cx + 5, cy + 4]).fill(0xb8b2a6).stroke({ width: 1, color: 0x6a655e });
  } else if (dep === DepositId.iron) {
    g.poly([cx - 5, cy + 3, cx - 1, cy - 4, cx + 5, cy + 2]).fill(0x7a4a3a).stroke({ width: 1, color: 0x3a2018 });
  } else if (dep === DepositId.gold) {
    g.poly([cx - 4, cy + 3, cx, cy - 4, cx + 4, cy + 3]).fill(0xe2b93b).stroke({ width: 1, color: 0x7a5a10 });
  } else if (dep === DepositId.crystal) {
    g.poly([cx, cy - 6, cx + 3, cy, cx, cy + 5, cx - 3, cy]).fill(0x9b7bd8).stroke({ width: 1, color: 0xe0d0ff });
  } else if (dep === DepositId.herbs) {
    g.circle(cx - 2, cy, 2).fill(0x9ccf5a);
    g.circle(cx + 2, cy + 1, 2).fill(0xb8e07a);
  } else if (dep === DepositId.fish) {
    g.ellipse(cx, cy, 4, 2).fill({ color: 0xcfe6f0, alpha: 0.8 });
  }
}
