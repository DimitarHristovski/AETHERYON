/**
 * The planet in 3D, one continuous world from orbit to the ground, like a digital globe.
 *
 * - The land is drawn in tiles (globe-terrain.ts): a cube-sphere quadtree that splits as the camera
 *   comes near, every tile raised by the same terrain model (the world's elevation, ridged ranges,
 *   hills, river valleys), relief exaggerated from orbit and nearly true near the ground.
 * - Borders, kingdom colours, ownership states, overlays, selection and hover come per pixel from
 *   the region-id textures, crisp at every height. Sea, shallows, surf, snow, rock and beaches
 *   follow the land; clouds, the atmosphere, the stars, the twin suns and the moons fill the sky
 *   from orbit, and the sky turns blue as you come down.
 * - A territory's living ground (its town, people and animals: a GroundLayer) is set into the
 *   surface at true scale, the globe's tiles cut away beneath it and a ring of land blending the two.
 *   Coming down close over it, the same camera becomes the RTS camera and the game is played right
 *   there (`groundControls`); zooming out lifts the camera back into the map view.
 *
 * It offers the same methods as the 2D PlanetRenderer, so the campaign uses either.
 */
import * as THREE from "three";
import type { GameSession } from "@aetheryon/simulation";
import { GameController } from "./controller";
import { buildTile, exaggeration, MAX_LEVEL, rootTiles, selectTiles, TerrainModel, type TileNode } from "./globe-terrain";
import { GroundCamera, GroundLayer, MAX_DIST, type LandSample } from "./ground3d";
import { GroundInput } from "./ground-input";
import { cloudNoise, GLOBE_ZOOM, MIN_ZOOM, type PlanetCallbacks, type PlanetData, type PlanetLabel, type PlanetLink, type PlanetSelection, type PlanetView } from "./planet";
import type { CommandMode, Formation, PlacementMode, RendererCallbacks, RendererSettings, SimulationDriver } from "./renderer";

const FOV = 40;
/** Closest map zoom (pixels per cell): a couple of kilometres above the land. */
export const MAX_ZOOM_3D = 40_000;
/** Metres per ground tile when a territory's ground is set into the globe. */
export const TILE_M = 12;

/**
 * Depth near the ground. The globe's units are its radius, so near the ground everything is tiny (a
 * tile is about 4×10⁻⁷), and three's logarithmic depth works out `1.0 + depth` in 32-bit floats,
 * which rounds depth there to about a third of a tile: things a metre apart fight for the pixel.
 * Depth is scaled up first (the same 0–1 range out to the far plane), so it is exact down to the
 * ground and unchanged in effect from orbit. Only this renderer uses logarithmic depth.
 */
const LOG_DEPTH_SCALE = "1.0e6";
THREE.ShaderChunk.logdepthbuf_vertex = THREE.ShaderChunk.logdepthbuf_vertex.replace("vFragDepth = 1.0 + gl_Position.w;", `vFragDepth = 1.0 + gl_Position.w * ${LOG_DEPTH_SCALE};`);
THREE.ShaderChunk.logdepthbuf_fragment = THREE.ShaderChunk.logdepthbuf_fragment.replace(
  "log2( vFragDepth ) * logDepthBufFC * 0.5",
  // logDepthBufFC is 2 / log2(far + 1): the far plane, scaled as the depth is.
  `log2( vFragDepth ) / log2( ( exp2( 2.0 / logDepthBufFC ) - 1.0 ) * ${LOG_DEPTH_SCALE} + 1.0 )`,
);
/**
 * How far (in tiles) the camera may travel past a town's map while down on the ground: the globe's
 * land goes on there, and crossing into another territory opens that land in turn.
 */
export const ROAM_TILES = 40_000;
/** Tile builds per frame are kept within this many milliseconds. */
const BUILD_BUDGET_MS = 9;

const VERTEX = /* glsl */ `
attribute vec3 dir;
attribute float elev;
varying vec3 vDir;
varying vec3 vWorldPos;
varying vec3 vNormalW;
varying float vElev;
#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
  vDir = dir;
  vElev = elev;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
  #include <logdepthbuf_vertex>
}`;

const FRAGMENT = /* glsl */ `
uniform sampler2D uColor;
uniform sampler2D uIds;
uniform sampler2D uRealm;
uniform sampler2D uPalette;
uniform sampler2D uClouds;
uniform vec2 uWorld;
uniform float uZoom;
uniform float uTime;
uniform float uSelTerritory;
uniform float uSelProvince;
uniform float uSelKingdom;
uniform float uHover;
uniform float uPolitical;
uniform float uOwnSlot;
uniform vec3 uSunDir;
uniform vec3 uCamPos;
uniform vec3 uHaze;
uniform float uHazeDist;
uniform float uDeep;
// The ground set into the surface: its origin, axes (world units per tile) and extent in tiles.
uniform vec3 uPatchOrigin;
uniform vec3 uPatchEast;
uniform vec3 uPatchSouth;
uniform vec4 uPatchBox;
uniform vec4 uLandBox;
varying vec3 vDir;
varying vec3 vWorldPos;
varying vec3 vNormalW;
varying float vElev;
#include <common>
#include <logdepthbuf_pars_fragment>

float id16(vec4 t, int part) {
  return part == 0 ? floor(t.r * 255.0 + 0.5) + 256.0 * floor(t.g * 255.0 + 0.5)
                   : floor(t.b * 255.0 + 0.5) + 256.0 * floor(t.a * 255.0 + 0.5);
}
float byte(float v) { return floor(v * 255.0 + 0.5); }
vec2 wrapUV(vec2 uv) { return vec2(fract(uv.x), clamp(uv.y, 0.0005, 0.9995)); }

void main() {
  #include <logdepthbuf_fragment>
  // Under the ground set into the globe, the ground itself is drawn.
  if (uPatchBox.z > uPatchBox.x) {
    vec3 rel = vWorldPos - uPatchOrigin;
    float tx = dot(rel, uPatchEast) / dot(uPatchEast, uPatchEast);
    float ty = dot(rel, uPatchSouth) / dot(uPatchSouth, uPatchSouth);
    if (tx > uPatchBox.x && ty > uPatchBox.y && tx < uPatchBox.z && ty < uPatchBox.w) discard;
    if (tx > uLandBox.x && ty > uLandBox.y && tx < uLandBox.z && ty < uLandBox.w) discard;
  }
  vec3 dir = normalize(vDir);
  float lat = asin(clamp(dir.y, -1.0, 1.0));
  float lon = atan(dir.x, dir.z);
  vec2 uv = wrapUV(vec2(lon / (2.0 * PI) + 0.5, 0.5 - lat / PI));
  vec2 duv = fwidth(uv);
  float pxUV = max(min(duv.x, 0.25), duv.y) * 0.9;
  float cellsPerPx = pxUV * uWorld.x;

  vec4 base = texture2D(uColor, uv);
  vec4 ids = texture2D(uIds, uv);
  vec4 realm = texture2D(uRealm, uv);
  float terr = id16(ids, 0);
  float prov = id16(ids, 1);
  float king = byte(realm.r);
  float steep = 1.0 - clamp(dot(normalize(vNormalW), dir), 0.0, 1.0);

  // ── Land: biome colour; rock on steep slopes, snow high up and at the poles, beaches at the shore.
  vec3 land = base.rgb / max(base.a, 0.002);
  float detail = clamp((uZoom - 2.0) / 6.0, 0.0, 1.0);
  vec2 wuv = uv * uWorld;
  float d1 = texture2D(uClouds, wuv / 7.0).r;
  float d2 = texture2D(uClouds, wuv / 1.7 + 0.37).r;
  float d3 = texture2D(uClouds, wuv * 1.3 + 0.11).r;
  float d4 = texture2D(uClouds, wuv * 23.0 + 0.71).r;
  float d5 = texture2D(uClouds, wuv * 190.0 + 0.29).r;
  land *= 1.0 + detail * ((d1 - 0.5) * 0.3 + (d2 - 0.5) * 0.24 + (d3 - 0.5) * 0.16) + uDeep * ((d4 - 0.5) * 0.25 + (d5 - 0.5) * 0.2);
  land = mix(land, vec3(0.42, 0.40, 0.37), smoothstep(0.18, 0.45, steep) * 0.8);
  float snow = smoothstep(2600.0, 3400.0, vElev + (d2 - 0.5) * 500.0) + smoothstep(0.86, 0.95, abs(dir.y));
  land = mix(land, vec3(0.93, 0.95, 0.97), clamp(snow, 0.0, 1.0));
  land = mix(land, vec3(0.84, 0.78, 0.58), (1.0 - smoothstep(4.0, 30.0, vElev)) * uDeep * 0.8);

  // ── Sea: deep blue, turquoise over shallows; far away the map's coast, near the land's own.
  float depth = byte(realm.g) / 254.0;
  vec3 water = mix(vec3(0.03, 0.10, 0.22), vec3(0.08, 0.24, 0.40), clamp(depth * 1.4, 0.0, 1.0));
  water = mix(water, vec3(0.12, 0.50, 0.55), smoothstep(0.0, 0.5, base.a) * 0.75);
  float aa = clamp(cellsPerPx * 0.6, 0.02, 0.45);
  float shoreMap = smoothstep(0.5 - aa, 0.5 + aa, base.a);
  float shoreLand = smoothstep(-2.0, 2.0, vElev);
  float shore = mix(shoreMap, shoreLand, uDeep);
  bool sea = shore < 0.5;
  vec3 col = mix(water, land, shore);
  col = mix(col, vec3(0.86, 0.88, 0.80), (1.0 - abs(shore * 2.0 - 1.0)) * 0.3 * clamp(uZoom / 3.0, 0.0, 1.0));
  if (!sea && byte(realm.a) > 0.5) col = mix(col, vec3(0.20, 0.42, 0.62), 0.6 * (1.0 - uDeep));

  // ── Political colours and ownership states (fading as you come down to the land).
  float political = uPolitical * (1.0 - uDeep * 0.85);
  if (!sea && political > 0.0) {
    vec3 kc = texture2D(uPalette, vec2((king + 0.5) / 256.0, 0.25)).rgb;
    float a = political * clamp(0.38 - uZoom * 0.03, 0.08, 0.38);
    if (king == uOwnSlot) a = (0.42 + 0.06 * sin(uTime * 1.5)) * (1.0 - uDeep * 0.7);
    col = mix(col, kc, a);
    float state = byte(realm.b);
    if (state > 0.5) {
      vec3 sc = texture2D(uPalette, vec2((state + 0.5) / 256.0, 0.75)).rgb;
      float stripes = step(0.5, fract((uv.x * uWorld.x + uv.y * uWorld.y) * 0.5 * min(max(uZoom, 1.0), 40.0) / 4.0));
      float strength = state > 7.5 ? 0.7 : 0.35;
      col = mix(col, sc, strength * (state > 7.5 ? 0.45 + 0.55 * stripes : stripes) * political);
    }
  }
  if (!sea) {
    float pulse = 0.5 + 0.5 * sin(uTime * 3.0);
    if (terr == uSelTerritory) col = mix(col, vec3(1.0, 0.86, 0.45), (0.25 + 0.15 * pulse) * (1.0 - uDeep));
    else if (prov == uSelProvince) col = mix(col, vec3(1.0, 0.9, 0.6), 0.12 * (1.0 - uDeep));
    else if (king == uSelKingdom) col = mix(col, vec3(1.0, 0.95, 0.75), 0.07 * (1.0 - uDeep));
    if (terr == uHover) col += 0.07 * (1.0 - uDeep);
  }

  // ── Borders, a fraction of a pixel wide at any height.
  if (!sea && political > 0.0) {
    float k = 0.0, p = 0.0, t = 0.0;
    for (int i = 0; i < 4; i++) {
      vec2 o = i == 0 ? vec2(pxUV, 0.0) : i == 1 ? vec2(-pxUV, 0.0) : i == 2 ? vec2(0.0, pxUV) : vec2(0.0, -pxUV);
      vec2 nuv = wrapUV(uv + o);
      vec4 nid = texture2D(uIds, nuv);
      vec4 nre = texture2D(uRealm, nuv);
      if (byte(nre.r) != king) k = 1.0;
      if (id16(nid, 1) != prov) p = 1.0;
      if (id16(nid, 0) != terr) t = 1.0;
    }
    float tAlpha = clamp((uZoom - 4.0) / 6.0, 0.0, 0.55);
    float pAlpha = clamp((uZoom - 1.4) / 2.5, 0.0, 0.75);
    if (k > 0.0) col = mix(col, vec3(0.16, 0.10, 0.05), 0.8 * political + 0.1);
    else if (p > 0.0) col = mix(col, vec3(0.22, 0.17, 0.10), pAlpha * political);
    else if (t > 0.0) col = mix(col, vec3(0.25, 0.22, 0.16), tAlpha * political);
    if (terr == uSelTerritory && t > 0.0) col = mix(col, vec3(1.0, 0.82, 0.3), 0.9 * (1.0 - uDeep));
  }

  // ── Light: the land's own slopes, the sun, the sea's glint, then haze with distance.
  vec3 n = normalize(vNormalW);
  if (sea) n = dir;
  float diff = max(dot(n, uSunDir), 0.0);
  vec3 lit = col * (0.3 + 0.9 * diff);
  vec3 toCam = uCamPos - vWorldPos;
  vec3 viewDir = normalize(toCam);
  if (sea) {
    vec3 r = reflect(-uSunDir, dir);
    float spec = pow(max(dot(r, viewDir), 0.0), 60.0) * 0.6;
    float w = sin(uv.x * uWorld.x * 0.4 + uTime * 0.8) * sin(uv.y * uWorld.y * 0.5 - uTime * 0.6);
    lit += vec3(1.0, 0.95, 0.85) * spec + vec3(0.01, 0.02, 0.03) * w;
  }
  float fres = pow(1.0 - max(dot(dir, viewDir), 0.0), 3.0);
  lit = mix(lit, vec3(0.45, 0.65, 1.0), fres * 0.5 * (1.0 - uDeep));
  float haze = 1.0 - exp(-length(toCam) / uHazeDist);
  lit = mix(lit, uHaze, clamp(haze, 0.0, 0.85) * uDeep);
  gl_FragColor = vec4(lit, 1.0);
  #include <colorspace_fragment>
}`;

