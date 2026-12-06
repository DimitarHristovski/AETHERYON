/**
 * The planet view (campaign map). One full-screen quad drawn by a shader shows the world either as
 * a turning globe (zoomed out) or as a flat, east–west wrapping map (zoomed in). The shader reads
 * the world from textures: terrain colour with relief shading, and region ids from which it draws
 * crisp kingdom, province and territory borders at any zoom. Clouds drift, water shimmers and the
 * selection pulses. Names and settlement markers are Pixi display objects on top.
 *
 * Strictly top-down: depth comes from relief shading, shadows under markers and the globe's light.
 */
import { Application, Container, Geometry, GlProgram, Graphics, Mesh, Shader, Text, Texture, type TextStyleOptions } from "pixi.js";

export type PlanetData = {
  width: number;
  height: number;
  /** RGBA per cell: shaded land colour premultiplied by the land mask (alpha = land). */
  color: Uint8Array;
  /** RGBA per cell: territory id (lo, hi), province id (lo, hi); 0xFFFF = sea. */
  ids: Uint8Array;
  /** RGBA per cell: kingdom (255 = none), sea depth (255 on land), ownership state, river. */
  realm: Uint8Array;
  /** 256 × 2 RGBA: row 0 kingdom colours, row 1 ownership-state colours. */
  palette: Uint8Array;
  labels: PlanetLabel[];
  markers: PlanetMarker[];
  sky?: PlanetSky;
  /** Land elevation per cell (0 = sea), for the 3D globe's relief. */
  relief?: Uint8Array;
  /** Biome id per cell, and each biome's ground colour, woodland share and tree kind (for the land around a town). */
  biome?: Uint8Array;
  biomes?: { color: number; water: boolean; wood: number; cold: boolean; rock?: number; shrub?: number; herd?: number }[];
  /** How settled each cell's land is (0–255): the chance of a hamlet in each stretch of it seen from the ground. */
  people?: Uint8Array;
  /** The planet's radius, so the 3D globe can come down to true scale. */
  radiusKm?: number;
};

/** Most moons and sister worlds the sky shader draws. */
const MAX_MOONS = 4;
const MAX_PLANETS = 6;
export const range = (n: number) => Array.from({ length: n }, (_, i) => i);

/** The planet's heavens: suns, moons, sister worlds and constellations, drawn around the globe. */
export type PlanetSky = {
  suns: { name: string; color: string; light: number; radius: number }[];
  moons: { name: string; color: string; size: number; orbit: number; period: number; inclination: number; phase: number }[];
  planets: { name: string; color: string; radius: number; sky: [number, number]; ringed: boolean }[];
  constellations: { name: string; stars: [number, number][]; lines: [number, number][] }[];
};

export type PlanetLabel = { text: string; x: number; y: number; level: "continent" | "kingdom" | "province" | "territory"; minZoom: number; maxZoom: number };
export type PlanetMarker = { x: number; y: number; tier: number; royal: boolean; minZoom: number; name: string };

export type PlanetView = { cx: number; cy: number; zoom: number };
/** A line between two places on the planet: a trade route (weight 0–1) or a war. */
export type PlanetLink = { ax: number; ay: number; bx: number; by: number; kind: "trade" | "war"; weight: number };
export type PlanetSelection = { territory: number; province: number; kingdom: number };

export type PlanetCallbacks = {
  /** Cell under the pointer (or null), throttled. */
  onHover?: (cell: number | null) => void;
  onSelect?: (cell: number | null) => void;
  onView?: (view: PlanetView & { mode: "globe" | "map" }) => void;
  /** Zooming in past the closest view: go down to the ground at this cell. */
  onDescend?: (cell: number) => void;
};

/** Below this zoom (screen pixels per cell) the planet is shown as a globe. */
export const GLOBE_ZOOM = 0.9;
export const MIN_ZOOM = 0.22;
export const MAX_ZOOM = 40;

const VERTEX = `
in vec2 aPosition;
in vec2 aUV;
out vec2 vUV;
uniform mat3 uProjectionMatrix;
uniform mat3 uWorldTransformMatrix;
uniform mat3 uTransformMatrix;
void main() {
  mat3 mvp = uProjectionMatrix * uWorldTransformMatrix * uTransformMatrix;
  gl_Position = vec4((mvp * vec3(aPosition, 1.0)).xy, 0.0, 1.0);
  vUV = aUV;
}`;

