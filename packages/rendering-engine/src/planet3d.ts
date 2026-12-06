/**
 * The planet in 3D, seen like a digital globe: one continuous camera from orbit down to the land.
 *
 * - The globe is a sphere displaced by the world's elevation (mountain ranges stand out, exaggerated
 *   as relief maps are); oceans catch the sun, shallows turn turquoise, high ground and the poles
 *   carry snow, and fine detail (fields, woods, rock) appears as you descend.
 * - Borders, kingdom colours, ownership states, overlays, selection and hover are drawn per pixel
 *   from the same region-id textures as the 2D planet, so they are crisp at every height.
 * - The camera works like a map: drag to pan, scroll to zoom towards the cursor, and the view tilts
 *   towards the horizon as you come down. Names and settlements fade in by height.
 * - Below the lowest view the campaign goes on down to the ground (onDescend).
 *
 * It offers the same methods as the 2D PlanetRenderer, so the campaign uses either.
 */
import * as THREE from "three";
import { cloudNoise, GLOBE_ZOOM, MAX_ZOOM, MIN_ZOOM, type PlanetCallbacks, type PlanetData, type PlanetLabel, type PlanetLink, type PlanetSelection, type PlanetView } from "./planet";

/** How much the relief is exaggerated (real mountains would be invisible from orbit). */
const RELIEF = 0.022;
const FOV = 40;

const VERTEX = /* glsl */ `
uniform sampler2D uHeight;
uniform vec2 uWorld;
varying vec3 vDir;
varying vec3 vWorldPos;
const float PI = 3.14159265;
void main() {
  vec3 dir = normalize(position);
  float lat = asin(clamp(dir.y, -1.0, 1.0));
  float lon = atan(dir.x, dir.z);
  vec2 uv = vec2(lon / (2.0 * PI) + 0.5, 0.5 - lat / PI);
  float h = texture2D(uHeight, uv).r;
  float lift = h > 0.0 ? 0.0015 + pow(h, 1.6) * ${RELIEF.toFixed(4)} : 0.0;
  vec3 p = dir * (1.0 + lift);
  vDir = dir;
  vec4 wp = modelMatrix * vec4(p, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const FRAGMENT = /* glsl */ `
uniform sampler2D uColor;
uniform sampler2D uIds;
uniform sampler2D uRealm;
uniform sampler2D uPalette;
uniform sampler2D uClouds;
uniform sampler2D uHeight;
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
varying vec3 vDir;
varying vec3 vWorldPos;
const float PI = 3.14159265;

float id16(vec4 t, int part) {
  return part == 0 ? floor(t.r * 255.0 + 0.5) + 256.0 * floor(t.g * 255.0 + 0.5)
                   : floor(t.b * 255.0 + 0.5) + 256.0 * floor(t.a * 255.0 + 0.5);
}
float byte(float v) { return floor(v * 255.0 + 0.5); }
vec2 wrapUV(vec2 uv) { return vec2(fract(uv.x), clamp(uv.y, 0.0005, 0.9995)); }