type Label = { el: HTMLDivElement; label: PlanetLabel };

/** A territory's ground set into the globe. */
export type GroundAttachment = {
  session: GameSession;
  driver: SimulationDriver;
  player: number;
  territory: number;
  /** Cell coordinates on the planet where the ground lies. */
  x: number;
  y: number;
};

type Ground = GroundAttachment & {
  layer: GroundLayer;
  controller: GameController;
  rig: GroundCamera;
  input: GroundInput | null;
  /** Callbacks of the game view that controls it (set while landed). */
  callbacks: RendererCallbacks;
  settings: RendererSettings;
  up: THREE.Vector3;
  east: THREE.Vector3;
  south: THREE.Vector3;
  scale: number;
  /** The land around at a point in the ground's tiles (`finestKm`: the smallest relief worth computing). */
  sample: (tx: number, ty: number, finestKm?: number) => LandSample;
  /** The last minimap of the land around, kept while the view stays near its middle. */
  landMap?: LandMap;
};

/** The land around the ground as the minimap draws it: `size`² pixels covering `span` tiles from (x0, y0). */
export type LandMap = { pixels: Uint8ClampedArray; size: number; x0: number; y0: number; span: number };

export type PlanetCallbacks3D = PlanetCallbacks & {
  /** The camera came down onto (true) or rose from (false) the ground set into the globe. */
  onLanded?: (landed: boolean) => void;
};

export class PlanetRenderer3D {
  private renderer: THREE.WebGLRenderer | null = null;
  private scene = new THREE.Scene();
  /**
   * Everything of the planet, shifted by the focus: near a town set into the globe the focus is the
   * town, so the coordinates the GPU sees there are small and exact (single precision is exact to
   * a few millimetres near zero, but only to about 2 m near the planet's radius of 1).
   */
  private root = new THREE.Group();
  private focus = new THREE.Vector3();
  /** The camera's position in planet coordinates (the camera itself is placed relative to the focus). */
  private eye = new THREE.Vector3(0, 0, 3);
  private camera = new THREE.PerspectiveCamera(FOV, 1, 1e-6, 400);
  private material: THREE.ShaderMaterial | null = null;
  private model: TerrainModel | null = null;
  private roots: TileNode[] = [];
  private shownTiles = new Set<TileNode>();
  private allTiles = new Set<TileNode>();
  private frameNo = 0;
  private clouds: THREE.Mesh | null = null;
  private atmosphere: THREE.Mesh | null = null;
  private space = new THREE.Group();
  private moons: { mesh: THREE.Mesh; orbit: number; period: number; inc: number; phase: number }[] = [];
  private sunLight = new THREE.DirectionalLight(0xfff1d8, 2.4);
  private hemi = new THREE.HemisphereLight(0xcfe4ff, 0x5a4a32, 0);
  private linkGroup = new THREE.Group();
  private overlay: HTMLDivElement | null = null;
  private labelEls = new Map<PlanetLabel, Label>();
  private markerEls: HTMLDivElement[] = [];
  private host: HTMLElement | null = null;
  private raf = 0;
  private last = 0;
  private time = 0;
  private cleanup: (() => void)[] = [];
  private textures: { color: THREE.DataTexture; ids: THREE.DataTexture; realm: THREE.DataTexture; palette: THREE.DataTexture } | null = null;
  private view: PlanetView;
  private goal: PlanetView;
  private selection: PlanetSelection = { territory: -1, province: -1, kingdom: -1 };
  private hover = -1;
  private political = 1;
  private politicalNow = 1;
  private ownSlot = -1;
  private drag: { x: number; y: number; cx: number; cy: number; moved: boolean } | null = null;
  private overlayDirty = true;
  private lastEmit = 0;
  private cellTerritory: Uint16Array | null = null;
  private baseStates: Uint8Array | null = null;
  private originalKingdom: Uint8Array | null = null;
  private originalStates: Uint8Array | null = null;
  private destroyed = false;
  private ground: Ground | null = null;
  private landed = false;
  private active = true;
  /** Flying down to a chosen place: land as soon as its ground is set into the globe. */
  private autoLand = false;

  constructor(
    private readonly data: PlanetData,
    private readonly callbacks: PlanetCallbacks3D = {},
    initial?: Partial<PlanetView>,
  ) {
    this.view = { cx: data.width / 2, cy: data.height / 2, zoom: 0.5, ...initial };
    this.view.zoom = THREE.MathUtils.clamp(this.view.zoom, MIN_ZOOM, MAX_ZOOM_3D);
    this.goal = { ...this.view };
  }