const FRAGMENT = `
precision highp float;
in vec2 vUV;
out vec4 finalColor;
uniform sampler2D uColor;
uniform sampler2D uIds;
uniform sampler2D uRealm;
uniform sampler2D uPalette;
uniform sampler2D uClouds;

uniform vec2 uScreen;
uniform vec2 uWorld;
uniform vec2 uCenter;
uniform float uZoom;
uniform float uGlobe;
uniform float uTime;
uniform float uSelTerritory;
uniform float uSelProvince;
uniform float uSelKingdom;
uniform float uHover;
uniform float uPolitical;
uniform float uOwnSlot;
// The heavens. Suns: screen x, y, radius, light share. Light: direction from the planet (camera space).
uniform vec4 uSun0;
uniform vec4 uSun1;
uniform vec3 uSunCol0;
uniform vec3 uSunCol1;
uniform vec3 uLight0;
uniform vec3 uLight1;
// Moons: screen x, y, radius, depth (> 0 in front of the planet). Planets: x, y, radius, ringed.
${range(MAX_MOONS).map((i) => `uniform vec4 uMoon${i};\nuniform vec3 uMoonCol${i};`).join("\n")}
${range(MAX_PLANETS).map((i) => `uniform vec4 uPlanet${i};\nuniform vec3 uPlanetCol${i};`).join("\n")}

const float PI = 3.14159265;

float id16(vec4 t, int part) {
  return part == 0 ? floor(t.r * 255.0 + 0.5) + 256.0 * floor(t.g * 255.0 + 0.5)
                   : floor(t.b * 255.0 + 0.5) + 256.0 * floor(t.a * 255.0 + 0.5);
}
float byte(float v) { return floor(v * 255.0 + 0.5); }

vec2 wrapUV(vec2 uv) { return vec2(fract(uv.x), clamp(uv.y, 0.0005, 0.9995)); }

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

// Premultiplied "over".
vec4 over(vec4 top, vec4 under) { return top + under * (1.0 - top.a); }

/** A sphere lit by both suns from directions l0 and l1 (premultiplied colour; antialiased edge). */
vec4 sphere(vec2 px, vec4 b, vec3 col, vec3 l0, vec3 l1, float banded, float seed) {
  if (b.z <= 0.0) return vec4(0.0);
  vec2 d = (px - b.xy) / b.z;
  float r = length(d);
  if (r > 1.0) return vec4(0.0);
  vec3 n = vec3(d.x, -d.y, sqrt(max(0.0, 1.0 - r * r)));
  float tex = texture(uClouds, d * 0.3 + seed).r;
  vec3 base = banded > 0.5 ? col * (0.82 + 0.22 * sin(d.y * 16.0 + tex * 5.0)) : col * (0.72 + 0.5 * tex);
  vec3 lit = base * (0.05 + max(dot(n, l0), 0.0) * uSun0.w * uSunCol0 + max(dot(n, l1), 0.0) * uSun1.w * uSunCol1);
  float a = clamp((1.0 - r) * b.z + 0.5, 0.0, 1.0);
  return vec4(lit * a, a);
}

/** Light directions for a sister world in the sky: towards each sun on screen. */
vec3 skyLight(vec2 at, vec4 sun) {
  vec2 d = sun.xy - at;
  return normalize(vec3(d.x, -d.y, length(d) * 0.35));
}

/** A planet with its ring: the far half of the ring behind the disc, the near half in front. */
vec4 ringedPlanet(vec2 px, vec4 b, vec3 col, float seed) {
  vec4 disc = sphere(px, b, col, skyLight(b.xy, uSun0), skyLight(b.xy, uSun1), 1.0, seed);
  if (b.w < 0.5) return disc;
  vec2 q = px - b.xy;
  float c = cos(-0.35), s = sin(-0.35);
  q = vec2(c * q.x - s * q.y, s * q.x + c * q.y);
  float e = length(q / vec2(2.3 * b.z, 0.62 * b.z));
  float band = smoothstep(0.6, 0.66, e) * (1.0 - smoothstep(0.96, 1.0, e)) * (0.55 + 0.3 * sin(e * 60.0));
  vec4 ring = vec4(col * 1.1 * band * 0.8, band * 0.8);
  return q.y > 0.0 ? over(ring, disc) : over(disc, ring);
}

/** A sun: a white-hot disc in its colour, with a wide corona. */
vec4 sun(vec2 px, vec4 b, vec3 col) {
  if (b.z <= 0.0) return vec4(0.0);
  float r = length(px - b.xy) / b.z;
  float disc = clamp((1.0 - r) * b.z + 0.5, 0.0, 1.0);
  vec3 core = mix(vec3(1.0), col, smoothstep(0.0, 1.0, r));
  float corona = exp(-max(r - 1.0, 0.0) * 1.6) * 0.55 + exp(-max(r - 1.0, 0.0) * 0.25) * 0.12;
  vec3 c = core * disc + col * corona * (1.0 - disc);
  float a = max(disc, corona * 0.9);
  return vec4(c, a);
}

/** Moons in front of the planet (front > 0.5) or behind it, over \`under\`. */
vec4 moons(vec2 px, vec4 under, float front) {
  vec4 acc = under;
${range(MAX_MOONS).map((i) => `  if ((uMoon${i}.w > 0.0) == (front > 0.5)) acc = over(sphere(px, uMoon${i}, uMoonCol${i}, uLight0, uLight1, 0.0, ${(i * 0.31 + 0.1).toFixed(2)}), acc);`).join("\n")}
  return acc;
}

vec3 shadeWorld(vec2 uv, float pxUV, float facing) {
  uv = wrapUV(uv);
  vec4 base = texture(uColor, uv);
  vec4 ids = texture(uIds, uv);
  vec4 realm = texture(uRealm, uv);
  float terr = id16(ids, 0);
  float prov = id16(ids, 1);
  float king = byte(realm.r);
  bool sea = terr > 65534.0;
  float cellsPerPx = pxUV * uWorld.x;

  // Land: smooth coastline from the interpolated land mask, colour un-premultiplied.
  vec3 land = base.rgb / max(base.a, 0.002);
  // Fine detail fades in as you descend: fields, woods and rock instead of a smooth wash.
  float detail = clamp((uZoom - 2.0) / 6.0, 0.0, 1.0);
  float d1 = texture(uClouds, uv * uWorld / 7.0).r;
  float d2 = texture(uClouds, uv * uWorld / 1.7 + 0.37).r;
  land *= 1.0 + detail * ((d1 - 0.5) * 0.28 + (d2 - 0.5) * 0.22);
  // Sea: deep water darker, shallows lighter near every shore.
  float depth = byte(realm.g) / 254.0;
  vec3 water = mix(vec3(0.05, 0.14, 0.25), vec3(0.11, 0.27, 0.42), clamp(depth * 1.4, 0.0, 1.0));
  water = mix(water, vec3(0.22, 0.45, 0.55), smoothstep(0.0, 0.5, base.a) * 0.6);
  float aa = clamp(cellsPerPx * 0.6, 0.02, 0.45);
  float shore = smoothstep(0.5 - aa, 0.5 + aa, base.a);
  vec3 col = mix(water, land, shore);
  // A pale line of surf where land meets sea.
  col = mix(col, vec3(0.85, 0.88, 0.82), (1.0 - abs(shore * 2.0 - 1.0)) * 0.25 * clamp(uZoom / 3.0, 0.0, 1.0));

  // Water shimmer.
  if (sea) {
    // Slow swells, plus a glint that drifts across the water.
    float w = sin(uv.x * uWorld.x * 0.12 + uv.y * uWorld.y * 0.05 + uTime * 0.8) * sin(uv.y * uWorld.y * 0.15 - uTime * 0.6);
    col += vec3(0.015, 0.03, 0.045) * w;
    float glint = texture(uClouds, uv * 6.0 + vec2(uTime * 0.01, -uTime * 0.007)).r;
    col += vec3(0.05, 0.07, 0.09) * smoothstep(0.72, 0.9, glint);
  } else if (byte(realm.a) > 0.5) {
    col = mix(col, vec3(0.30, 0.52, 0.72), 0.55 + 0.1 * sin(uTime * 2.0 + uv.x * 400.0));
  }

  // Political colours, strongest when zoomed out.
  if (!sea && uPolitical > 0.0) {
    vec3 kc = texture(uPalette, vec2((king + 0.5) / 256.0, 0.25)).rgb;
    float a = uPolitical * clamp(0.42 - uZoom * 0.03, 0.12, 0.42);
    // The player's own lands stay boldly coloured at every zoom, with a gentle shimmer.
    if (king == uOwnSlot) a = 0.42 + 0.06 * sin(uTime * 1.5);
    col = mix(col, kc, a);
    float state = byte(realm.b);
    if (state > 0.5) {
      vec3 sc = texture(uPalette, vec2((state + 0.5) / 256.0, 0.75)).rgb;
      float stripes = step(0.5, fract((uv.x * uWorld.x + uv.y * uWorld.y) * 0.5 * max(uZoom, 1.0) / 4.0));
      // Overlays (codes 8 and up, e.g. eligible lands) are bolder than ownership states.
      float strength = state > 7.5 ? 0.7 : 0.35;
      col = mix(col, sc, strength * (state > 7.5 ? 0.45 + 0.55 * stripes : stripes) * uPolitical);
    }
  }

  // Selection and hover.
  if (!sea) {
    float pulse = 0.5 + 0.5 * sin(uTime * 3.0);
    if (terr == uSelTerritory) col = mix(col, vec3(1.0, 0.86, 0.45), 0.25 + 0.15 * pulse);
    else if (prov == uSelProvince) col = mix(col, vec3(1.0, 0.9, 0.6), 0.12);
    else if (king == uSelKingdom) col = mix(col, vec3(1.0, 0.95, 0.75), 0.07);
    if (terr == uHover) col += 0.07;
  }

  // Borders: compare region ids a fraction of a screen pixel away in four directions.
  if (!sea) {
    float k = 0.0, p = 0.0, t = 0.0;
    for (int i = 0; i < 4; i++) {
      vec2 o = i == 0 ? vec2(pxUV, 0.0) : i == 1 ? vec2(-pxUV, 0.0) : i == 2 ? vec2(0.0, pxUV * 2.0) : vec2(0.0, -pxUV * 2.0);
      vec2 nuv = wrapUV(uv + o);
      vec4 nid = texture(uIds, nuv);
      vec4 nre = texture(uRealm, nuv);
      if (byte(nre.r) != king) k = 1.0;
      if (id16(nid, 1) != prov) p = 1.0;
      if (id16(nid, 0) != terr) t = 1.0;
    }
    float tAlpha = clamp((uZoom - 4.0) / 6.0, 0.0, 0.55);
    float pAlpha = clamp((uZoom - 1.4) / 2.5, 0.0, 0.75);
    if (k > 0.0) col = mix(col, vec3(0.16, 0.10, 0.05), 0.85);
    else if (p > 0.0) col = mix(col, vec3(0.22, 0.17, 0.10), pAlpha);
    else if (t > 0.0) col = mix(col, vec3(0.25, 0.22, 0.16), tAlpha);
    if (terr == uSelTerritory && t > 0.0) col = mix(col, vec3(1.0, 0.82, 0.3), 0.9);
  }

  // Clouds drift over the world, thinning as you descend.
  float cloudFade = clamp(1.0 - (uZoom - 1.0) / 5.0, 0.0, 1.0);
  if (cloudFade > 0.0) {
    vec2 cuv = uv * vec2(2.0, 2.0) + vec2(uTime * 0.004, uTime * 0.0015);
    float c = texture(uClouds, cuv).r;
    float c2 = texture(uClouds, cuv * 1.7 + vec2(0.3, uTime * 0.002)).r;
    float cl = smoothstep(0.55, 0.85, c * 0.6 + c2 * 0.4);
    // Cloud shadow (offset), then the cloud itself: depth without tilting the camera.
    float sh = smoothstep(0.55, 0.85, texture(uClouds, cuv + vec2(0.004, 0.006)).r * 0.6 + c2 * 0.4);
    col *= 1.0 - sh * 0.18 * cloudFade;
    col = mix(col, vec3(0.97, 0.97, 1.0), cl * 0.75 * cloudFade);
  }
  return col;
}

void main() {
  vec2 px = vUV * uScreen;
  if (uGlobe > 0.5) {
    float R = uZoom * uWorld.x / (2.0 * PI);
    vec2 d = (px - uScreen * 0.5) / R;
    float r2 = dot(d, d);
    if (r2 > 1.0) {
      // Space: stars, the twin suns, the sister worlds and the moons, with a glow of atmosphere at
      // the limb. Transparent elsewhere, so the constellations drawn behind show through.
      vec2 sp = floor(px / 2.0);
      float star = step(0.9965, hash(sp)) * (0.5 + 0.5 * sin(uTime * (1.0 + hash(sp + 3.0) * 3.0))) * 0.8;
      vec4 acc = vec4(vec3(star), star);
${range(MAX_PLANETS).map((i) => `      acc = over(ringedPlanet(px, uPlanet${i}, uPlanetCol${i}, ${(i * 0.23 + 0.5).toFixed(2)}), acc);`).join("\n")}
      acc = over(sun(px, uSun1, uSunCol1), acc);
      acc = over(sun(px, uSun0, uSunCol0), acc);
      acc = moons(px, acc, 0.0);
      // The atmosphere glows brighter on the sunward side.
      vec2 dn = normalize(d);
      float sunward = 0.55 + 0.45 * max(dot(vec3(dn.x, -dn.y, 0.0), uLight0), 0.0);
      float glow = exp(-(sqrt(r2) - 1.0) * 18.0) * 0.6 * sunward;
      acc = over(vec4(vec3(0.35, 0.55, 0.95) * glow, glow), acc);
      acc = moons(px, acc, 1.0);
      finalColor = acc;
      return;
    }
    float z = sqrt(1.0 - r2);
    float lat0 = (0.5 - uCenter.y / uWorld.y) * PI;
    float lon0 = (uCenter.x / uWorld.x - 0.5) * 2.0 * PI;
    float x = d.x, y = -d.y;
    float lat = asin(clamp(y * cos(lat0) + z * sin(lat0), -1.0, 1.0));
    float lon = lon0 + atan(x, z * cos(lat0) - y * sin(lat0));
    vec2 uv = vec2(lon / (2.0 * PI) + 0.5, 0.5 - lat / PI);
    float pxUV = 1.0 / (uWorld.x * uZoom * max(z, 0.15));
    vec3 col = shadeWorld(uv, pxUV, z);
    // Light of the twin suns (golden Solenne, ember Vyr) and the atmosphere's rim light.
    vec3 n = vec3(d.x, -d.y, z);
    float l0 = clamp(dot(n, uLight0), 0.0, 1.0) * uSun0.w;
    float l1 = clamp(dot(n, uLight1), 0.0, 1.0) * uSun1.w;
    col *= 0.3 + 0.72 * l0 * uSunCol0 + 0.72 * l1 * uSunCol1;
    col = mix(col, vec3(0.45, 0.65, 1.0), pow(1.0 - z, 3.0) * 0.6);
    finalColor = moons(px, vec4(col, 1.0), 1.0);
  } else {
    vec2 cell = uCenter + (px - uScreen * 0.5) / uZoom;
    if (cell.y < 0.0 || cell.y > uWorld.y) {
      finalColor = vec4(0.03, 0.04, 0.07, 1.0);
      return;
    }
    vec2 uv = cell / uWorld;
    float pxUV = 1.0 / (uWorld.x * uZoom);
    vec3 col = shadeWorld(uv, pxUV, 1.0);
    finalColor = vec4(col, 1.0);
  }
}`;

