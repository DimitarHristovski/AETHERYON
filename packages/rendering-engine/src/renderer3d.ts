/**
 * The ground in 3D in a scene of its own (skirmish, multiplayer, and the campaign when the globe is
 * not in use): sky, sun, soft shadows and fog around a GroundLayer, a GroundCamera rig and
 * GroundInput. It offers the same methods to the game view as the 2D renderer.
 */
import * as THREE from "three";
import { Sky } from "three/examples/jsm/objects/Sky.js";
import type { Entity } from "@aetheryon/game-engine";
import type { GameSession } from "@aetheryon/simulation";
import type { CameraState } from "@aetheryon/camera-engine";
import { GameController } from "./controller";
import { GroundCamera, GroundLayer, MAX_DIST, type Surroundings } from "./ground3d";
import { GroundInput } from "./ground-input";
import { localDriver, type CommandMode, type Formation, type PlacementMode, type RendererCallbacks, type RendererSettings, type SimulationDriver } from "./renderer";

export class GameRenderer3D {
  private renderer: THREE.WebGLRenderer | null = null;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(42, 1, 0.1, 1200);
  private sun = new THREE.DirectionalLight(0xfff1d8, 2.4);
  private controller: GameController;
  private layer: GroundLayer;
  private rig: GroundCamera;
  private input: GroundInput | null = null;
  private host: HTMLElement | null = null;
  private raf = 0;
  private last = 0;
  private frameNo = 0;

  constructor(
    private readonly session: GameSession,
    private settings: RendererSettings,
    private readonly callbacks: RendererCallbacks = {},
    _assets?: unknown,
    private readonly player = 0,
    private readonly driver: SimulationDriver = localDriver(session),
    surroundings?: Surroundings,
  ) {
    this.controller = new GameController(session, driver, player, callbacks, (c) => {
      if (this.renderer) this.renderer.domElement.style.cursor = c;
    });
    this.layer = new GroundLayer(session, player, surroundings);
    const c = session.capitalCentre(player);
    this.rig = new GroundCamera({ x: c.x, y: c.y, dist: 34, yaw: 0.6, pitch: 0.95 });
    // Coming down from the planet: start high above, looking straight down, and swoop in.
    if (settings.arrival === "descend") {
      this.rig.view.dist = MAX_DIST * 1.4;
      this.rig.view.pitch = 0.12;
      this.rig.goal.dist = 42;
    }
  }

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
    this.buildSky();
    this.layer.build();
    this.scene.add(this.layer.group);
    this.input = new GroundInput(r.domElement, this.camera, this.layer, this.controller, this.rig, this.callbacks, () => this.settings);
    this.input.bind(() => this.layer.rebuildGhost(this.controller));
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
    this.input?.unbind();
    this.layer.dispose();
    if (this.renderer) {
      this.renderer.dispose();
      this.renderer.domElement.remove();
    }
  }

  private buildSky() {
    this.scene.background = new THREE.Color(0x9fc4e6);
    this.scene.fog = new THREE.Fog(0xb8d0e6, 60, 260);
    const sky = new Sky();
    sky.scale.setScalar(900);
    const u = sky.material.uniforms;
    u.turbidity!.value = 6;
    u.rayleigh!.value = 1.6;
    u.mieCoefficient!.value = 0.006;
    u.mieDirectionalG!.value = 0.86;
    u.sunPosition!.value.copy(sunDirection());
    this.scene.add(sky);
    this.scene.add(new THREE.HemisphereLight(0xcfe4ff, 0x5a4a32, 0.9));
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.03;
    this.scene.add(this.sun, this.sun.target);
    const ember = new THREE.DirectionalLight(0xff9a6a, 0.35);
    ember.position.set(-40, 30, 60);
    this.scene.add(ember);
  }

  updateSettings(s: Partial<RendererSettings>) {
    this.settings = { ...this.settings, ...s };
  }

  getCamera(): CameraState {
    const viewW = this.host?.clientWidth ?? 1;
    const viewH = this.host?.clientHeight ?? 1;
    const visible = 2 * this.rig.view.dist * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    return { cx: this.rig.view.x, cy: this.rig.view.y, zoom: viewH / visible, viewW, viewH, mapW: this.session.map.width, mapH: this.session.map.height };
  }

  centerOn(x: number, y: number) {
    this.rig.goal.x = x;
    this.rig.goal.y = y;
  }

  focusSelected(): boolean {
    return this.input?.focusSelected() ?? false;
  }

  jumpToCapital() {
    this.input?.jumpToCapital();
  }

  zoomBy(factor: number) {
    if (factor < 1 && this.rig.goal.dist >= MAX_DIST * 0.999 && this.callbacks.onZoomOutLimit) return this.callbacks.onZoomOutLimit();
    this.rig.goal.dist = THREE.MathUtils.clamp(this.rig.goal.dist / factor, 6, MAX_DIST);
  }

  getSelection(): Entity[] {
    return this.controller.getSelection();
  }

  setSelection(entities: Entity[]) {
    this.controller.setSelection(entities);
    this.callbacks.onSelect?.(this.controller.getSelection(), null);
  }

  setPlacement(mode: PlacementMode | null) {
    this.controller.setPlacement(mode);
    this.layer.rebuildGhost(this.controller);
  }

  rotatePlacement() {
    this.controller.rotatePlacement();
    this.layer.rebuildGhost(this.controller);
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

  private frame(dt: number) {
    const r = this.renderer;
    const host = this.host;
    if (!r || !host) return;
    if (r.domElement.width !== Math.floor(host.clientWidth * r.getPixelRatio()) || r.domElement.height !== Math.floor(host.clientHeight * r.getPixelRatio())) {
      r.setSize(host.clientWidth, host.clientHeight);
    }
    this.camera.aspect = host.clientWidth / Math.max(1, host.clientHeight);
    this.camera.updateProjectionMatrix();
    this.input?.pan(dt);
    const { eye, target } = this.rig.step(dt, this.layer);
    this.camera.position.copy(eye);
    this.camera.lookAt(target);
    this.camera.updateMatrixWorld();
    this.layer.alpha = this.driver.advance(dt, () => this.layer.snapshotPositions());
    if (this.frameNo++ % 6 === 0) this.controller.refreshPlacement(false);
    this.layer.update(dt, this.camera, new Set(this.controller.getSelection()));
    this.layer.updateGhost(this.controller);
    // Shadows follow the view.
    const span = THREE.MathUtils.clamp(this.rig.view.dist * 1.1, 20, 120);
    const sc = this.sun.shadow.camera;
    Object.assign(sc, { left: -span, right: span, top: span, bottom: -span, near: 1, far: 400 });
    sc.updateProjectionMatrix();
    this.sun.target.position.copy(target);
    this.sun.position.copy(target).add(sunDirection().multiplyScalar(160));
    if (this.scene.fog instanceof THREE.Fog) {
      this.scene.fog.near = this.rig.view.dist * 1.8;
      this.scene.fog.far = this.rig.view.dist * 7 + 160;
    }
    this.callbacks.onCamera?.(this.getCamera());
    r.render(this.scene, this.camera);
  }
}

/** Where the sun stands over the ground (a late-morning sun in the south-east). */
export function sunDirection() {
  return new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(52), THREE.MathUtils.degToRad(140));
}