  get mode(): "globe" | "map" {
    return this.view.zoom < GLOBE_ZOOM ? "globe" : "map";
  }

  // ───────────── Lifecycle ─────────────

  async mount(host: HTMLElement) {
    if (this.destroyed) return;
    this.host = host;
    const r = new THREE.WebGLRenderer({ antialias: true, logarithmicDepthBuffer: true });
    r.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    r.setSize(host.clientWidth, host.clientHeight);
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    // Filmic light for the ground's models (the globe's own shader is not tone-mapped).
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.05;
    r.domElement.tabIndex = 0;
    r.domElement.style.outline = "none";
    host.appendChild(r.domElement);
    this.renderer = r;
    const overlay = document.createElement("div");
    overlay.style.cssText = "position:absolute;inset:0;pointer-events:none;overflow:hidden";
    host.appendChild(overlay);
    this.overlay = overlay;
    this.build();
    this.bindInput(r.domElement);
    this.last = performance.now();
    const loop = (now: number) => {
      this.raf = requestAnimationFrame(loop);
      if (this.active) this.frame(Math.min(100, now - this.last));
      this.last = now;
    };
    this.raf = requestAnimationFrame(loop);
  }

  destroy() {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    this.setGround(null);
    for (const c of this.cleanup) c();
    this.overlay?.remove();
    for (const t of this.allTiles) t.mesh?.geometry.dispose();
    if (this.renderer) {
      this.renderer.dispose();
      this.renderer.domElement.remove();
    }
    for (const t of Object.values(this.textures ?? {})) t.dispose();
  }

  /** Pause or resume drawing (while another view covers the planet). */
  setActive(on: boolean) {
    this.active = on;
  }

  private dataTexture(data: Uint8Array, w: number, h: number, format: THREE.PixelFormat, linear: boolean) {
    const t = new THREE.DataTexture(data, w, h, format, THREE.UnsignedByteType);
    t.magFilter = linear ? THREE.LinearFilter : THREE.NearestFilter;
    t.minFilter = linear ? THREE.LinearFilter : THREE.NearestFilter;
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.ClampToEdgeWrapping;
    t.flipY = false;
    t.generateMipmaps = false;
    t.needsUpdate = true;
    return t;
  }