function texFrom(data: Uint8Array, width: number, height: number, nearest: boolean, repeat = false): Texture {
  // These textures carry data (ids, codes) in every channel: they must never be premultiplied by alpha.
  const tex = Texture.from({
    resource: data,
    width,
    height,
    format: "rgba8unorm",
    alphaMode: "no-premultiply-alpha",
    scaleMode: nearest ? "nearest" : "linear",
    addressMode: repeat ? "repeat" : "clamp-to-edge",
  } as never);
  return tex;
}

export function cloudNoise(w: number, h: number): Uint8Array {
  // Tileable value noise (wraps in both directions).
  const out = new Uint8Array(w * h * 4);
  const lattice = (x: number, y: number, period: number) => {
    const xi = ((x % period) + period) % period;
    const yi = ((y % period) + period) % period;
    let v = (xi * 374761393 + yi * 668265263) | 0;
    v = Math.imul(v ^ (v >>> 13), 1274126177);
    return ((v ^ (v >>> 16)) >>> 0) / 4294967296;
  };
  const noise = (x: number, y: number, period: number) => {
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const fx = x - x0;
    const fy = y - y0;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const a = lattice(x0, y0, period);
    const b = lattice(x0 + 1, y0, period);
    const c = lattice(x0, y0 + 1, period);
    const d = lattice(x0 + 1, y0 + 1, period);
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
  };
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let v = 0;
      let amp = 0.5;
      let freq = 8;
      for (let o = 0; o < 5; o++) {
        v += amp * noise((x / w) * freq, (y / h) * freq, freq);
        amp *= 0.5;
        freq *= 2;
      }
      const i = (y * w + x) * 4;
      out[i] = out[i + 1] = out[i + 2] = Math.round(Math.min(1, v) * 255);
      out[i + 3] = 255;
    }
  return out;
}

