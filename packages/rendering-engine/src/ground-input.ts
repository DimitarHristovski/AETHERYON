/**
 * Input on the 3D ground, wherever it is drawn: clicks and boxes select, right-clicks give orders,
 * keys and the screen edge pan, the wheel zooms, middle- or Alt-drag turns and tilts. Everything
 * goes through the shared controller rules and the ground camera rig.
 */
import * as THREE from "three";
import type { Entity } from "@aetheryon/game-engine";
import type { GameController } from "./controller";
import { MAX_DIST, type GroundCamera, type GroundLayer } from "./ground3d";
import type { RendererCallbacks, RendererSettings } from "./renderer";

export class GroundInput {
  readonly keys = new Set<string>();
  pointer: { x: number; y: number } | null = null;
  private drag: { x: number; y: number; button: number; moved: boolean; yaw: number; pitch: number } | null = null;
  private boxEl: HTMLDivElement | null = null;
  private lastClick = 0;
  private outPull = 0;
  private cleanup: (() => void)[] = [];
  private raycaster = new THREE.Raycaster();

  constructor(
    private readonly el: HTMLElement,
    private readonly camera: THREE.Camera,
    private readonly layer: GroundLayer,
    private readonly controller: GameController,
    private readonly rig: GroundCamera,
    private readonly callbacks: RendererCallbacks,
    private settings: () => RendererSettings,
    /** Farthest the rig may go; beyond it the wheel calls onZoomOutLimit. */
    private readonly maxDist = MAX_DIST,
  ) {}