  private build() {
    const { width: W, height: H } = this.data;
    const relief = this.data.relief ?? new Uint8Array(W * H);
    this.model = new TerrainModel({ width: W, height: H, relief, realm: this.data.realm, radiusKm: this.data.radiusKm ?? 28_990 });
    this.textures = {
      color: this.dataTexture(this.data.color, W, H, THREE.RGBAFormat, true),
      ids: this.dataTexture(this.data.ids, W, H, THREE.RGBAFormat, false),
      realm: this.dataTexture(this.data.realm, W, H, THREE.RGBAFormat, false),
      palette: this.dataTexture(this.data.palette, 256, 2, THREE.RGBAFormat, false),
    };
    const clouds = this.dataTexture(cloudNoise(256, 256), 256, 256, THREE.RGBAFormat, true);
    clouds.wrapT = THREE.RepeatWrapping;
    clouds.magFilter = THREE.LinearFilter;
    this.material = new THREE.ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: {
        uColor: { value: this.textures.color },
        uIds: { value: this.textures.ids },
        uRealm: { value: this.textures.realm },
        uPalette: { value: this.textures.palette },
        uClouds: { value: clouds },
        uWorld: { value: new THREE.Vector2(W, H) },
        uZoom: { value: this.view.zoom },
        uTime: { value: 0 },
        uSelTerritory: { value: -1 },
        uSelProvince: { value: -1 },
        uSelKingdom: { value: -1 },
        uHover: { value: -1 },
        uPolitical: { value: 1 },
        uOwnSlot: { value: -1 },
        uSunDir: { value: new THREE.Vector3(0.4, 0.5, 0.75).normalize() },
        uCamPos: { value: new THREE.Vector3() },
        uHaze: { value: new THREE.Color(0xb8d0e6) },
        uHazeDist: { value: 1 },
        uDeep: { value: 0 },
        uPatchOrigin: { value: new THREE.Vector3() },
        uPatchEast: { value: new THREE.Vector3(1, 0, 0) },
        uPatchSouth: { value: new THREE.Vector3(0, 0, 1) },
        uPatchBox: { value: new THREE.Vector4(0, 0, 0, 0) },
        uLandBox: { value: new THREE.Vector4(0, 0, 0, 0) },
      },
    });
    // The six faces' first tiles are ready at once; finer ones come as the camera nears.
    this.roots = rootTiles();
    for (const r of this.roots) this.buildNode(r);

    const cloudMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { uClouds: { value: clouds }, uTime: { value: 0 }, uFade: { value: 1 }, uSunDir: this.material.uniforms.uSunDir! },
      vertexShader: `varying vec3 vDir;
        #include <common>
        #include <logdepthbuf_pars_vertex>
        void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        #include <logdepthbuf_vertex>
        }`,
      fragmentShader: `uniform sampler2D uClouds; uniform float uTime; uniform float uFade; uniform vec3 uSunDir; varying vec3 vDir;
        #include <common>
        #include <logdepthbuf_pars_fragment>
        void main(){
          #include <logdepthbuf_fragment>
          vec3 d = normalize(vDir); float lat = asin(d.y); float lon = atan(d.x, d.z);
          vec2 uv = vec2(lon / 6.2831853 + 0.5 + uTime * 0.0006, 0.5 - lat / 3.14159265) * vec2(2.0, 2.0);
          float c = texture2D(uClouds, uv).r * 0.6 + texture2D(uClouds, uv * 1.7 + 0.3).r * 0.4;
          float a = smoothstep(0.56, 0.84, c) * 0.85 * uFade;
          float l = 0.45 + 0.6 * max(dot(d, uSunDir), 0.0);
          gl_FragColor = vec4(vec3(l), a); }`,
    });
    this.clouds = new THREE.Mesh(new THREE.SphereGeometry(1.03, 192, 96), cloudMat);
    this.root.add(this.clouds);

    const atmo = new THREE.ShaderMaterial({
      transparent: true,
      side: THREE.BackSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: `varying vec3 vN; varying vec3 vView;
        #include <common>
        #include <logdepthbuf_pars_vertex>
        void main(){ vN = normalize(normalMatrix * normal); vec4 mv = modelViewMatrix * vec4(position,1.0); vView = normalize(-mv.xyz); gl_Position = projectionMatrix * mv;
        #include <logdepthbuf_vertex>
        }`,
      fragmentShader: `varying vec3 vN; varying vec3 vView;
        #include <common>
        #include <logdepthbuf_pars_fragment>
        void main(){
          #include <logdepthbuf_fragment>
          float d = dot(vN, vView); float i = pow(clamp(0.55 + d, 0.0, 1.0), 3.0) * smoothstep(-0.05, 0.25, -d + 0.35); gl_FragColor = vec4(vec3(0.38, 0.62, 1.0) * i * 0.9, i * 0.8); }`,
    });
    this.atmosphere = new THREE.Mesh(new THREE.SphereGeometry(1.045, 96, 48), atmo);
    this.root.add(this.atmosphere);

    // Space: stars, the twin suns, the sister worlds and the moons.
    const stars = new Float32Array(6000 * 3);
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647), seed / 2147483647);
    for (let i = 0; i < 6000; i++) {
      const v = new THREE.Vector3(rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1).normalize().multiplyScalar(80 + rnd() * 40);
      stars.set([v.x, v.y, v.z], i * 3);
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute("position", new THREE.BufferAttribute(stars, 3));
    this.space.add(new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xffffff, size: 0.35, sizeAttenuation: true, transparent: true, opacity: 0.85 })));
    const sky = this.data.sky;
    const sunDir = (this.material.uniforms.uSunDir!.value as THREE.Vector3).clone();
    for (const [i, s] of (sky?.suns ?? []).entries()) {
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: new THREE.Color(s.color), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
      glow.position.copy(sunDir.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), i * 0.08).multiplyScalar(70));
      glow.scale.setScalar(s.radius * (i === 0 ? 0.6 : 0.45));
      this.space.add(glow);
    }
    for (const m of sky?.moons ?? []) {
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(m.size * 0.5, 32, 16), new THREE.MeshStandardMaterial({ color: m.color, roughness: 1 }));
      this.space.add(mesh);
      this.moons.push({ mesh, orbit: m.orbit * 1.6, period: m.period, inc: THREE.MathUtils.degToRad(m.inclination), phase: THREE.MathUtils.degToRad(m.phase) });
    }
    for (const p of sky?.planets ?? []) {
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.3 + p.radius * 0.08, 24, 12), new THREE.MeshStandardMaterial({ color: p.color, roughness: 0.9 }));
      const a = p.sky[0] * Math.PI * 2;
      mesh.position.set(Math.cos(a) * 60, (0.5 - p.sky[1]) * 40, Math.sin(a) * 60);
      this.space.add(mesh);
      if (p.ringed) {
        const ring = new THREE.Mesh(new THREE.RingGeometry(0.5 + p.radius * 0.1, 0.8 + p.radius * 0.14, 48), new THREE.MeshBasicMaterial({ color: p.color, side: THREE.DoubleSide, transparent: true, opacity: 0.6 }));
        ring.position.copy(mesh.position);
        ring.rotation.x = 1.2;
        this.space.add(ring);
      }
    }
    this.root.add(this.space, this.sunLight, this.sunLight.target, this.linkGroup);
    this.scene.add(this.root, this.hemi, new THREE.AmbientLight(0x404858, 0.5));
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.bias = -0.0004;
    this.sunLight.shadow.normalBias = 0.03;
  }

  private buildNode(node: TileNode) {
    const { geometry, origin } = buildTile(this.model!, node);
    const mesh = new THREE.Mesh(geometry, this.material!);
    mesh.position.copy(origin);
    mesh.frustumCulled = true;
    mesh.receiveShadow = true;
    node.mesh = mesh;
    node.queued = false;
    this.allTiles.add(node);
  }

  // ───────────── Geometry of the map ─────────────

  private dirOf(x: number, y: number, out = new THREE.Vector3()) {
    const lon = (x / this.data.width - 0.5) * Math.PI * 2;
    const lat = (0.5 - y / this.data.height) * Math.PI;
    return out.set(Math.cos(lat) * Math.sin(lon), Math.sin(lat), Math.cos(lat) * Math.cos(lon));
  }

  private cellOfDir(d: THREE.Vector3) {
    const lat = Math.asin(THREE.MathUtils.clamp(d.y, -1, 1));
    const lon = Math.atan2(d.x, d.z);
    const W = this.data.width;
    return { x: ((((lon / (Math.PI * 2) + 0.5) * W) % W) + W) % W, y: (0.5 - lat / Math.PI) * this.data.height };
  }

  /** Radius of the land surface along a direction, as the finest tiles draw it. */
  private surfaceAt(d: THREE.Vector3, level = MAX_LEVEL) {
    const h = this.model ? this.model.heightM(d) : 0;
    return 1 + (Math.max(0, h) * exaggeration(level)) / (this.model?.radiusM ?? 1);
  }

  /** The level of tiles the camera sees most closely at this zoom. */
  private levelFor(zoom: number) {
    const alt = this.altitudeFor(zoom);
    return THREE.MathUtils.clamp(Math.round(Math.log2(2 / Math.max(alt, 1e-7)) - 1), 0, MAX_LEVEL);
  }

  /** Camera altitude (globe units) for a map zoom (pixels per cell). */
  private altitudeFor(zoom: number) {
    const viewH = this.host?.clientHeight ?? 600;
    const rad = ((viewH / zoom) / this.data.width) * Math.PI * 2;
    return Math.max(1e-7, rad / (2 * Math.tan(THREE.MathUtils.degToRad(FOV / 2))));
  }

  /** Map zoom for a camera altitude (the inverse of altitudeFor). */
  private zoomFor(alt: number) {
    const viewH = this.host?.clientHeight ?? 600;
    const rad = alt * 2 * Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    return viewH / ((rad / (Math.PI * 2)) * this.data.width);
  }

  private tiltFor(zoom: number) {
    return THREE.MathUtils.smoothstep(zoom, 3, 40) * 0.95;
  }

  private placeCamera() {
    const v = this.view;
    const target = this.dirOf(v.cx, v.cy);
    const lookAt = target.clone().multiplyScalar(this.surfaceAt(target, this.levelFor(v.zoom)));
    const alt = this.altitudeFor(v.zoom);
    const tilt = this.tiltFor(v.zoom);
    const up = target.clone();
    const north = new THREE.Vector3(0, 1, 0).addScaledVector(up, -up.y).normalize();
    if (north.lengthSq() < 1e-6) north.set(0, 0, -1);
    const offset = up.clone().multiplyScalar(Math.cos(tilt)).addScaledVector(north, -Math.sin(tilt)).multiplyScalar(alt);
    this.eye.copy(lookAt).add(offset);
    // Never below the land.
    const floor = this.surfaceAt(this.eye.clone().normalize(), MAX_LEVEL) + alt * 0.2;
    if (this.eye.length() < floor) this.eye.setLength(floor);
    this.camera.position.copy(this.eye).sub(this.focus);
    this.camera.up.copy(north.clone().multiplyScalar(Math.cos(tilt)).addScaledVector(up, Math.sin(tilt)));
    this.camera.lookAt(lookAt.clone().sub(this.focus));
    this.camera.near = Math.max(2e-8, alt * 0.02);
    this.camera.far = 400;
    if (this.host) this.camera.aspect = this.host.clientWidth / Math.max(1, this.host.clientHeight);
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
  }

  project(x: number, y: number): { x: number; y: number } | null {
    if (!this.host) return null;
    const d = this.dirOf(x, y);
    const p = d.clone().multiplyScalar(this.surfaceAt(d, this.levelFor(this.view.zoom)));
    const toCam = this.eye.clone().sub(p);
    if (toCam.dot(d) < 0) return null;
    const s = p.sub(this.focus).project(this.camera);
    if (s.z > 1) return null;
    return { x: ((s.x + 1) / 2) * this.host.clientWidth, y: ((1 - s.y) / 2) * this.host.clientHeight };
  }

  unproject(sx: number, sy: number): { x: number; y: number } | null {
    if (!this.host) return null;
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((sx / this.host.clientWidth) * 2 - 1, -(sy / this.host.clientHeight) * 2 + 1), this.camera);
    // Intersect the sphere through the land under the view centre (close enough for picking).
    const radius = this.surfaceAt(this.dirOf(this.view.cx, this.view.cy), this.levelFor(this.view.zoom));
    const o = ray.ray.origin.clone().add(this.focus);
    const dv = ray.ray.direction;
    const b = o.dot(dv);
    const c = o.dot(o) - radius * radius;
    const disc = b * b - c;
    if (disc < 0) return null;
    const t = -b - Math.sqrt(disc);
    if (t < 0) return null;
    return this.cellOfDir(o.clone().addScaledVector(dv, t).normalize());
  }

  // ───────────── The campaign's controls ─────────────

  getView(): PlanetView {
    return { ...this.view };
  }

  atClosest(): boolean {
    return this.goal.zoom >= MAX_ZOOM_3D * 0.999;
  }

  flyTo(cx: number, cy: number, zoom: number) {
    this.goal = { cx, cy, zoom: THREE.MathUtils.clamp(zoom, MIN_ZOOM, MAX_ZOOM_3D) };
  }

  zoomBy(factor: number) {
    if (factor > 1 && this.atClosest() && this.tryLand()) return;
    this.goal.zoom = THREE.MathUtils.clamp(this.goal.zoom * factor, MIN_ZOOM, MAX_ZOOM_3D);
  }

  setSelection(sel: PlanetSelection) {
    this.selection = sel;
  }

  setPolitical(on: boolean) {
    this.political = on ? 1 : 0;
  }

  setHover(territory: number) {
    this.hover = territory;
  }

  setLinks(links: readonly PlanetLink[], visible = true) {
    for (const c of [...this.linkGroup.children]) this.linkGroup.remove(c);
    if (!visible) return;
    for (const l of links) {
      const a = this.dirOf(l.ax, l.ay);
      const b = this.dirOf(l.bx, l.by);
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= 24; i++) {
        const t = i / 24;
        pts.push(a.clone().lerp(b, t).normalize().multiplyScalar(1.004 + Math.sin(t * Math.PI) * 0.012));
      }
      this.linkGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: l.kind === "war" ? 0xe74c3c : 0xe8c66a, transparent: true, opacity: l.kind === "war" ? 0.9 : 0.35 + l.weight * 0.45 })));
    }
  }

  private territoryOfCells(): Uint16Array {
    if (!this.cellTerritory) {
      const ids = this.data.ids;
      const out = new Uint16Array(ids.length / 4);
      for (let i = 0; i < out.length; i++) out[i] = ids[i * 4]! | (ids[i * 4 + 1]! << 8);
      this.cellTerritory = out;
      this.baseStates = Uint8Array.from({ length: out.length }, (_, i) => this.data.realm[i * 4 + 2]!);
      this.originalStates = Uint8Array.from(this.baseStates);
      this.originalKingdom = Uint8Array.from({ length: out.length }, (_, i) => this.data.realm[i * 4]!);
    }
    return this.cellTerritory;
  }

  private realmChanged() {
    if (this.textures) this.textures.realm.needsUpdate = true;
  }

  setStateOverlay(codes: Uint8Array | null) {
    const cells = this.territoryOfCells();
    const realm = this.data.realm;
    for (let i = 0; i < cells.length; i++) {
      const t = cells[i]!;
      realm[i * 4 + 2] = codes ? (t === 0xffff ? 0 : codes[t]!) : this.baseStates![i]!;
    }
    this.realmChanged();
  }

  setStateColor(code: number, color: number) {
    const p = this.data.palette;
    const o = (256 + code) * 4;
    p[o] = (color >> 16) & 255;
    p[o + 1] = (color >> 8) & 255;
    p[o + 2] = color & 255;
    p[o + 3] = 255;
    if (this.textures) this.textures.palette.needsUpdate = true;
  }

  setOwners(changes: readonly { territory: number; kingdom: number; state: number }[]) {
    const cells = this.territoryOfCells();
    const realm = this.data.realm;
    const by = new Map(changes.map((c) => [c.territory, c]));
    for (let i = 0; i < cells.length; i++) {
      const c = by.get(cells[i]!);
      realm[i * 4] = c ? (c.kingdom >= 0 ? c.kingdom : this.originalKingdom![i]!) : this.originalKingdom![i]!;
      realm[i * 4 + 2] = this.baseStates![i] = c ? c.state : this.originalStates![i]!;
    }
    this.realmChanged();
  }

  setRealm(territories: readonly number[], slot: number, color: number, pulse = true) {
    const set = new Set(territories);
    const cells = this.territoryOfCells();
    const realm = this.data.realm;
    for (let i = 0; i < cells.length; i++) {
      if (!set.has(cells[i]!)) {
        if (realm[i * 4] === slot) {
          realm[i * 4] = this.originalKingdom![i]!;
          realm[i * 4 + 2] = this.baseStates![i] = this.originalStates![i]!;
        }
        continue;
      }
      realm[i * 4] = slot;
      realm[i * 4 + 2] = 0;
      this.baseStates![i] = 0;
    }
    if (pulse) this.ownSlot = slot;
    const p = this.data.palette;
    p[slot * 4] = (color >> 16) & 255;
    p[slot * 4 + 1] = (color >> 8) & 255;
    p[slot * 4 + 2] = color & 255;
    p[slot * 4 + 3] = 255;
    this.realmChanged();
    if (this.textures) this.textures.palette.needsUpdate = true;
  }

  // ───────────── The ground set into the globe ─────────────

  /**
   * Sets a territory's ground into the globe at its place (or removes it with null). Landed, a new
   * ground takes over where the camera is and the camera stays down: walking on into the next land.
   */
  setGround(g: GroundAttachment | null) {
    const old = this.ground;
    let keep: { at: THREE.Vector3; dist: number; yaw: number; pitch: number } | null = null;
    if (old) {
      if (this.landed && g) {
        const v = old.rig.view;
        keep = { at: old.layer.group.localToWorld(new THREE.Vector3(v.x, 0, v.y)).add(this.focus), dist: v.dist, yaw: v.yaw, pitch: v.pitch };
        old.input?.unbind();
        old.input = null;
        this.landed = false;
      } else if (this.landed) this.rise();
      old.layer.dispose();
      this.ground = null;
      (this.material?.uniforms.uPatchBox!.value as THREE.Vector4 | undefined)?.set(0, 0, 0, 0);
      (this.material?.uniforms.uLandBox!.value as THREE.Vector4 | undefined)?.set(0, 0, 0, 0);
      this.setFocus(new THREE.Vector3());
    }
    if (!g || !this.model) return;
    const model = this.model;
    const R = model.radiusM;
    const scale = TILE_M / R;
    const anchor = this.dirOf(g.x, g.y);
    const up = anchor.clone();
    const north = new THREE.Vector3(0, 1, 0).addScaledVector(up, -up.y).normalize();
    const east = north.clone().cross(up).normalize();
    const south = north.clone().negate();
    const W = g.session.map.width;
    const H = g.session.map.height;
    const exag = exaggeration(MAX_LEVEL);
    const baseM = Math.max(0, model.heightM(anchor));
    const base = up.clone().multiplyScalar(1 + (baseM * exag) / R);
    const origin = base.clone().addScaledVector(east, (-W / 2) * scale).addScaledVector(south, (-H / 2) * scale);
    const ring = Math.round(Math.max(W, H) * 0.8);
    const color = new THREE.Color();
    const part = new THREE.Color();
    const surface = new THREE.Vector3();
    const { biome: ids, biomes, people, width: CW, height: CH } = this.data;
    // The land around: the globe's own terrain and the world map's biomes, in the ground's tile units.
    const sample = (tx: number, ty: number, finestKm = 0): LandSample => {
      const p = origin.clone().addScaledVector(east, tx * scale).addScaledVector(south, ty * scale).normalize();
      const hM = model.heightM(p, finestKm);
      // The surface exactly where the globe has it (curving away below the ground's flat frame).
      const h = surface.copy(p).multiplyScalar(1 + (Math.max(0, hM) * exag) / R).sub(base).dot(up) / scale;
      const c = this.cellOfDir(p);
      if (hM <= 0) return { h, color: 0x1f5c80, sea: true };
      if (ids && biomes) {
        // Between the four nearest cells' land biomes, so where biomes meet they blend.
        const fx = c.x - 0.5;
        const fy = c.y - 0.5;
        const x0 = Math.floor(fx);
        const y0 = Math.floor(fy);
        const ax = fx - x0;
        const ay = fy - y0;
        let sum = 0;
        let wood = 0;
        let cold = 0;
        let rock = 0;
        let shrub = 0;
        let herd = 0;
        let best = 0;
        color.setRGB(0, 0, 0);
        for (const [dx, dy, w] of [[0, 0, (1 - ax) * (1 - ay)], [1, 0, ax * (1 - ay)], [0, 1, (1 - ax) * ay], [1, 1, ax * ay]] as const) {
          const cx = (((x0 + dx) % CW) + CW) % CW;
          const cy = THREE.MathUtils.clamp(y0 + dy, 0, CH - 1);
          const b = biomes[ids[cy * CW + cx]!];
          if (!b || b.water || w <= 0) continue;
          part.setHex(b.color);
          color.r += part.r * w;
          color.g += part.g * w;
          color.b += part.b * w;
          wood += b.wood * w;
          rock += (b.rock ?? 0) * w;
          shrub += (b.shrub ?? 0) * w;
          if (b.cold) cold += w;
          if (w > best) {
            best = w;
            herd = b.herd ?? 0;
          }
          sum += w;
        }
        const settled = people ? people[Math.min(CH - 1, Math.floor(c.y)) * CW + (Math.floor(c.x) % CW)]! / 255 : 0;
        if (sum > 0) return { h, color: color.multiplyScalar(1 / sum).getHex(), wood: wood / sum, cold: cold / sum > 0.5, rock: rock / sum, shrub: shrub / sum, herd, people: settled };
      }
      const i = (Math.min(CH - 1, Math.floor(c.y)) * CW + Math.floor(c.x)) * 4;
      const a = this.data.color[i + 3]! / 255;
      if (a < 0.5) return { h, color: 0x7fa650 };
      color.setRGB(this.data.color[i]! / 255 / a, this.data.color[i + 1]! / 255 / a, this.data.color[i + 2]! / 255 / a);
      return { h, color: color.getHex() };
    };
    const layer = new GroundLayer(g.session, g.player, { ring, sample });
    layer.build();
    // Tile axes in the world: x east, y up, z south; one tile is TILE_M metres.
    const basis = new THREE.Matrix4().makeBasis(east, up, south);
    layer.group.matrixAutoUpdate = false;
    layer.group.matrix.copy(new THREE.Matrix4().makeTranslation(origin.x, origin.y, origin.z).multiply(basis).multiply(new THREE.Matrix4().makeScale(scale, scale, scale)));
    layer.group.updateMatrixWorld(true);
    this.root.add(layer.group);
    // The town becomes the focus: coordinates near it are small and exact.
    this.setFocus(base);
    const u = this.material!.uniforms;
    (u.uPatchOrigin!.value as THREE.Vector3).copy(origin).sub(this.focus);
    (u.uPatchEast!.value as THREE.Vector3).copy(east).multiplyScalar(scale);
    (u.uPatchSouth!.value as THREE.Vector3).copy(south).multiplyScalar(scale);
    (u.uPatchBox!.value as THREE.Vector4).set(0, 0, W, H);
    const callbacks: RendererCallbacks = {};
    const proxy: RendererCallbacks = {
      onHover: (t) => callbacks.onHover?.(t),
      onSelect: (e, t) => callbacks.onSelect?.(e, t),
      onCamera: (c) => callbacks.onCamera?.(c),
      onPlacement: (m, c) => callbacks.onPlacement?.(m, c),
      onCommand: (ok, m) => callbacks.onCommand?.(ok, m),
      onCommandMode: (m) => callbacks.onCommandMode?.(m),
      onZoomOutLimit: () => this.rise(),
    };
    const controller = new GameController(g.session, g.driver, g.player, proxy, (c) => {
      if (this.renderer) this.renderer.domElement.style.cursor = c;
    });
    const c = g.session.capitalCentre(g.player);
    const rig = new GroundCamera({ x: c.x, y: c.y, dist: MAX_DIST, yaw: 0, pitch: 0.95 });
    rig.roam = ROAM_TILES;
    this.ground = { ...g, layer, controller, rig, sample, input: null, callbacks, settings: { cameraSpeed: 900, edgeScroll: true }, up, east, south, scale };
    if (keep) {
      // Still on the ground: the camera stays where it was, now over the new land.
      const local = layer.group.worldToLocal(keep.at.sub(this.focus));
      rig.view = { x: local.x, y: local.z, dist: keep.dist, yaw: keep.yaw, pitch: keep.pitch };
      rig.goal = { ...rig.view };
      this.bindGround();
    }
  }

  /** Puts the ground's controls on the canvas and the camera down on it. */
  private bindGround() {
    const g = this.ground;
    if (!g || !this.renderer) return;
    g.input = new GroundInput(this.renderer.domElement, this.camera, g.layer, g.controller, g.rig, { ...g.callbacks, onSelect: (e, t) => g.callbacks.onSelect?.(e, t), onHover: (t) => g.callbacks.onHover?.(t), onZoomOutLimit: () => this.rise() }, () => g.settings);
    g.input.bind(() => g.layer.rebuildGhost(g.controller));
    this.landed = true;
    this.overlayDirty = true;
    this.callbacks.onLanded?.(true);
  }

  /**
   * A minimap of the land around the ground: `span` tiles square about (cx, cy), from the globe's own
   * relief and the world map's biomes, hill-shaded, with sea and the borders between territories.
   * Kept and handed back while the view stays near its middle.
   */
  private landMapOf(g: Ground, cx: number, cy: number, span: number, size = 128): LandMap {
    const old = g.landMap;
    if (old && old.span === span && Math.abs(old.x0 + span / 2 - cx) < span / 8 && Math.abs(old.y0 + span / 2 - cy) < span / 8) return old;
    const x0 = Math.round(cx - span / 2);
    const y0 = Math.round(cy - span / 2);
    const px = span / size;
    const finestKm = (px * TILE_M) / 1000;
    const heights = new Float32Array(size * size);
    const colors = new Uint32Array(size * size);
    const sea = new Uint8Array(size * size);
    const region = new Int32Array(size * size);
    const { ids, width: CW, height: CH } = this.data;
    for (let j = 0; j < size; j++)
      for (let i = 0; i < size; i++) {
        const tx = x0 + (i + 0.5) * px;
        const ty = y0 + (j + 0.5) * px;
        const l = g.sample(tx, ty, finestKm);
        const k = j * size + i;
        heights[k] = l.h;
        colors[k] = l.color;
        sea[k] = l.sea ? 1 : 0;
        const d = g.layer.group.localToWorld(new THREE.Vector3(tx, 0, ty)).add(this.focus).normalize();
        const c = this.cellOfDir(d);
        const ci = (Math.min(CH - 1, Math.floor(c.y)) * CW + (Math.floor(c.x) % CW)) * 4;
        region[k] = ids[ci]! | (ids[ci + 1]! << 8);
      }
    const pixels = new Uint8ClampedArray(size * size * 4);
    for (let j = 0; j < size; j++)
      for (let i = 0; i < size; i++) {
        const k = j * size + i;
        const c = colors[k]!;
        let r = (c >> 16) & 255;
        let gg = (c >> 8) & 255;
        let b = c & 255;
        if (!sea[k]) {
          // Lit from the north-west: slopes facing it brighter.
          const west = heights[j * size + Math.max(0, i - 1)]!;
          const north = heights[Math.max(0, j - 1) * size + i]!;
          const shade = THREE.MathUtils.clamp(1 + ((west - heights[k]!) + (north - heights[k]!)) * (0.9 / px), 0.6, 1.4);
          r *= shade;
          gg *= shade;
          b *= shade;
          // Borders between territories, faintly gilded.
          const e = i + 1 < size ? region[k + 1]! : region[k]!;
          const s2 = j + 1 < size ? region[k + size]! : region[k]!;
          if (e !== region[k] || s2 !== region[k]) {
            r = r * 0.4 + 236 * 0.6;
            gg = gg * 0.4 + 201 * 0.6;
            b = b * 0.4 + 75 * 0.6;
          }
        }
        pixels.set([r, gg, b, 255], k * 4);
      }
    g.landMap = { pixels, size, x0, y0, span };
    return g.landMap;
  }

  /**
   * The land around the ground streams in about a point (the ground's tiles), and the globe is cut
   * away under what is built: the whole territory is ground, as far as the camera goes.
   */
  private streamLand(g: Ground, x: number, y: number, reach = 5) {
    g.layer.showLand(true);
    g.layer.streamAround(x, y, reach);
    const box = g.layer.landBox;
    (this.material!.uniforms.uLandBox!.value as THREE.Vector4).set(...(box ?? [0, 0, 0, 0]));
  }

  /** Shifts the planet so that `p` (planet coordinates) sits at the origin of the rendered world. */
  private setFocus(p: THREE.Vector3) {
    this.focus.copy(p);
    this.root.position.copy(p).negate();
    this.root.updateMatrixWorld(true);
  }

  /** The ground lies under the view and the camera is low: come down onto it and play there. */
  private tryLand(): boolean {
    const g = this.ground;
    if (!g || this.landed || !this.renderer) return false;
    // The view's target and height, in the ground's tiles.
    const target = this.dirOf(this.view.cx, this.view.cy).multiplyScalar(this.surfaceAt(this.dirOf(this.view.cx, this.view.cy)));
    const local = g.layer.group.worldToLocal(target.clone().sub(this.focus));
    const W = g.session.map.width;
    const H = g.session.map.height;
    const margin = ROAM_TILES;
    if (!this.autoLand && (local.x < -margin || local.z < -margin || local.x > W + margin || local.z > H + margin)) return false;
    const dist = this.altitudeFor(this.view.zoom) / g.scale;
    g.rig.view = { x: THREE.MathUtils.clamp(local.x, -ROAM_TILES, W + ROAM_TILES), y: THREE.MathUtils.clamp(local.z, -ROAM_TILES, H + ROAM_TILES), dist: Math.min(dist, MAX_DIST * 1.6), yaw: 0, pitch: this.tiltFor(this.view.zoom) };
    g.rig.goal = { ...g.rig.view, dist: Math.min(dist * 0.7, MAX_DIST) };
    if (this.autoLand) {
      // Flown down to this land on purpose: settle over its town.
      const c = g.session.capitalCentre(g.player);
      g.rig.goal = { x: c.x, y: c.y, dist: 42, yaw: 0.5, pitch: 0.95 };
    }
    this.bindGround();
    return true;
  }

  /** Lift off the ground back into the map view, keeping the camera where it is. */
  private rise() {
    const g = this.ground;
    if (!g || !this.landed) return;
    g.input?.unbind();
    g.input = null;
    const target = g.layer.group.localToWorld(new THREE.Vector3(g.rig.view.x, 0, g.rig.view.y)).add(this.focus);
    const cell = this.cellOfDir(target.normalize());
    const zoom = THREE.MathUtils.clamp(this.zoomFor(g.rig.view.dist * g.scale), MIN_ZOOM, MAX_ZOOM_3D);
    this.view = { cx: cell.x, cy: cell.y, zoom };
    this.goal = { ...this.view, zoom: zoom / 1.8 };
    this.landed = false;
    this.overlayDirty = true;
    this.callbacks.onLanded?.(false);
  }

  /** Fly down to a place (cell coordinates) and land there once its ground is set into the globe. */
  goDown(x: number, y: number) {
    if (this.landed) return;
    this.flyTo(x, y, MAX_ZOOM_3D);
    this.autoLand = true;
  }

  /** Whether a flight down to a chosen place is under way. */
  isGoingDown() {
    return this.autoLand;
  }

  /** Lift off the ground (the game view's "to the map"). */
  liftOff() {
    this.rise();
  }

  /** Whether the camera is down on the ground set into the globe. */
  isLanded() {
    return this.landed;
  }

  /**
   * The game view's renderer while landed: the same methods as the ground renderers, acting on the
   * ground set into the globe. Its callbacks replace any earlier game view's.
   */
  groundControls(callbacks: RendererCallbacks, settings: RendererSettings): GroundControls | null {
    const g = this.ground;
    if (!g) return null;
    Object.assign(g.callbacks, callbacks);
    g.settings = settings;
    return new GroundControls(g, callbacks, () => this.rise(), (gr, x, y, span) => this.landMapOf(gr, x, y, span));
  }

  // ───────────── Frame ─────────────

  private frame(dt: number) {
    const r = this.renderer;
    const host = this.host;
    if (!r || !host || !this.material) return;
    this.time += dt / 1000;
    this.frameNo++;
    if (r.domElement.width !== Math.floor(host.clientWidth * r.getPixelRatio()) || r.domElement.height !== Math.floor(host.clientHeight * r.getPixelRatio())) {
      r.setSize(host.clientWidth, host.clientHeight);
      this.overlayDirty = true;
    }
    const g = this.ground;
    if (this.landed && g) {
      // The RTS camera on the ground, in the world.
      g.input?.pan(dt);
      const { eye, target } = g.rig.step(dt, g.layer, MAX_DIST);
      this.streamLand(g, g.rig.view.x, g.rig.view.y);
      this.camera.position.copy(g.layer.group.localToWorld(eye.clone()));
      this.eye.copy(this.camera.position).add(this.focus);
      this.camera.up.copy(g.up);
      this.camera.lookAt(g.layer.group.localToWorld(target.clone()));
      this.camera.near = Math.max(2e-9, g.rig.view.dist * g.scale * 0.02);
      this.camera.far = 400;
      this.camera.aspect = host.clientWidth / Math.max(1, host.clientHeight);
      this.camera.updateProjectionMatrix();
      this.camera.updateMatrixWorld();
      const cell = this.cellOfDir(g.layer.group.localToWorld(target.clone()).add(this.focus).normalize());
      // The map view follows the camera on the ground (so the territory underfoot is known).
      if (Math.abs(cell.x - this.view.cx) + Math.abs(cell.y - this.view.cy) > 0.02) this.overlayDirty = true;
      this.view = { cx: cell.x, cy: cell.y, zoom: this.zoomFor(g.rig.view.dist * g.scale) };
      g.callbacks.onCamera?.({ cx: g.rig.view.x, cy: g.rig.view.y, zoom: host.clientHeight / (2 * g.rig.view.dist * Math.tan(THREE.MathUtils.degToRad(FOV / 2))), viewW: host.clientWidth, viewH: host.clientHeight, mapW: g.session.map.width, mapH: g.session.map.height });
    } else {
      // Flying down to a chosen place: land once its ground is here and the view is low enough.
      if (this.autoLand && g && this.view.zoom >= MAX_ZOOM_3D * 0.6 && this.tryLand()) this.autoLand = false;
      // Flying down to a chosen land, the view homes in on its town.
      if (g && this.autoLand && this.goal.zoom > 1500) {
        const pull = Math.min(1, (dt / 1000) * 2.5 * THREE.MathUtils.smoothstep(this.goal.zoom, 1500, 12000));
        let ddx = g.x - this.goal.cx;
        if (ddx > this.data.width / 2) ddx -= this.data.width;
        if (ddx < -this.data.width / 2) ddx += this.data.width;
        this.goal.cx += ddx * pull;
        this.goal.cy += (g.y - this.goal.cy) * pull;
      }
      const k = 1 - Math.pow(0.002, dt / 1000);
      const W = this.data.width;
      let dx = this.goal.cx - this.view.cx;
      if (dx > W / 2) dx -= W;
      if (dx < -W / 2) dx += W;
      const before = { ...this.view };
      this.view.cx = (((this.view.cx + dx * k) % W) + W) % W;
      this.view.cy += (this.goal.cy - this.view.cy) * k;
      this.view.zoom = Math.exp(Math.log(this.view.zoom) + (Math.log(this.goal.zoom) - Math.log(this.view.zoom)) * k);
      if (Math.abs(before.cx - this.view.cx) + Math.abs(before.cy - this.view.cy) > 1e-5 || Math.abs(before.zoom - this.view.zoom) > before.zoom * 1e-5) this.overlayDirty = true;
      this.placeCamera();
      // Low over the land, its ground streams in beneath the view before landing; higher up the
      // globe's own tiles show it.
      let low = false;
      if (g && this.view.zoom >= MAX_ZOOM_3D * 0.25) {
        const d = this.dirOf(this.view.cx, this.view.cy);
        const local = g.layer.group.worldToLocal(d.multiplyScalar(this.surfaceAt(d)).sub(this.focus));
        low = Math.abs(local.x) < ROAM_TILES && Math.abs(local.z) < ROAM_TILES;
        if (low) this.streamLand(g, local.x, local.z, 3);
      }
      if (g && !low) {
        g.layer.showLand(false);
        (this.material.uniforms.uLandBox!.value as THREE.Vector4).set(0, 0, 0, 0);
      }
    }
    if (this.overlayDirty && performance.now() - this.lastEmit > 60) {
      this.lastEmit = performance.now();
      this.callbacks.onView?.({ ...this.view, mode: this.mode });
    }

    // The tiles for this view, building the most needed within the frame's budget.
    const eye = this.eye.clone();
    const wanted: TileNode[] = [];
    const draw = selectTiles(this.roots, eye, this.frameNo, (n) => {
      if (!n.queued) {
        n.queued = true;
        wanted.push(n);
      }
    });
    const t0 = performance.now();
    wanted.sort((a, b) => eye.distanceToSquared(a.centre) - eye.distanceToSquared(b.centre));
    for (const n of wanted) {
      if (performance.now() - t0 > BUILD_BUDGET_MS) {
        n.queued = false;
        continue;
      }
      this.buildNode(n);
    }
    const next = new Set(draw);
    for (const t of this.shownTiles) if (!next.has(t) && t.mesh) this.root.remove(t.mesh);
    for (const t of next) if (!this.shownTiles.has(t) && t.mesh) this.root.add(t.mesh);
    this.shownTiles = next;
    if (this.frameNo % 120 === 0) this.evictTiles();

    // Uniforms: the view, the sun over the land seen, haze near the ground.
    const u = this.material.uniforms;
    const alt = this.eye.length() - 1;
    const deep = THREE.MathUtils.smoothstep(this.view.zoom, 400, 4000);
    u.uZoom!.value = Math.min(this.view.zoom, 60);
    u.uTime!.value = this.time;
    u.uSelTerritory!.value = this.selection.territory;
    u.uSelProvince!.value = this.selection.province;
    u.uSelKingdom!.value = this.selection.kingdom;
    u.uHover!.value = this.hover;
    this.politicalNow += (this.political - this.politicalNow) * Math.min(1, dt / 200);
    u.uPolitical!.value = this.politicalNow;
    u.uOwnSlot!.value = this.ownSlot;
    u.uDeep!.value = deep;
    u.uHazeDist!.value = Math.max(1e-6, alt * 8);
    (u.uCamPos!.value as THREE.Vector3).copy(this.camera.position);
    const target = this.dirOf(this.view.cx, this.view.cy);
    const east = new THREE.Vector3(0, 1, 0).cross(target).normalize();
    const sunDir = (u.uSunDir!.value as THREE.Vector3).copy(target).addScaledVector(east, -0.55).add(new THREE.Vector3(0, 0.35, 0)).normalize();
    // Sky: black space from orbit, blue near the ground.
    const sky = THREE.MathUtils.smoothstep(this.view.zoom, 60, 1200);
    this.scene.background = new THREE.Color(0x02030a).lerp(new THREE.Color(0x9fc4e6), sky);
    this.space.visible = sky < 0.98;
    for (const m of this.moons) {
      m.mesh.visible = this.view.zoom < 2.5;
      const th = m.phase + (this.time / m.period) * Math.PI * 2;
      m.mesh.position.set(Math.cos(th) * m.orbit, Math.sin(th) * Math.sin(m.inc) * m.orbit, Math.sin(th) * Math.cos(m.inc) * m.orbit);
    }
    if (this.clouds) {
      const cu = (this.clouds.material as THREE.ShaderMaterial).uniforms;
      cu.uTime!.value = this.time;
      cu.uFade!.value = THREE.MathUtils.clamp(1 - (this.view.zoom - 1) / 5, 0, 1);
      this.clouds.visible = cu.uFade!.value > 0.01;
    }
    if (this.atmosphere) this.atmosphere.visible = sky < 0.9;
    this.linkGroup.visible = this.view.zoom < 200;
    // The ground set into the globe lives on whether or not the camera is down on it.
    if (g) {
      g.layer.alpha = g.driver.advance(dt, () => g.layer.snapshotPositions());
      if (this.frameNo % 6 === 0) g.controller.refreshPlacement(false);
      g.layer.update(dt, this.camera, new Set(g.controller.getSelection()));
      g.layer.updateGhost(g.controller);
      // Its sunlight and shadows, scaled to the ground.
      // (The sun lives in the planet's frame, under the shifted root.)
      const near = g.layer.group.localToWorld(new THREE.Vector3(g.rig.view.x, g.layer.surfaceAt(g.rig.view.x, g.rig.view.y), g.rig.view.y)).add(this.focus);
      this.sunLight.target.position.copy(near);
      this.sunLight.position.copy(near).addScaledVector(sunDir, 200 * g.scale);
      const span = Math.max(40, Math.min(160, g.rig.view.dist * 1.2)) * g.scale;
      const sc = this.sunLight.shadow.camera;
      Object.assign(sc, { left: -span, right: span, top: span, bottom: -span, near: 1 * g.scale, far: 400 * g.scale });
      sc.updateProjectionMatrix();
      // Shadows near the ground: exact now that the town is the focus of the rendered world.
      this.sunLight.castShadow = deep > 0.5;
      this.hemi.intensity = 1.15 * deep;
    } else {
      this.sunLight.position.copy(sunDir).multiplyScalar(10);
      this.sunLight.target.position.set(0, 0, 0);
      this.sunLight.castShadow = false;
      this.hemi.intensity = 0;
    }
    if (this.overlayDirty) this.layoutOverlay();
    r.render(this.scene, this.camera);
  }

  /** Frees tiles not drawn for a while (keeping the faces' roots). */
  private evictTiles() {
    for (const t of this.allTiles) {
      if (t.level === 0 || this.frameNo - t.lastUsed < 600 || this.shownTiles.has(t)) continue;
      t.mesh?.geometry.dispose();
      t.mesh = null;
      this.allTiles.delete(t);
    }
  }

  /** Names and settlements, laid out when the view changes; hidden on the ground. */
  private layoutOverlay() {
    this.overlayDirty = false;
    const overlay = this.overlay;
    if (!overlay || !this.host) return;
    overlay.style.display = this.landed || this.view.zoom > 300 ? "none" : "block";
    if (overlay.style.display === "none") return;
    const zoom = this.view.zoom;
    const taken: { x: number; y: number; w: number; h: number }[] = [];
    const used = new Set<PlanetLabel>();
    const style: Record<PlanetLabel["level"], string> = {
      continent: "font:700 22px Cinzel,Georgia,serif;letter-spacing:6px;color:#f3e2b0",
      kingdom: "font:13px Cinzel,Georgia,serif;letter-spacing:2px;color:#f8eccf",
      province: "font:italic 11px Georgia,serif;color:#e8dcc0",
      territory: "font:10px Georgia,serif;color:#d8ccb0",
    };
    let count = 0;
    for (const level of ["continent", "kingdom", "province", "territory"] as const) {
      for (const l of this.data.labels) {
        if (l.level !== level || count >= 220 || zoom < l.minZoom || zoom >= l.maxZoom) continue;
        const p = this.project(l.x, l.y);
        if (!p || p.x < -80 || p.y < -20 || p.x > this.host.clientWidth + 80 || p.y > this.host.clientHeight + 20) continue;
        let e = this.labelEls.get(l);
        if (!e) {
          const el = document.createElement("div");
          el.textContent = l.text;
          el.style.cssText = `position:absolute;white-space:nowrap;transform:translate(-50%,-50%);text-shadow:0 0 3px #1a1208,0 0 3px #1a1208,0 0 6px #1a1208;${style[level]}`;
          overlay.appendChild(el);
          e = { el, label: l };
          this.labelEls.set(l, e);
        }
        const w = e.el.offsetWidth || l.text.length * 8;
        const h = e.el.offsetHeight || 14;
        const box = { x: p.x - w / 2, y: p.y - h / 2, w, h };
        if (taken.some((b) => box.x < b.x + b.w && box.x + box.w > b.x && box.y < b.y + b.h && box.y + box.h > b.y)) continue;
        taken.push(box);
        e.el.style.left = `${p.x}px`;
        e.el.style.top = `${p.y}px`;
        e.el.style.display = "block";
        used.add(l);
        count++;
      }
    }
    for (const [l, e] of this.labelEls) if (!used.has(l)) e.el.style.display = "none";
    let m = 0;
    for (const mk of this.data.markers) {
      if (zoom < mk.minZoom || m >= 500) continue;
      const p = this.project(mk.x, mk.y);
      if (!p || p.x < 0 || p.y < 0 || p.x > this.host.clientWidth || p.y > this.host.clientHeight) continue;
      let el = this.markerEls[m];
      if (!el) {
        el = document.createElement("div");
        overlay.appendChild(el);
        this.markerEls.push(el);
      }
      if (mk.royal) {
        el.textContent = "★";
        el.style.cssText = `position:absolute;transform:translate(-50%,-50%);line-height:1;color:#f2c14e;font-size:${12 + Math.min(8, zoom)}px;text-shadow:0 0 2px #3a2508`;
      } else {
        const r = 2 + mk.tier * 0.8;
        el.textContent = "";
        el.style.cssText = `position:absolute;transform:translate(-50%,-50%);width:${r * 2}px;height:${r * 2}px;border-radius:50%;background:#f8eccf;border:1px solid #1a1208`;
      }
      el.style.left = `${p.x}px`;
      el.style.top = `${p.y}px`;
      el.style.display = "block";
      m++;
    }
    for (let i = m; i < this.markerEls.length; i++) this.markerEls[i]!.style.display = "none";
  }

  // ───────────── Input (the map view; on the ground, GroundInput takes over) ─────────────

  private bindInput(el: HTMLCanvasElement) {
    const local = (e: { clientX: number; clientY: number }) => {
      const r = el.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const cellAt = (p: { x: number; y: number }) => {
      const c = this.unproject(p.x, p.y);
      if (!c) return null;
      return Math.min(this.data.height - 1, Math.max(0, Math.floor(c.y))) * this.data.width + Math.floor(c.x);
    };
    const onDown = (e: PointerEvent) => {
      if (this.landed) return;
      this.autoLand = false;
      const p = local(e);
      el.setPointerCapture(e.pointerId);
      this.drag = { x: p.x, y: p.y, cx: this.goal.cx, cy: this.goal.cy, moved: false };
    };
    const onMove = (e: PointerEvent) => {
      if (this.landed) return;
      const p = local(e);
      const d = this.drag;
      if (d) {
        if (Math.hypot(p.x - d.x, p.y - d.y) > 4) d.moved = true;
        if (d.moved) {
          const cpp = 1 / this.view.zoom;
          const W = this.data.width;
          const lat = (0.5 - this.view.cy / this.data.height) * Math.PI;
          const stretch = 1 / Math.max(0.2, Math.cos(lat));
          this.goal.cx = (((d.cx - (p.x - d.x) * cpp * stretch) % W) + W) % W;
          this.goal.cy = THREE.MathUtils.clamp(d.cy - (p.y - d.y) * cpp, 2, this.data.height - 2);
          this.view.cx = this.goal.cx;
          this.view.cy = this.goal.cy;
          this.overlayDirty = true;
        }
      }
      this.callbacks.onHover?.(cellAt(p));
    };
    const onUp = (e: PointerEvent) => {
      if (this.landed) return;
      const d = this.drag;
      this.drag = null;
      if (d && !d.moved) this.callbacks.onSelect?.(cellAt(local(e)));
    };
    const onLeave = () => {
      if (!this.landed) this.callbacks.onHover?.(null);
    };
    let pull = 0;
    const onWheel = (e: WheelEvent) => {
      if (this.landed) return;
      e.preventDefault();
      const p = local(e);
      // At the closest view, keep scrolling in: down onto the ground set here, or (without one) on
      // down to the land through the campaign.
      if (e.deltaY < 0 && this.goal.zoom >= MAX_ZOOM_3D * 0.999) {
        pull += -e.deltaY;
        if (pull > 160) {
          pull = 0;
          if (!this.tryLand()) {
            const cell = cellAt({ x: this.host!.clientWidth / 2, y: this.host!.clientHeight * 0.55 }) ?? cellAt(p);
            if (cell !== null) this.callbacks.onDescend?.(cell);
          }
        }
        return;
      }
      if (e.deltaY > 0) {
        pull = 0;
        this.autoLand = false;
      }
      const factor = Math.exp(-e.deltaY * 0.0016);
      const next = THREE.MathUtils.clamp(this.goal.zoom * factor, MIN_ZOOM, MAX_ZOOM_3D);
      const at = this.unproject(p.x, p.y);
      if (at && next > this.goal.zoom) {
        const W = this.data.width;
        let dx = at.x - this.goal.cx;
        if (dx > W / 2) dx -= W;
        if (dx < -W / 2) dx += W;
        const pullTo = 1 - this.goal.zoom / next;
        this.goal.cx = (((this.goal.cx + dx * pullTo) % W) + W) % W;
        this.goal.cy += (at.y - this.goal.cy) * pullTo;
      }
      this.goal.zoom = next;
    };
    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", onUp);
    el.addEventListener("pointerleave", onLeave);
    el.addEventListener("wheel", onWheel, { passive: false });
    this.cleanup.push(() => {
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerup", onUp);
      el.removeEventListener("pointerleave", onLeave);
      el.removeEventListener("wheel", onWheel);
    });
  }
}