const LABEL_STYLES: Record<PlanetLabel["level"], TextStyleOptions> = {
  continent: { fontFamily: "Cinzel, Georgia, serif", fontSize: 22, fill: 0xf3e2b0, letterSpacing: 6, stroke: { color: 0x1a1208, width: 4 }, fontWeight: "700" },
  kingdom: { fontFamily: "Cinzel, Georgia, serif", fontSize: 13, fill: 0xf8eccf, letterSpacing: 2, stroke: { color: 0x1a1208, width: 3 } },
  province: { fontFamily: "Georgia, serif", fontSize: 11, fill: 0xe8dcc0, fontStyle: "italic", stroke: { color: 0x1a1208, width: 3 } },
  territory: { fontFamily: "Georgia, serif", fontSize: 10, fill: 0xd8ccb0, stroke: { color: 0x1a1208, width: 2 } },
};

export class PlanetRenderer {
  private app = new Application();
  private mesh: Mesh<Geometry, Shader> | null = null;
  private shader: Shader | null = null;
  /** The shader's uniform values (Pixi syncs them every frame). */
  private u: Record<string, number | Float32Array> = {};
  private realmSource: Texture["source"] | null = null;
  private paletteSource: Texture["source"] | null = null;
  /** Each cell's territory id (decoded once from the id texture). */
  private cellTerritory: Uint16Array | null = null;
  /** Original ownership-state codes, restored when an overlay is removed. */
  private baseStates: Uint8Array | null = null;
  /** Each cell's kingdom and ownership state as generated, restored when a realm gives land up. */
  private originalKingdom: Uint8Array | null = null;
  private originalStates: Uint8Array | null = null;
  private labelLayer = new Container();
  /** Constellations, behind the planet (the shader leaves space transparent). */
  private skyLayer = new Container();
  /** Names of the suns, moons and sister worlds. */
  private skyNames = new Container();
  private skyLines = new Graphics();
  private constellationNames: Text[] = [];
  private bodyNames: { text: Text; kind: "sun" | "moon" | "planet"; index: number }[] = [];
  private skySize = { w: 0, h: 0 };
  private markerLayer = new Container();
  private labelPool: Text[] = [];
  private markerGfx = new Graphics();
  private linkGfx = new Graphics();
  private links: readonly PlanetLink[] = [];
  private linksVisible = true;
  private view: PlanetView;
  private target: PlanetView | null = null;
  private selection: PlanetSelection = { territory: -1, province: -1, kingdom: -1 };
  private hover = -1;
  private political = 1;
  private drag: { x: number; y: number; cx: number; cy: number; moved: boolean } | null = null;
  private cleanup: (() => void)[] = [];
  private labelsDirty = true;
  private time = 0;
  private lastHoverEmit = 0;
  private descendPull = 0;
  private destroyed = false;