void main() {
  vec3 dir = normalize(vDir);
  float lat = asin(clamp(dir.y, -1.0, 1.0));
  float lon = atan(dir.x, dir.z);
  vec2 uv = wrapUV(vec2(lon / (2.0 * PI) + 0.5, 0.5 - lat / PI));
  // One screen pixel in texture units, from how fast uv changes across the screen.
  vec2 duv = fwidth(uv);
  float pxUV = max(min(duv.x, 0.25), duv.y) * 0.9;
  float cellsPerPx = pxUV * uWorld.x;

  vec4 base = texture2D(uColor, uv);
  vec4 ids = texture2D(uIds, uv);
  vec4 realm = texture2D(uRealm, uv);
  float terr = id16(ids, 0);
  float prov = id16(ids, 1);
  float king = byte(realm.r);
  bool sea = terr > 65534.0;
  float h = texture2D(uHeight, uv).r;

  // ── Land: its biome colour, snow on peaks and the cold poles, detail as you descend.
  vec3 land = base.rgb / max(base.a, 0.002);
  float detail = clamp((uZoom - 2.0) / 6.0, 0.0, 1.0);
  float d1 = texture2D(uClouds, uv * uWorld / 7.0).r;
  float d2 = texture2D(uClouds, uv * uWorld / 1.7 + 0.37).r;
  float d3 = texture2D(uClouds, uv * uWorld * 1.3 + 0.11).r;
  land *= 1.0 + detail * ((d1 - 0.5) * 0.3 + (d2 - 0.5) * 0.24 + (d3 - 0.5) * 0.16);
  float snow = smoothstep(0.62, 0.78, h + (d2 - 0.5) * 0.08) + smoothstep(0.86, 0.95, abs(dir.y)) * step(0.001, h);
  land = mix(land, vec3(0.93, 0.95, 0.97), clamp(snow, 0.0, 1.0));

  // ── Sea: deep blue, turquoise over shallows and reefs, a pale fringe of surf.
  float depth = byte(realm.g) / 254.0;
  vec3 water = mix(vec3(0.03, 0.10, 0.22), vec3(0.08, 0.24, 0.40), clamp(depth * 1.4, 0.0, 1.0));
  water = mix(water, vec3(0.12, 0.50, 0.55), smoothstep(0.0, 0.5, base.a) * 0.75);
  float aa = clamp(cellsPerPx * 0.6, 0.02, 0.45);
  float shore = smoothstep(0.5 - aa, 0.5 + aa, base.a);
  vec3 col = mix(water, land, shore);
  col = mix(col, vec3(0.86, 0.88, 0.80), (1.0 - abs(shore * 2.0 - 1.0)) * 0.3 * clamp(uZoom / 3.0, 0.0, 1.0));
  if (!sea && byte(realm.a) > 0.5) col = mix(col, vec3(0.20, 0.42, 0.62), 0.6);

  // ── Political colours and ownership states.
  if (!sea && uPolitical > 0.0) {
    vec3 kc = texture2D(uPalette, vec2((king + 0.5) / 256.0, 0.25)).rgb;
    float a = uPolitical * clamp(0.38 - uZoom * 0.03, 0.08, 0.38);
    if (king == uOwnSlot) a = 0.42 + 0.06 * sin(uTime * 1.5);
    col = mix(col, kc, a);
    float state = byte(realm.b);
    if (state > 0.5) {
      vec3 sc = texture2D(uPalette, vec2((state + 0.5) / 256.0, 0.75)).rgb;
      float stripes = step(0.5, fract((uv.x * uWorld.x + uv.y * uWorld.y) * 0.5 * max(uZoom, 1.0) / 4.0));
      float strength = state > 7.5 ? 0.7 : 0.35;
      col = mix(col, sc, strength * (state > 7.5 ? 0.45 + 0.55 * stripes : stripes) * uPolitical);
    }
  }
  if (!sea) {
    float pulse = 0.5 + 0.5 * sin(uTime * 3.0);
    if (terr == uSelTerritory) col = mix(col, vec3(1.0, 0.86, 0.45), 0.25 + 0.15 * pulse);
    else if (prov == uSelProvince) col = mix(col, vec3(1.0, 0.9, 0.6), 0.12);
    else if (king == uSelKingdom) col = mix(col, vec3(1.0, 0.95, 0.75), 0.07);
    if (terr == uHover) col += 0.07;
  }

  // ── Borders, a fraction of a pixel wide at any height.
  if (!sea) {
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
    if (k > 0.0) col = mix(col, vec3(0.16, 0.10, 0.05), 0.8 * uPolitical + 0.1);
    else if (p > 0.0) col = mix(col, vec3(0.22, 0.17, 0.10), pAlpha * uPolitical);
    else if (t > 0.0) col = mix(col, vec3(0.25, 0.22, 0.16), tAlpha * uPolitical);
    if (terr == uSelTerritory && t > 0.0) col = mix(col, vec3(1.0, 0.82, 0.3), 0.9);
  }

  // ── Light: the land's own slopes (from the height map), the sun, and the sea's glint.
  float e = 1.0 / uWorld.x;
  float hx = texture2D(uHeight, wrapUV(uv + vec2(e, 0.0))).r - texture2D(uHeight, wrapUV(uv - vec2(e, 0.0))).r;
  float hy = texture2D(uHeight, wrapUV(uv + vec2(0.0, e))).r - texture2D(uHeight, wrapUV(uv - vec2(0.0, e))).r;
  vec3 east = normalize(cross(vec3(0.0, 1.0, 0.0), dir) + vec3(1e-5));
  vec3 north = normalize(cross(dir, east));
  float bump = 9.0 + detail * 4.0;
  vec3 n = normalize(dir - east * hx * bump + north * hy * bump);
  if (detail > 0.0 && !sea) n = normalize(n + (east * (d3 - 0.5) + north * (d1 - 0.5)) * 0.12 * detail);
  float diff = max(dot(n, uSunDir), 0.0);
  vec3 lit = col * (0.28 + 0.9 * diff);
  vec3 viewDir = normalize(uCamPos - vWorldPos);
  if (shore < 0.5) {
    vec3 r = reflect(-uSunDir, dir);
    float spec = pow(max(dot(r, viewDir), 0.0), 60.0) * 0.6;
    float w = sin(uv.x * uWorld.x * 0.4 + uTime * 0.8) * sin(uv.y * uWorld.y * 0.5 - uTime * 0.6);
    lit += vec3(1.0, 0.95, 0.85) * spec + vec3(0.01, 0.02, 0.03) * w;
  }
  // Atmosphere: a blue haze at grazing angles.
  float fres = pow(1.0 - max(dot(dir, viewDir), 0.0), 3.0);
  lit = mix(lit, vec3(0.45, 0.65, 1.0), fres * 0.5);
  gl_FragColor = vec4(lit, 1.0);
  #include <colorspace_fragment>
}`;

type Label = { el: HTMLDivElement; label: PlanetLabel };

export class PlanetRenderer3D {
  private renderer: THREE.WebGLRenderer | null = null;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(FOV, 1, 0.0005, 200);
  private material: THREE.ShaderMaterial | null = null;
  private globe: THREE.Mesh | null = null;
  private clouds: THREE.Mesh | null = null;
  private atmosphere: THREE.Mesh | null = null;
  private moons: { mesh: THREE.Mesh; orbit: number; period: number; inc: number; phase: number }[] = [];
  private sunLight = new THREE.DirectionalLight(0xfff1d8, 2.4);
  private linkGroup = new THREE.Group();
  private overlay: HTMLDivElement | null = null;
  private labelEls = new Map<PlanetLabel, Label>();
  private markerEls: HTMLDivElement[] = [];
  private host: HTMLElement | null = null;
  private raf = 0;
  private last = 0;
  private time = 0;
  private cleanup: (() => void)[] = [];
  private textures: { color: THREE.DataTexture; ids: THREE.DataTexture; realm: THREE.DataTexture; palette: THREE.DataTexture; height: THREE.DataTexture } | null = null;
  // Map-style view: the point looked at (cells) and the zoom (pixels per cell), eased towards goals.
  private view: PlanetView;
  private goal: PlanetView;
  private selection: PlanetSelection = { territory: -1, province: -1, kingdom: -1 };
  private hover = -1;
  private political = 1;
  private politicalNow = 1;
  private ownSlot = -1;
  private drag: { x: number; y: number; cx: number; cy: number; moved: boolean } | null = null;
  private descendPull = 0;
  private overlayDirty = true;
  private lastEmit = 0;
  private cellTerritory: Uint16Array | null = null;
  private baseStates: Uint8Array | null = null;
  private originalKingdom: Uint8Array | null = null;
  private originalStates: Uint8Array | null = null;
  private links: readonly PlanetLink[] = [];
  private linksVisible = true;
  private destroyed = false;

  constructor(
    private readonly data: PlanetData,
    private readonly callbacks: PlanetCallbacks = {},
    initial?: Partial<PlanetView>,
  ) {
    this.view = { cx: data.width / 2, cy: data.height / 2, zoom: 0.5, ...initial };
    this.view.zoom = THREE.MathUtils.clamp(this.view.zoom, MIN_ZOOM, MAX_ZOOM);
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
      this.frame(Math.min(100, now - this.last));
      this.last = now;
    };
    this.raf = requestAnimationFrame(loop);
  }

  destroy() {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    for (const c of this.cleanup) c();
    this.overlay?.remove();
    if (this.renderer) {
      this.renderer.dispose();
      this.renderer.domElement.remove();
    }
    for (const t of Object.values(this.textures ?? {})) t.dispose();
    this.globe?.geometry.dispose();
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
    this.textures = {
      color: this.dataTexture(this.data.color, W, H, THREE.RGBAFormat, true),
      ids: this.dataTexture(this.data.ids, W, H, THREE.RGBAFormat, false),
      realm: this.dataTexture(this.data.realm, W, H, THREE.RGBAFormat, false),
      palette: this.dataTexture(this.data.palette, 256, 2, THREE.RGBAFormat, false),
      height: this.dataTexture(relief, W, H, THREE.RedFormat, true),
    };
    const clouds = this.dataTexture(cloudNoise(256, 256), 256, 256, THREE.RGBAFormat, true);
    clouds.wrapT = THREE.RepeatWrapping;
    this.material = new THREE.ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: {
        uColor: { value: this.textures.color },
        uIds: { value: this.textures.ids },
        uRealm: { value: this.textures.realm },
        uPalette: { value: this.textures.palette },
        uHeight: { value: this.textures.height },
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
      },
    });
    // Fine enough for mountain ranges from orbit and from low over the land.
    this.globe = new THREE.Mesh(new THREE.SphereGeometry(1, 1024, 512), this.material);
    this.scene.add(this.globe);

    // Clouds on a shell above the land, thinning as you come down.
    const cloudMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { uClouds: { value: clouds }, uTime: { value: 0 }, uFade: { value: 1 }, uSunDir: this.material.uniforms.uSunDir! },
      vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `uniform sampler2D uClouds; uniform float uTime; uniform float uFade; uniform vec3 uSunDir; varying vec3 vDir;
        void main(){ vec3 d = normalize(vDir); float lat = asin(d.y); float lon = atan(d.x, d.z);
          vec2 uv = vec2(lon / 6.2831853 + 0.5 + uTime * 0.0006, 0.5 - lat / 3.14159265) * vec2(2.0, 2.0);
          float c = texture2D(uClouds, uv).r * 0.6 + texture2D(uClouds, uv * 1.7 + 0.3).r * 0.4;
          float a = smoothstep(0.56, 0.84, c) * 0.85 * uFade;
          float l = 0.45 + 0.6 * max(dot(d, uSunDir), 0.0);
          gl_FragColor = vec4(vec3(l), a); }`,
    });
    this.clouds = new THREE.Mesh(new THREE.SphereGeometry(1.03, 192, 96), cloudMat);
    this.scene.add(this.clouds);

    // The atmosphere's glow at the limb.
    const atmo = new THREE.ShaderMaterial({
      transparent: true,
      side: THREE.BackSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uSunDir: this.material.uniforms.uSunDir! },
      vertexShader: `varying vec3 vN; varying vec3 vView; void main(){ vN = normalize(normalMatrix * normal); vec4 mv = modelViewMatrix * vec4(position,1.0); vView = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `varying vec3 vN; varying vec3 vView; void main(){ float d = dot(vN, vView); float i = pow(clamp(0.55 + d, 0.0, 1.0), 3.0) * smoothstep(-0.05, 0.25, -d + 0.35); gl_FragColor = vec4(vec3(0.38, 0.62, 1.0) * i * 0.9, i * 0.8); }`,
    });
    this.atmosphere = new THREE.Mesh(new THREE.SphereGeometry(1.045, 96, 48), atmo);
    this.scene.add(this.atmosphere);

    // Stars, the twin suns, the moons and the sister worlds in real space.
    const stars = new Float32Array(6000 * 3);
    for (let i = 0; i < 6000; i++) {
      const v = new THREE.Vector3(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1).normalize().multiplyScalar(80 + Math.random() * 40);
      stars.set([v.x, v.y, v.z], i * 3);
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute("position", new THREE.BufferAttribute(stars, 3));
    this.scene.add(new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xffffff, size: 0.35, sizeAttenuation: true, transparent: true, opacity: 0.85 })));
    const sky = this.data.sky;
    const sunDir = (this.material.uniforms.uSunDir!.value as THREE.Vector3).clone();
    for (const [i, s] of (sky?.suns ?? []).entries()) {
      const c = new THREE.Color(s.color);
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: c, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
      const at = sunDir.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), i * 0.08).multiplyScalar(70);
      glow.position.copy(at);
      glow.scale.setScalar(s.radius * (i === 0 ? 0.6 : 0.45));
      this.scene.add(glow);
    }
    for (const m of sky?.moons ?? []) {
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(m.size * 0.5, 32, 16), new THREE.MeshStandardMaterial({ color: m.color, roughness: 1 }));
      this.scene.add(mesh);
      this.moons.push({ mesh, orbit: m.orbit * 1.6, period: m.period, inc: THREE.MathUtils.degToRad(m.inclination), phase: THREE.MathUtils.degToRad(m.phase) });
    }
    for (const p of sky?.planets ?? []) {
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.3 + p.radius * 0.08, 24, 12), new THREE.MeshStandardMaterial({ color: p.color, roughness: 0.9 }));
      const a = p.sky[0] * Math.PI * 2;
      mesh.position.set(Math.cos(a) * 60, (0.5 - p.sky[1]) * 40, Math.sin(a) * 60);
      this.scene.add(mesh);
      if (p.ringed) {
        const ring = new THREE.Mesh(new THREE.RingGeometry(0.5 + p.radius * 0.1, 0.8 + p.radius * 0.14, 48), new THREE.MeshBasicMaterial({ color: p.color, side: THREE.DoubleSide, transparent: true, opacity: 0.6 }));
        ring.position.copy(mesh.position);
        ring.rotation.x = 1.2;
        this.scene.add(ring);
      }
    }
    this.sunLight.position.copy(sunDir).multiplyScalar(10);
    this.scene.add(this.sunLight, new THREE.AmbientLight(0x404858, 0.6));
    this.scene.add(this.linkGroup);
  }

  // ───────────── Geometry of the map ─────────────

  /** Unit direction of a planet cell coordinate. */
  private dirOf(x: number, y: number, out = new THREE.Vector3()) {
    const lon = (x / this.data.width - 0.5) * Math.PI * 2;
    const lat = (0.5 - y / this.data.height) * Math.PI;
    return out.set(Math.cos(lat) * Math.sin(lon), Math.sin(lat), Math.cos(lat) * Math.cos(lon));
  }

  private cellOfDir(d: THREE.Vector3) {
    const lat = Math.asin(THREE.MathUtils.clamp(d.y, -1, 1));
    const lon = Math.atan2(d.x, d.z);
    const W = this.data.width;
    return { x: (((lon / (Math.PI * 2) + 0.5) * W) % W + W) % W, y: (0.5 - lat / Math.PI) * this.data.height };
  }

  /** Height above sea level of a cell (globe units). */
  private liftAt(x: number, y: number) {
    const W = this.data.width;
    const H = this.data.height;
    const r = this.data.relief;
    if (!r) return 0;
    const i = Math.min(H - 1, Math.max(0, Math.floor(y))) * W + ((Math.floor(x) % W) + W) % W;
    const h = r[i]! / 255;
    return h > 0 ? 0.0015 + Math.pow(h, 1.6) * RELIEF : 0;
  }

  /** Camera altitude for a zoom (pixels per cell): the map-like zoom maps to height above the land. */
  private altitudeFor(zoom: number) {
    const viewH = this.host?.clientHeight ?? 600;
    const cellsVisible = viewH / zoom;
    const rad = (cellsVisible / this.data.width) * Math.PI * 2;
    return Math.max(0.004, rad / (2 * Math.tan(THREE.MathUtils.degToRad(FOV / 2))));
  }

  private placeCamera() {
    const v = this.view;
    const target = this.dirOf(v.cx, v.cy);
    const ground = 1 + this.liftAt(v.cx, v.cy);
    const alt = this.altitudeFor(v.zoom);
    // Coming down, the view tilts towards the horizon, as a digital globe does.
    const tilt = THREE.MathUtils.smoothstep(v.zoom, 3, MAX_ZOOM) * 0.95;
    const up = target.clone();
    const north = new THREE.Vector3(0, 1, 0).addScaledVector(up, -up.y).normalize();
    if (north.lengthSq() < 1e-6) north.set(0, 0, -1);
    const look = up.clone().multiplyScalar(ground);
    const offset = up.clone().multiplyScalar(Math.cos(tilt)).addScaledVector(north, -Math.sin(tilt)).multiplyScalar(alt);
    this.camera.position.copy(look).add(offset);
    this.camera.up.copy(north.clone().multiplyScalar(Math.cos(tilt)).addScaledVector(up, Math.sin(tilt)));
    this.camera.lookAt(look);
    this.camera.near = Math.max(0.0002, alt * 0.05);
    this.camera.far = 300;
    if (this.host) this.camera.aspect = this.host.clientWidth / Math.max(1, this.host.clientHeight);
    this.camera.updateProjectionMatrix();
    // Projection of names and markers reads the camera's matrices before the next render.
    this.camera.updateMatrixWorld();
  }

  /** Screen position of a world point, or null when it is beyond the horizon or off screen. */
  project(x: number, y: number): { x: number; y: number } | null {
    if (!this.host) return null;
    const d = this.dirOf(x, y);
    const p = d.clone().multiplyScalar(1 + this.liftAt(x, y));
    // Hidden behind the planet?
    const toCam = this.camera.position.clone().sub(p);
    if (toCam.dot(d) < 0) return null;
    const s = p.project(this.camera);
    if (s.z > 1) return null;
    return { x: ((s.x + 1) / 2) * this.host.clientWidth, y: ((1 - s.y) / 2) * this.host.clientHeight };
  }

  unproject(sx: number, sy: number): { x: number; y: number } | null {
    if (!this.host || !this.globe) return null;
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((sx / this.host.clientWidth) * 2 - 1, -(sy / this.host.clientHeight) * 2 + 1), this.camera);
    // Intersect the sea-level sphere (relief is small enough for picking).
    const o = ray.ray.origin;
    const dvec = ray.ray.direction;
    const b = o.dot(dvec);
    const c = o.dot(o) - 1;
    const disc = b * b - c;
    if (disc < 0) return null;
    const t = -b - Math.sqrt(disc);
    if (t < 0) return null;
    return this.cellOfDir(o.clone().addScaledVector(dvec, t).normalize());
  }

  // ───────────── The campaign's controls ─────────────

  getView(): PlanetView {
    return { ...this.view };
  }

  atClosest(): boolean {
    return this.goal.zoom >= MAX_ZOOM * 0.999;
  }

  flyTo(cx: number, cy: number, zoom: number) {
    this.goal = { cx, cy, zoom: THREE.MathUtils.clamp(zoom, MIN_ZOOM, MAX_ZOOM) };
  }

  zoomBy(factor: number) {
    this.goal.zoom = THREE.MathUtils.clamp(this.goal.zoom * factor, MIN_ZOOM, MAX_ZOOM);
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
    this.links = links;
    this.linksVisible = visible;
    for (const c of [...this.linkGroup.children]) this.linkGroup.remove(c);
    if (!visible) return;
    for (const l of links) {
      const a = this.dirOf(l.ax, l.ay);
      const b = this.dirOf(l.bx, l.by);
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= 24; i++) {
        const t = i / 24;
        const p = a.clone().lerp(b, t).normalize().multiplyScalar(1.004 + Math.sin(t * Math.PI) * 0.012);
        pts.push(p);
      }
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: l.kind === "war" ? 0xe74c3c : 0xe8c66a, transparent: true, opacity: l.kind === "war" ? 0.9 : 0.35 + l.weight * 0.45 }));
      this.linkGroup.add(line);
    }
  }

  // Ownership layers: the same texture edits as the 2D planet (region states, the empire, moved borders).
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

  // ───────────── Frame ─────────────

  private frame(dt: number) {
    const r = this.renderer;
    const host = this.host;
    if (!r || !host || !this.material) return;
    this.time += dt / 1000;
    if (r.domElement.width !== Math.floor(host.clientWidth * r.getPixelRatio()) || r.domElement.height !== Math.floor(host.clientHeight * r.getPixelRatio())) {
      r.setSize(host.clientWidth, host.clientHeight);
      this.camera.aspect = host.clientWidth / Math.max(1, host.clientHeight);
      this.overlayDirty = true;
    }
    // Ease towards the goal: position along the shortest way round, zoom in log space.
    const k = 1 - Math.pow(0.002, dt / 1000);
    const W = this.data.width;
    let dx = this.goal.cx - this.view.cx;
    if (dx > W / 2) dx -= W;
    if (dx < -W / 2) dx += W;
    const before = { ...this.view };
    this.view.cx = (((this.view.cx + dx * k) % W) + W) % W;
    this.view.cy += (this.goal.cy - this.view.cy) * k;
    this.view.zoom = Math.exp(Math.log(this.view.zoom) + (Math.log(this.goal.zoom) - Math.log(this.view.zoom)) * k);
    const moved = Math.abs(before.cx - this.view.cx) + Math.abs(before.cy - this.view.cy) > 1e-4 || Math.abs(before.zoom - this.view.zoom) > before.zoom * 1e-5;
    if (moved) {
      this.overlayDirty = true;
      if (performance.now() - this.lastEmit > 60) {
        this.lastEmit = performance.now();
        this.callbacks.onView?.({ ...this.view, mode: this.mode });
      }
    }
    this.placeCamera();
    const u = this.material.uniforms;
    u.uZoom!.value = this.view.zoom;
    u.uTime!.value = this.time;
    u.uSelTerritory!.value = this.selection.territory;
    u.uSelProvince!.value = this.selection.province;
    u.uSelKingdom!.value = this.selection.kingdom;
    u.uHover!.value = this.hover;
    this.politicalNow += (this.political - this.politicalNow) * Math.min(1, dt / 200);
    u.uPolitical!.value = this.politicalNow;
    u.uOwnSlot!.value = this.ownSlot;
    (u.uCamPos!.value as THREE.Vector3).copy(this.camera.position);
    // The sun stands over the view's morning side, so the land seen is always in daylight.
    const target = this.dirOf(this.view.cx, this.view.cy);
    const east = new THREE.Vector3(0, 1, 0).cross(target).normalize();
    (u.uSunDir!.value as THREE.Vector3).copy(target).addScaledVector(east, -0.55).add(new THREE.Vector3(0, 0.35, 0)).normalize();
    if (this.clouds) {
      const cu = (this.clouds.material as THREE.ShaderMaterial).uniforms;
      cu.uTime!.value = this.time;
      cu.uFade!.value = THREE.MathUtils.clamp(1 - (this.view.zoom - 1) / 5, 0, 1);
      this.clouds.visible = cu.uFade!.value > 0.01;
    }
    // The moons (lit by the same sun) belong to the view from orbit; low over the land they are out of sight.
    this.sunLight.position.copy(u.uSunDir!.value as THREE.Vector3).multiplyScalar(10);
    for (const m of this.moons) {
      m.mesh.visible = this.view.zoom < 2.5;
      const th = m.phase + (this.time / m.period) * Math.PI * 2;
      m.mesh.position.set(Math.cos(th) * m.orbit, Math.sin(th) * Math.sin(m.inc) * m.orbit, Math.sin(th) * Math.cos(m.inc) * m.orbit);
    }
    if (this.overlayDirty) this.layoutOverlay();
    r.render(this.scene, this.camera);
  }

  /** Names and settlements, laid out when the view changes; nearer names claim space first. */
  private layoutOverlay() {
    this.overlayDirty = false;
    const overlay = this.overlay;
    if (!overlay || !this.host) return;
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
    // Settlement markers: royal capitals as stars, others as dots by size.
    let m = 0;
    for (const mk of this.data.markers) {
      if (zoom < mk.minZoom || m >= 500) continue;
      const p = this.project(mk.x, mk.y);
      if (!p || p.x < 0 || p.y < 0 || p.x > this.host.clientWidth || p.y > this.host.clientHeight) continue;
      let el = this.markerEls[m];
      if (!el) {
        el = document.createElement("div");
        el.style.cssText = "position:absolute;transform:translate(-50%,-50%);line-height:1";
        overlay.appendChild(el);
        this.markerEls.push(el);
      }
      if (mk.royal) {
        el.textContent = "★";
        el.style.cssText += `;color:#f2c14e;font-size:${12 + Math.min(8, zoom)}px;text-shadow:0 0 2px #3a2508;width:auto;height:auto;background:none;border:none`;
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

  // ───────────── Input ─────────────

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
      const p = local(e);
      el.setPointerCapture(e.pointerId);
      this.drag = { x: p.x, y: p.y, cx: this.goal.cx, cy: this.goal.cy, moved: false };
    };
    const onMove = (e: PointerEvent) => {
      const p = local(e);
      const d = this.drag;
      if (d) {
        if (Math.hypot(p.x - d.x, p.y - d.y) > 4) d.moved = true;
        if (d.moved) {
          // Drag the land under the cursor (cells per pixel at this height).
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
      const d = this.drag;
      this.drag = null;
      if (d && !d.moved) this.callbacks.onSelect?.(cellAt(local(e)));
    };
    const onLeave = () => this.callbacks.onHover?.(null);
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const p = local(e);
      // At the lowest view, keep scrolling in to go on down to the ground there.
      if (e.deltaY < 0 && this.goal.zoom >= MAX_ZOOM * 0.999) {
        this.descendPull += -e.deltaY;
        if (this.descendPull > 200) {
          this.descendPull = 0;
          const cell = cellAt({ x: this.host!.clientWidth / 2, y: this.host!.clientHeight * 0.55 }) ?? cellAt(p);
          if (cell !== null) this.callbacks.onDescend?.(cell);
        }
        return;
      }
      if (e.deltaY > 0) this.descendPull = 0;
      const factor = Math.exp(-e.deltaY * 0.0016);
      const next = THREE.MathUtils.clamp(this.goal.zoom * factor, MIN_ZOOM, MAX_ZOOM);
      // Zoom towards the point under the cursor, as a map does.
      const at = this.unproject(p.x, p.y);
      if (at && next > this.goal.zoom) {
        const W = this.data.width;
        let dx = at.x - this.goal.cx;
        if (dx > W / 2) dx -= W;
        if (dx < -W / 2) dx += W;
        const pull = 1 - this.goal.zoom / next;
        this.goal.cx = (((this.goal.cx + dx * pull) % W) + W) % W;
        this.goal.cy += (at.y - this.goal.cy) * pull;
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

let glow: THREE.Texture | null = null;
/** A soft radial glow (for the suns). */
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