  private local(e: { clientX: number; clientY: number }) {
    const r = this.el.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  /** The tile (and entity) under a screen point. */
  pickAt(p: { x: number; y: number }) {
    this.raycaster.setFromCamera(new THREE.Vector2((p.x / this.el.clientWidth) * 2 - 1, -(p.y / this.el.clientHeight) * 2 + 1), this.camera);
    return this.layer.pick(this.raycaster);
  }

  private emitSelection(tile: { x: number; y: number } | null) {
    this.callbacks.onSelect?.(this.controller.getSelection(), tile);
  }

  /** Keys and the screen edge pan the camera (call once a frame). */
  pan(dt: number) {
    let dx = 0;
    let dz = 0;
    const k = this.keys;
    if (k.has("KeyA") || k.has("ArrowLeft")) dx -= 1;
    if (k.has("KeyD") || k.has("ArrowRight")) dx += 1;
    if (k.has("KeyW") || k.has("ArrowUp")) dz -= 1;
    if (k.has("KeyS") || k.has("ArrowDown")) dz += 1;
    const s = this.settings();
    if (s.edgeScroll && this.pointer && !this.drag && document.hasFocus()) {
      const m = 14;
      if (this.pointer.x < m) dx -= 1;
      if (this.pointer.x > this.el.clientWidth - m) dx += 1;
      if (this.pointer.y < m) dz -= 1;
      if (this.pointer.y > this.el.clientHeight - m) dz += 1;
    }
    if (dx || dz) this.rig.pan(dx, dz, (s.cameraSpeed / 900) * (this.rig.goal.dist / 30) * 22 * (dt / 1000));
    if (k.has("BracketLeft")) this.rig.goal.yaw -= (dt / 1000) * 1.4;
    if (k.has("BracketRight")) this.rig.goal.yaw += (dt / 1000) * 1.4;
  }

  bind(onPlacementChange: () => void) {
    const el = this.el;
    const on = (t: EventTarget, type: string, fn: (e: never) => void, opts?: AddEventListenerOptions) => {
      t.addEventListener(type, fn as EventListener, opts);
      this.cleanup.push(() => t.removeEventListener(type, fn as EventListener, opts));
    };
    const box = document.createElement("div");
    box.style.cssText = "position:absolute;border:1px solid #9fe07a;background:rgba(159,224,122,0.12);pointer-events:none;display:none;z-index:5";
    (el.parentElement ?? el).appendChild(box);
    this.boxEl = box;
    on(el, "contextmenu", (e: Event) => e.preventDefault());
    on(el, "wheel", (e: WheelEvent) => {
      e.preventDefault();
      if (e.deltaY > 0 && this.rig.goal.dist >= this.maxDist * 0.999 && this.callbacks.onZoomOutLimit) {
        this.outPull += e.deltaY;
        if (this.outPull > 200) {
          this.outPull = 0;
          this.callbacks.onZoomOutLimit();
        }
        return;
      }
      if (e.deltaY < 0) this.outPull = 0;
      this.rig.goal.dist = THREE.MathUtils.clamp(this.rig.goal.dist * Math.exp(e.deltaY * 0.0012), 6, this.maxDist);
    }, { passive: false });
    on(el, "pointerdown", (e: PointerEvent) => {
      el.focus();
      el.setPointerCapture?.(e.pointerId);
      const p = this.local(e);
      this.controller.shiftHeld = e.shiftKey;
      this.drag = { x: p.x, y: p.y, button: e.altKey && e.button === 0 ? 1 : e.button, moved: false, yaw: this.rig.goal.yaw, pitch: this.rig.goal.pitch };
    });
    on(el, "pointermove", (e: PointerEvent) => {
      const p = this.local(e);
      this.pointer = p;
      const d = this.drag;
      if (d) {
        if (Math.hypot(p.x - d.x, p.y - d.y) > 5) d.moved = true;
        if (d.button === 1) {
          this.rig.goal.yaw = d.yaw - (p.x - d.x) * 0.006;
          this.rig.goal.pitch = THREE.MathUtils.clamp(d.pitch - (p.y - d.y) * 0.004, 0.12, 1.35);
        } else if (d.button === 0 && d.moved && !this.controller.placement && this.boxEl) {
          Object.assign(this.boxEl.style, { display: "block", left: `${Math.min(d.x, p.x)}px`, top: `${Math.min(d.y, p.y)}px`, width: `${Math.abs(p.x - d.x)}px`, height: `${Math.abs(p.y - d.y)}px` });
        }
      }
      const hit = this.pickAt(p);
      const tile = hit ? { x: Math.floor(hit.wx), y: Math.floor(hit.wy) } : null;
      if (tile?.x !== this.controller.hoverTile?.x || tile?.y !== this.controller.hoverTile?.y) {
        this.controller.hoverTile = tile;
        const inMap = tile && this.layer.session.map.inBounds(tile.x, tile.y) ? tile : null;
        this.callbacks.onHover?.(inMap);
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
        if (this.controller.placement) {
          this.controller.setPlacement(null);
          return onPlacementChange();
        }
        if (this.controller.commandMode) return this.controller.setCommandMode(null);
        const hit = this.pickAt(p);
        if (hit) this.controller.contextOrder(hit.wx, hit.wy);
        return;
      }
      if (d.moved && !this.controller.placement) {
        const x0 = Math.min(d.x, p.x);
        const x1 = Math.max(d.x, p.x);
        const y0 = Math.min(d.y, p.y);
        const y1 = Math.max(d.y, p.y);
        this.controller.selectBox((ent: Entity) => {
          const s = this.layer.screenOf(ent, this.camera, el.clientWidth, el.clientHeight);
          return !!s && s.x >= x0 && s.x <= x1 && s.y >= y0 && s.y <= y1;
        }, e.shiftKey);
        return this.emitSelection(null);
      }
      const hit = this.pickAt(p);
      if (!hit) return;
      const now = performance.now();
      const double = now - this.lastClick < 300;
      this.lastClick = now;
      this.controller.leftClick(hit.wx, hit.wy, e.shiftKey, double, (ent: Entity) => {
        const s = this.layer.screenOf(ent, this.camera, el.clientWidth, el.clientHeight);
        return !!s && s.x >= 0 && s.y >= 0 && s.x <= el.clientWidth && s.y <= el.clientHeight;
      });
      if (this.controller.placement) onPlacementChange();
      this.emitSelection(this.controller.getSelection().length ? null : { x: Math.floor(hit.wx), y: Math.floor(hit.wy) });
    });
    on(el, "keydown", (e: KeyboardEvent) => {
      this.keys.add(e.code);
      this.controller.shiftHeld = e.shiftKey;
      const sel = this.controller.getSelection().length > 0;
      if (e.code === "Escape") {
        if (this.controller.placement) (this.controller.setPlacement(null), onPlacementChange());
        else if (this.controller.commandMode) this.controller.setCommandMode(null);
        else (this.controller.setSelection([]), this.emitSelection(null));
      }
      if (e.code === "KeyR") (this.controller.rotatePlacement(), onPlacementChange());
      if (e.code === "KeyF") this.focusSelected();
      if (e.code === "KeyC" || e.code === "Home") this.jumpToCapital();
      if (sel) {
        if (e.code === "KeyQ") this.controller.setCommandMode("attack-move");
        if (e.code === "KeyE") this.controller.setCommandMode("patrol");
        if (e.code === "KeyG") this.controller.setCommandMode("guard");
        if (e.code === "KeyH") this.controller.orderSelected("hold");
        if (e.code === "KeyX") this.controller.orderSelected("stop");
        if (e.code === "KeyZ") this.controller.orderSelected("retreat");
      }
      if (/^Digit[1-9]$/.test(e.code)) {
        const focus = this.controller.controlGroup(e.code.slice(5), e.ctrlKey || e.metaKey);
        this.emitSelection(null);
        if (focus) this.focusSelected();
      }
      if (e.code === "Equal" || e.code === "NumpadAdd") this.rig.goal.dist = Math.max(6, this.rig.goal.dist / 1.25);
      if (e.code === "Minus" || e.code === "NumpadSubtract") {
        if (this.rig.goal.dist >= this.maxDist * 0.999) this.callbacks.onZoomOutLimit?.();
        else this.rig.goal.dist = Math.min(this.maxDist, this.rig.goal.dist * 1.25);
      }
    });
    on(el, "keyup", (e: KeyboardEvent) => {
      this.keys.delete(e.code);
      this.controller.shiftHeld = e.shiftKey;
    });
    on(window, "blur", () => this.keys.clear());
  }

  focusSelected(): boolean {
    const sel = this.controller.getSelection();
    if (sel.length === 0) return false;
    let x = 0;
    let y = 0;
    for (const e of sel) {
      const p = this.layer.renderPos(e);
      x += p.x;
      y += p.y;
    }
    this.rig.goal.x = x / sel.length;
    this.rig.goal.y = y / sel.length;
    return true;
  }

  jumpToCapital() {
    const c = this.layer.session.capitalCentre(this.layer.player);
    this.rig.goal.x = c.x;
    this.rig.goal.y = c.y;
  }

  unbind() {
    for (const c of this.cleanup) c();
    this.cleanup = [];
    this.boxEl?.remove();
    this.keys.clear();
  }
}