  constructor(
    private readonly data: PlanetData,
    private readonly callbacks: PlanetCallbacks = {},
    initial?: Partial<PlanetView>,
  ) {
    this.view = { cx: data.width / 2, cy: data.height / 2, zoom: 0.5, ...initial };
    this.view.zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, this.view.zoom));
  }

  get mode(): "globe" | "map" {
    return this.view.zoom < GLOBE_ZOOM ? "globe" : "map";
  }

  async mount(host: HTMLElement) {
    await this.app.init({ resizeTo: host, background: 0x05070c, antialias: true, preference: "webgl", resolution: Math.min(2, window.devicePixelRatio || 1), autoDensity: true });
    if (this.destroyed) return;
    host.appendChild(this.app.canvas);
    const { width: W, height: H } = this.data;
    const resources = {
      uColor: texFrom(this.data.color, W, H, false).source,
      uIds: texFrom(this.data.ids, W, H, true).source,
      uRealm: (this.realmSource = texFrom(this.data.realm, W, H, true).source),
      uPalette: (this.paletteSource = texFrom(this.data.palette, 256, 2, true).source),
      uClouds: texFrom(cloudNoise(256, 256), 256, 256, false, true).source,
      planetUniforms: {
        uScreen: { value: [1, 1], type: "vec2<f32>" },
        uWorld: { value: [W, H], type: "vec2<f32>" },
        uCenter: { value: [this.view.cx, this.view.cy], type: "vec2<f32>" },
        uZoom: { value: this.view.zoom, type: "f32" },
        uGlobe: { value: 1, type: "f32" },
        uTime: { value: 0, type: "f32" },
        uSelTerritory: { value: -1, type: "f32" },
        uSelProvince: { value: -1, type: "f32" },
        uSelKingdom: { value: -1, type: "f32" },
        uHover: { value: -1, type: "f32" },
        uPolitical: { value: 1, type: "f32" },
        uOwnSlot: { value: -1, type: "f32" },
        uSun0: { value: new Float32Array([0, 0, 0, 0]), type: "vec4<f32>" },
        uSun1: { value: new Float32Array([0, 0, 0, 0]), type: "vec4<f32>" },
        uSunCol0: { value: new Float32Array([1, 1, 1]), type: "vec3<f32>" },
        uSunCol1: { value: new Float32Array([1, 1, 1]), type: "vec3<f32>" },
        uLight0: { value: new Float32Array([-0.45, 0.5, 0.75]), type: "vec3<f32>" },
        uLight1: { value: new Float32Array([0, 0, 1]), type: "vec3<f32>" },
        ...Object.fromEntries(range(MAX_MOONS).flatMap((i) => [[`uMoon${i}`, { value: new Float32Array([0, 0, 0, 0]), type: "vec4<f32>" }], [`uMoonCol${i}`, { value: new Float32Array([1, 1, 1]), type: "vec3<f32>" }]])),
        ...Object.fromEntries(range(MAX_PLANETS).flatMap((i) => [[`uPlanet${i}`, { value: new Float32Array([0, 0, 0, 0]), type: "vec4<f32>" }], [`uPlanetCol${i}`, { value: new Float32Array([1, 1, 1]), type: "vec3<f32>" }]])),
      },
    };
    this.shader = new Shader({ glProgram: GlProgram.from({ vertex: VERTEX, fragment: FRAGMENT, name: "planet" }), resources });
    this.u = (this.shader.resources as { planetUniforms: { uniforms: Record<string, number | Float32Array> } }).planetUniforms.uniforms;
    this.mesh = new Mesh({ geometry: this.quad(1, 1), shader: this.shader });
    this.app.stage.addChild(this.skyLayer, this.mesh, this.skyNames, this.markerLayer, this.labelLayer);
    this.setupSky();
    this.markerLayer.addChild(this.linkGfx, this.markerGfx);
    this.bindInput();
    this.app.ticker.add((t) => this.frame(t.elapsedMS));
  }

  destroy() {
    this.destroyed = true;
    for (const c of this.cleanup) c();
    try {
      this.app.destroy(true, { children: true, texture: true });
    } catch {
      // not yet initialised
    }
  }

  getView(): PlanetView {
    return { ...this.view };
  }

  setSelection(sel: PlanetSelection) {
    this.selection = sel;
  }

  setPolitical(on: boolean) {
    this.political = on ? 1 : 0;
  }

  /** Smoothly travel to a place. */
  flyTo(cx: number, cy: number, zoom: number) {
    this.target = { cx, cy, zoom: Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom)) };
  }

  /** At the closest view of the planet (zooming further goes down to the ground). */
  atClosest(): boolean {
    return (this.target?.zoom ?? this.view.zoom) >= MAX_ZOOM * 0.999;
  }

  zoomBy(factor: number) {
    const base = this.target ?? this.view;
    this.flyTo(base.cx, base.cy, base.zoom * factor);
  }

  // ───────────── Projection ─────────────

  /** Screen position of a world point, or null when it is on the far side of the globe. */
  project(x: number, y: number): { x: number; y: number } | null {
    const sw = this.app.screen.width;
    const sh = this.app.screen.height;
    const { width: W, height: H } = this.data;
    const v = this.view;
    if (this.mode === "map") {
      let dx = x - v.cx;
      if (dx > W / 2) dx -= W;
      if (dx < -W / 2) dx += W;
      return { x: sw / 2 + dx * v.zoom, y: sh / 2 + (y - v.cy) * v.zoom };
    }
    const R = (v.zoom * W) / (2 * Math.PI);
    const lat0 = (0.5 - v.cy / H) * Math.PI;
    const lon0 = (v.cx / W - 0.5) * 2 * Math.PI;
    const lat = (0.5 - y / H) * Math.PI;
    const lon = (x / W - 0.5) * 2 * Math.PI - lon0;
    const cz = Math.sin(lat0) * Math.sin(lat) + Math.cos(lat0) * Math.cos(lat) * Math.cos(lon);
    if (cz < 0.05) return null;
    const px = Math.cos(lat) * Math.sin(lon);
    const py = Math.cos(lat0) * Math.sin(lat) - Math.sin(lat0) * Math.cos(lat) * Math.cos(lon);
    return { x: sw / 2 + px * R, y: sh / 2 - py * R };
  }

  /** World cell under a screen point, or null (space or beyond the poles). */
  unproject(sx: number, sy: number): { x: number; y: number } | null {
    const sw = this.app.screen.width;
    const sh = this.app.screen.height;
    const { width: W, height: H } = this.data;
    const v = this.view;
    if (this.mode === "map") {
      const x = v.cx + (sx - sw / 2) / v.zoom;
      const y = v.cy + (sy - sh / 2) / v.zoom;
      if (y < 0 || y >= H) return null;
      return { x: ((x % W) + W) % W, y };
    }
    const R = (v.zoom * W) / (2 * Math.PI);
    const dx = (sx - sw / 2) / R;
    const dy = (sy - sh / 2) / R;
    const r2 = dx * dx + dy * dy;
    if (r2 > 1) return null;
    const z = Math.sqrt(1 - r2);
    const lat0 = (0.5 - v.cy / H) * Math.PI;
    const lon0 = (v.cx / W - 0.5) * 2 * Math.PI;
    const yy = -dy;
    const lat = Math.asin(Math.max(-1, Math.min(1, yy * Math.cos(lat0) + z * Math.sin(lat0))));
    const lon = lon0 + Math.atan2(dx, z * Math.cos(lat0) - yy * Math.sin(lat0));
    const x = ((lon / (2 * Math.PI) + 0.5) * W) % W;
    return { x: (x + W) % W, y: (0.5 - lat / Math.PI) * H };
  }

  private cellAt(sx: number, sy: number): number | null {
    const p = this.unproject(sx, sy);
    if (!p) return null;
    const x = Math.min(this.data.width - 1, Math.floor(p.x));
    const y = Math.min(this.data.height - 1, Math.max(0, Math.floor(p.y)));
    return y * this.data.width + x;
  }

  // ───────────── Frame ─────────────

  private quad(w: number, h: number) {
    return new Geometry({
      attributes: { aPosition: [0, 0, w, 0, w, h, 0, h], aUV: [0, 0, 1, 0, 1, 1, 0, 1] },
      indexBuffer: [0, 1, 2, 0, 2, 3],
    });
  }

  private frame(dt: number) {
    if (!this.mesh) return;
    this.time += dt / 1000;
    const sw = this.app.screen.width;
    const sh = this.app.screen.height;
    const u = this.u;
    const screen = u.uScreen as Float32Array;
    if (screen[0] !== sw || screen[1] !== sh) {
      this.mesh.geometry = this.quad(sw, sh);
      screen[0] = sw;
      screen[1] = sh;
      this.labelsDirty = true;
    }
    if (this.target) {
      const k = 1 - Math.pow(0.0015, dt / 1000);
      const W = this.data.width;
      let dx = this.target.cx - this.view.cx;
      if (dx > W / 2) dx -= W;
      if (dx < -W / 2) dx += W;
      this.view.cx = (((this.view.cx + dx * k) % W) + W) % W;
      this.view.cy += (this.target.cy - this.view.cy) * k;
      this.view.zoom = Math.exp(Math.log(this.view.zoom) + (Math.log(this.target.zoom) - Math.log(this.view.zoom)) * k);
      if (Math.abs(dx) < 0.05 && Math.abs(this.target.cy - this.view.cy) < 0.05 && Math.abs(this.target.zoom - this.view.zoom) < this.view.zoom * 0.002) {
        this.view = { ...this.target };
        this.target = null;
      }
      this.labelsDirty = true;
      this.emitView();
    }
    const centre = u.uCenter as Float32Array;
    centre[0] = this.view.cx;
    centre[1] = this.view.cy;
    u.uZoom = this.view.zoom;
    u.uGlobe = this.mode === "globe" ? 1 : 0;
    u.uTime = this.time;
    this.updateSky(sw, sh);
    u.uSelTerritory = this.selection.territory;
    u.uSelProvince = this.selection.province;
    u.uSelKingdom = this.selection.kingdom;
    u.uHover = this.hover;
    const pol = u.uPolitical as number;
    u.uPolitical = pol + (this.political - pol) * Math.min(1, dt / 200);
    if (this.labelsDirty) this.layoutOverlay();
    // Royal capitals breathe.
    this.markerGfx.alpha = 1;
  }

  private setupSky() {
    const sky = this.data.sky;
    if (!sky) return;
    const hex = (c: string) => [parseInt(c.slice(1, 3), 16) / 255, parseInt(c.slice(3, 5), 16) / 255, parseInt(c.slice(5, 7), 16) / 255];
    const u = this.u;
    sky.suns.slice(0, 2).forEach((s, i) => (u[`uSunCol${i}`] as Float32Array).set(hex(s.color)));
    sky.moons.slice(0, MAX_MOONS).forEach((m, i) => (u[`uMoonCol${i}`] as Float32Array).set(hex(m.color)));
    sky.planets.slice(0, MAX_PLANETS).forEach((p, i) => (u[`uPlanetCol${i}`] as Float32Array).set(hex(p.color)));
    this.skyLayer.addChild(this.skyLines);
    const faint: TextStyleOptions = { fontFamily: "Cinzel, Georgia, serif", fontSize: 10, fill: 0x9fb2d8, letterSpacing: 2 };
    for (const c of sky.constellations) {
      const t = new Text({ text: c.name.toUpperCase(), style: faint });
      t.anchor.set(0.5, 0);
      t.alpha = 0.55;
      this.constellationNames.push(t);
      this.skyLayer.addChild(t);
    }
    const named = (kind: "sun" | "moon" | "planet", list: { name: string }[]) =>
      list.forEach((b, index) => {
        const text = new Text({ text: b.name, style: { fontFamily: "Georgia, serif", fontSize: kind === "sun" ? 12 : 10, fontStyle: "italic", fill: kind === "sun" ? 0xffe2a8 : 0xd6dcea, stroke: { color: 0x05070c, width: 3 } } });
        text.anchor.set(0.5, 0);
        text.alpha = 0.8;
        this.bodyNames.push({ text, kind, index });
        this.skyNames.addChild(text);
      });
    named("sun", sky.suns.slice(0, 2));
    named("moon", sky.moons.slice(0, MAX_MOONS));
    named("planet", sky.planets.slice(0, MAX_PLANETS));
  }

  /** Moves the heavens: Vyr turns about Solenne, the moons circle the planet, the stars twinkle. */
  private updateSky(sw: number, sh: number) {
    const sky = this.data.sky;
    const u = this.u;
    const globe = this.mode === "globe";
    this.skyLayer.visible = this.skyNames.visible = globe && !!sky;
    if (!sky || !globe) return;
    const t = this.time;
    const cx = sw / 2;
    const cy = sh / 2;
    const R = (this.view.zoom * this.data.width) / (2 * Math.PI);
    const set = (name: string, v: number[]) => (u[name] as Float32Array).set(v);

    // The twin suns, high on the left; Vyr circles Solenne.
    const s0 = sky.suns[0];
    const s1 = sky.suns[1];
    const sun0 = { x: sw * 0.1, y: sh * 0.24 };
    const a = (t / 320) * 2 * Math.PI;
    const sun1 = { x: sun0.x + Math.cos(a) * 64, y: sun0.y + Math.sin(a) * 20 };
    if (s0) set("uSun0", [sun0.x, sun0.y, s0.radius, s0.light]);
    if (s1) set("uSun1", [sun1.x, sun1.y, s1.radius, s1.light]);
    const lightFrom = (p: { x: number; y: number }) => {
      const dx = p.x - cx;
      const dy = -(p.y - cy);
      const len = Math.hypot(dx, dy) || 1;
      const v = [dx / len, dy / len, 0.85];
      const n = Math.hypot(v[0]!, v[1]!, v[2]!);
      return v.map((x) => x / n);
    };
    set("uLight0", lightFrom(sun0));
    set("uLight1", lightFrom(sun1));

    // Moons on tilted orbits, passing in front of the planet and behind it.
    const moons = sky.moons.slice(0, MAX_MOONS).map((m) => {
      const th = (m.phase * Math.PI) / 180 + (t / m.period) * 2 * Math.PI;
      const inc = (m.inclination * Math.PI) / 180;
      const x = Math.cos(th) * m.orbit;
      const y = -Math.sin(th) * Math.sin(inc) * m.orbit;
      const z = Math.sin(th) * Math.cos(inc) * m.orbit;
      const r = m.size * R * (1 + (0.08 * z) / m.orbit);
      return { x: cx + x * R, y: cy - y * R, r, z };
    });
    moons.forEach((m, i) => set(`uMoon${i}`, [m.x, m.y, m.r, m.z >= 0 ? 1 : -1]));

    const planets = sky.planets.slice(0, MAX_PLANETS).map((p) => ({ x: p.sky[0] * sw, y: p.sky[1] * sh, r: p.radius }));
    planets.forEach((p, i) => set(`uPlanet${i}`, [p.x, p.y, p.r, sky.planets[i]!.ringed ? 1 : 0]));

    // Names, hidden where the planet stands in front.
    const hidden = (x: number, y: number, behind: boolean) => behind && Math.hypot(x - cx, y - cy) < R;
    for (const b of this.bodyNames) {
      const p = b.kind === "sun" ? (b.index === 0 ? { ...sun0, r: s0?.radius ?? 0 } : { ...sun1, r: s1?.radius ?? 0 }) : b.kind === "moon" ? moons[b.index]! : planets[b.index]!;
      const behind = b.kind !== "moon" || (moons[b.index]!.z < 0);
      b.text.position.set(p.x, p.y + p.r + 3);
      b.text.visible = !hidden(p.x, p.y, behind) && p.r * 2 > 3 && p.x > -50 && p.x < sw + 50 && p.y > -20 && p.y < sh + 20;
    }

    // Constellations: drawn again only when the view's size changes; they twinkle as a whole.
    if (this.skySize.w !== sw || this.skySize.h !== sh) {
      this.skySize = { w: sw, h: sh };
      const g = this.skyLines;
      g.clear();
      sky.constellations.forEach((c, k) => {
        const pts = c.stars.map(([x, y]) => ({ x: x * sw, y: y * sh }));
        for (const [i, j] of c.lines) g.moveTo(pts[i]!.x, pts[i]!.y).lineTo(pts[j]!.x, pts[j]!.y);
        g.stroke({ width: 1, color: 0x7d93c4, alpha: 0.35 });
        for (const p of pts) g.circle(p.x, p.y, 1.8).fill({ color: 0xf4f0ff, alpha: 0.95 }).circle(p.x, p.y, 4).fill({ color: 0xb8c8ff, alpha: 0.15 });
        const low = pts.reduce((m, p) => (p.y > m.y ? p : m), pts[0]!);
        const mid = pts.reduce((s, p) => s + p.x, 0) / pts.length;
        this.constellationNames[k]!.position.set(mid, low.y + 8);
      });
    }
    this.skyLayer.alpha = 0.85 + 0.15 * Math.sin(t * 0.7);
  }

  private drawLinks(sw: number, sh: number) {
    const g = this.linkGfx;
    g.clear();
    if (!this.linksVisible) return;
    const W = this.data.width;
    for (const l of this.links) {
      const a = this.project(l.ax, l.ay);
      // Take the short way round the planet.
      let bx = l.bx;
      if (bx - l.ax > W / 2) bx -= W;
      if (l.ax - bx > W / 2) bx += W;
      const b = this.project(bx, l.by);
      if (!a || !b) continue;
      if (Math.max(a.x, b.x) < -50 || Math.min(a.x, b.x) > sw + 50 || Math.max(a.y, b.y) < -50 || Math.min(a.y, b.y) > sh + 50) continue;
      // On the flat map the two ends may wrap to opposite edges: skip rather than draw across the world.
      if (this.mode === "map" && Math.abs(a.x - b.x) > (W * this.view.zoom) / 2) continue;
      if (l.kind === "war") {
        g.moveTo(a.x, a.y).lineTo(b.x, b.y).stroke({ width: 3, color: 0xc0392b, alpha: 0.85 });
        const mx = (a.x + b.x) / 2;
        const my = (a.y + b.y) / 2;
        g.circle(mx, my, 6).fill({ color: 0x2a0d0a, alpha: 0.9 }).stroke({ width: 1.5, color: 0xe74c3c });
        g.moveTo(mx - 3, my - 3).lineTo(mx + 3, my + 3).moveTo(mx + 3, my - 3).lineTo(mx - 3, my + 3).stroke({ width: 1.5, color: 0xf5d6a0 });
      } else {
        g.moveTo(a.x, a.y).lineTo(b.x, b.y).stroke({ width: 1 + l.weight * 2.5, color: 0xe8c66a, alpha: 0.35 + l.weight * 0.4 });
      }
    }
  }

  private emitView() {
    this.callbacks.onView?.({ ...this.view, mode: this.mode });
  }

  /** Places names and settlement markers for the current view. */
  private layoutOverlay() {
    this.labelsDirty = false;
    const sw = this.app.screen.width;
    const sh = this.app.screen.height;
    const zoom = this.view.zoom;
    let used = 0;
    const taken: { x: number; y: number; w: number; h: number }[] = [];
    const place = (label: PlanetLabel) => {
      if (zoom < label.minZoom || zoom >= label.maxZoom) return;
      const p = this.project(label.x, label.y);
      if (!p || p.x < -100 || p.y < -30 || p.x > sw + 100 || p.y > sh + 30) return;
      let t = this.labelPool[used];
      if (!t) {
        t = new Text({ text: "", style: LABEL_STYLES.territory });
        t.anchor.set(0.5);
        this.labelPool.push(t);
        this.labelLayer.addChild(t);
      }
      if (t.text !== label.text) t.text = label.text;
      t.style = LABEL_STYLES[label.level];
      const box = { x: p.x - t.width / 2, y: p.y - t.height / 2, w: t.width, h: t.height };
      if (taken.some((b) => box.x < b.x + b.w && box.x + box.w > b.x && box.y < b.y + b.h && box.y + box.h > b.y)) return;
      taken.push(box);
      t.position.set(p.x, p.y);
      t.visible = true;
      used++;
    };
    // Larger names claim their space first.
    for (const level of ["continent", "kingdom", "province", "territory"] as const) {
      for (const l of this.data.labels) if (l.level === level && used < 260) place(l);
    }
    for (let i = used; i < this.labelPool.length; i++) this.labelPool[i]!.visible = false;

    this.drawLinks(sw, sh);
    const g = this.markerGfx;
    g.clear();
    for (const m of this.data.markers) {
      if (zoom < m.minZoom) continue;
      const p = this.project(m.x, m.y);
      if (!p || p.x < -10 || p.y < -10 || p.x > sw + 10 || p.y > sh + 10) continue;
      const r = m.royal ? 5 : 1.5 + m.tier * 0.6;
      // A soft shadow below each marker gives it height above the map.
      g.circle(p.x + 1.5, p.y + 2, r + 1).fill({ color: 0x000000, alpha: 0.35 });
      if (m.royal) {
        g.star(p.x, p.y, 5, r + 2, r * 0.55).fill(0xf2c14e).stroke({ width: 1, color: 0x3a2508 });
      } else {
        g.circle(p.x, p.y, r).fill(m.tier >= 5 ? 0xf3dca0 : 0xe8e0cc).stroke({ width: 1, color: 0x2a1d10 });
      }
    }
  }

  // ───────────── Input ─────────────

  private bindInput() {
    const canvas = this.app.canvas;
    const local = (e: PointerEvent | WheelEvent) => {
      const r = canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const onDown = (e: PointerEvent) => {
      const p = local(e);
      this.drag = { x: p.x, y: p.y, cx: this.view.cx, cy: this.view.cy, moved: false };
      this.target = null;
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
        // synthetic pointers
      }
    };
    const onMove = (e: PointerEvent) => {
      const p = local(e);
      if (this.drag) {
        const dx = p.x - this.drag.x;
        const dy = p.y - this.drag.y;
        if (Math.abs(dx) + Math.abs(dy) > 4) this.drag.moved = true;
        if (this.drag.moved) {
          const { width: W, height: H } = this.data;
          // On the globe a drag turns the planet; on the map it slides it.
          const scale = this.mode === "globe" ? W / (2 * Math.PI) / ((this.view.zoom * W) / (2 * Math.PI)) : 1 / this.view.zoom;
          this.view.cx = (((this.drag.cx - dx * scale) % W) + W) % W;
          this.view.cy = Math.max(0, Math.min(H, this.drag.cy - dy * scale));
          this.labelsDirty = true;
          this.emitView();
        }
        return;
      }
      const now = performance.now();
      if (now - this.lastHoverEmit < 60) return;
      this.lastHoverEmit = now;
      const cell = this.cellAt(p.x, p.y);
      this.callbacks.onHover?.(cell);
    };
    const onUp = (e: PointerEvent) => {
      const d = this.drag;
      this.drag = null;
      if (d && !d.moved) {
        const p = local(e);
        this.callbacks.onSelect?.(this.cellAt(p.x, p.y));
      }
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const p = local(e);
      const before = this.unproject(p.x, p.y);
      // At the closest view, keep scrolling in to go down to the ground there.
      if (e.deltaY < 0 && (this.target?.zoom ?? this.view.zoom) >= MAX_ZOOM * 0.999) {
        this.descendPull += -e.deltaY;
        if (this.descendPull > 240 && before) {
          this.descendPull = 0;
          const { width: W, height: H } = this.data;
          const x = Math.floor(((before.x % W) + W) % W);
          const y = Math.max(0, Math.min(H - 1, Math.floor(before.y)));
          this.callbacks.onDescend?.(y * W + x);
        }
        return;
      }
      if (e.deltaY > 0) this.descendPull = 0;
      const factor = Math.exp(-e.deltaY * 0.0015);
      const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, (this.target?.zoom ?? this.view.zoom) * factor));
      this.target = null;
      const prev = this.view.zoom;
      this.view.zoom = zoom;
      // Keep the point under the cursor in place on the map.
      if (before && this.mode === "map" && prev >= GLOBE_ZOOM) {
        const sw = this.app.screen.width;
        const sh = this.app.screen.height;
        const W = this.data.width;
        this.view.cx = (((before.x - (p.x - sw / 2) / zoom) % W) + W) % W;
        this.view.cy = Math.max(0, Math.min(this.data.height, before.y - (p.y - sh / 2) / zoom));
      } else if (before && this.mode === "map" && prev < GLOBE_ZOOM) {
        // Leaving the globe: descend onto the point that was under the cursor.
        this.view.cx = before.x;
        this.view.cy = before.y;
      }
      this.labelsDirty = true;
      this.emitView();
    };
    const onLeave = () => this.callbacks.onHover?.(null);
    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("pointerleave", onLeave);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    this.cleanup.push(() => {
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointerleave", onLeave);
      canvas.removeEventListener("wheel", onWheel);
    });
  }

  setHover(territory: number) {
    this.hover = territory;
  }

  /** The texture's own pixel buffers (Pixi may keep its own copy of the data it was given). */
  private realmBuffer(): Uint8Array {
    return ((this.realmSource as unknown as { resource?: Uint8Array })?.resource ?? this.data.realm) as Uint8Array;
  }
  private paletteBuffer(): Uint8Array {
    return ((this.paletteSource as unknown as { resource?: Uint8Array })?.resource ?? this.data.palette) as Uint8Array;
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

  /**
   * Replaces the striped ownership overlay with per-territory codes (palette row 1), e.g. to show
   * which lands are eligible; pass null to restore the real ownership states.
   */
  setStateOverlay(codes: Uint8Array | null) {
    const cells = this.territoryOfCells();
    const realm = this.realmBuffer();
    for (let i = 0; i < cells.length; i++) {
      const t = cells[i]!;
      realm[i * 4 + 2] = codes ? (t === 0xffff ? 0 : codes[t]!) : this.baseStates![i]!;
    }
    this.realmSource?.update();
  }

  /**
   * Repaints territories whose kingdom changed in the campaign's wars (`kingdom` −1: its own people),
   * with an ownership-state code (row 1 of the palette), and restores every other territory to how
   * it was generated. Call before `setRealm`, which paints the player's empire on top.
   */
  setOwners(changes: readonly { territory: number; kingdom: number; state: number }[]) {
    const cells = this.territoryOfCells();
    const realm = this.realmBuffer();
    const byTerritory = new Map(changes.map((c) => [c.territory, c]));
    for (let i = 0; i < cells.length; i++) {
      const c = byTerritory.get(cells[i]!);
      const kingdom = c ? (c.kingdom >= 0 ? c.kingdom : this.originalKingdom![i]!) : this.originalKingdom![i]!;
      const state = c ? c.state : this.originalStates![i]!;
      realm[i * 4] = kingdom;
      realm[i * 4 + 2] = this.baseStates![i] = state;
    }
    this.realmSource?.update();
  }

  /** Trade routes (gold) and wars (red) drawn between kingdoms, in planet cell coordinates. */
  setLinks(links: readonly PlanetLink[], visible = true) {
    this.links = links;
    this.linksVisible = visible;
    this.labelsDirty = true;
  }

  /** Paints territories as one realm (palette slot `slot`, row 0) in `color`, e.g. the player's empire. */
  setRealm(territories: readonly number[], slot: number, color: number, pulse = true) {
    const set = new Set(territories);
    const cells = this.territoryOfCells();
    const realm = this.realmBuffer();
    for (let i = 0; i < cells.length; i++) {
      if (!set.has(cells[i]!)) {
        // Land this realm no longer holds returns to its kingdom.
        if (realm[i * 4] === slot) {
          realm[i * 4] = this.originalKingdom![i]!;
          realm[i * 4 + 2] = this.baseStates![i] = this.originalStates![i]!;
        }
        continue;
      }
      realm[i * 4] = slot;
      // Its own lands are no longer rebellious or contested.
      realm[i * 4 + 2] = 0;
      this.baseStates![i] = 0;
    }
    if (pulse) this.u.uOwnSlot = slot;
    const p = this.paletteBuffer();
    p[slot * 4] = (color >> 16) & 255;
    p[slot * 4 + 1] = (color >> 8) & 255;
    p[slot * 4 + 2] = color & 255;
    p[slot * 4 + 3] = 255;
    this.realmSource?.update();
    this.paletteSource?.update();
  }

  /** Sets a palette colour of the state overlay (row 1). */
  setStateColor(code: number, color: number) {
    const p = this.paletteBuffer();
    const o = (256 + code) * 4;
    p[o] = (color >> 16) & 255;
    p[o + 1] = (color >> 8) & 255;
    p[o + 2] = color & 255;
    p[o + 3] = 255;
    this.paletteSource?.update();
  }
}