/**
 * The game view's renderer while landed on the globe: the ground renderers' methods, acting on the
 * ground set into the globe (mounting and destroying are the planet's business).
 */
export class GroundControls {
  constructor(
    private readonly g: Ground,
    private readonly mine: RendererCallbacks,
    private readonly rise: () => void,
    private readonly landMapOf: (g: Ground, x: number, y: number, span: number) => LandMap,
  ) {}
  async mount(_host: HTMLElement) {}
  destroy() {
    // Only this game view's callbacks: a newer one may already have put in its own.
    for (const k of Object.keys(this.mine) as (keyof RendererCallbacks)[]) if (this.g.callbacks[k] === this.mine[k]) delete this.g.callbacks[k];
  }
  updateSettings(s: Partial<RendererSettings>) {
    this.g.settings = { ...this.g.settings, ...s };
  }
  centerOn(x: number, y: number) {
    // Far off, jump most of the way at once: the land streams in about the camera wherever it goes.
    const far = Math.hypot(x - this.g.rig.view.x, y - this.g.rig.view.y) > 600;
    if (far) Object.assign(this.g.rig.view, { x: x + (this.g.rig.view.x - x) * 0.05, y: y + (this.g.rig.view.y - y) * 0.05 });
    this.g.rig.goal.x = x;
    this.g.rig.goal.y = y;
  }
  /** The minimap of the land around the camera, `span` tiles square. */
  landMap(span: number): LandMap {
    return this.landMapOf(this.g, this.g.rig.view.x, this.g.rig.view.y, span);
  }
  focusSelected(): boolean {
    return this.g.input?.focusSelected() ?? false;
  }
  jumpToCapital() {
    this.g.input?.jumpToCapital();
  }
  zoomBy(factor: number) {
    if (factor < 1 && this.g.rig.goal.dist >= MAX_DIST * 0.999) return this.rise();
    this.g.rig.goal.dist = THREE.MathUtils.clamp(this.g.rig.goal.dist / factor, 6, MAX_DIST);
  }
  getSelection() {
    return this.g.controller.getSelection();
  }
  setPlacement(mode: PlacementMode | null) {
    this.g.controller.setPlacement(mode);
    this.g.layer.rebuildGhost(this.g.controller);
  }
  setCommandMode(mode: CommandMode | null) {
    this.g.controller.setCommandMode(mode);
  }
  orderSelected(order: "hold" | "stop" | "retreat") {
    this.g.controller.orderSelected(order);
  }
  setFormation(f: Formation) {
    this.g.controller.formation = f;
  }
}

let glow: THREE.Texture | null = null;
function glowTexture(): THREE.Texture {
  if (glow) return glow;
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, "rgba(255,255,255,1)");
  grad.addColorStop(0.18, "rgba(255,255,255,0.9)");
  grad.addColorStop(0.4, "rgba(255,255,255,0.25)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  glow = new THREE.CanvasTexture(c);
  return glow;
}
