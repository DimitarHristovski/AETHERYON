/**
 * Procedural 3D models for the ground view: every building, wall, unit and creature is built from
 * simple solids in code (no downloaded or generated art), shaped by its category and role and
 * dressed in its race's materials. Geometries and materials are shared between models.
 *
 * Conventions: one tile = one world unit; models stand on y = 0 with their footprint centred on the
 * origin; +x is east, +z is south (tile y).
 */
import * as THREE from "three";

// ───────────── Shared materials ─────────────

const materials = new Map<string, THREE.MeshStandardMaterial>();
/** A shared standard material (flat-shaded for a crafted, faceted look). */
export function mat(color: number, opts: { rough?: number; metal?: number; emissive?: number; flat?: boolean; transparent?: number } = {}): THREE.MeshStandardMaterial {
  const key = `${color}|${opts.rough ?? 0.85}|${opts.metal ?? 0}|${opts.emissive ?? 0}|${opts.flat ?? true}|${opts.transparent ?? 1}`;
  let m = materials.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({
      color,
      roughness: opts.rough ?? 0.85,
      metalness: opts.metal ?? 0,
      flatShading: opts.flat ?? true,
      emissive: opts.emissive ?? 0,
      emissiveIntensity: opts.emissive ? 0.9 : 0,
      transparent: (opts.transparent ?? 1) < 1,
      opacity: opts.transparent ?? 1,
    });
    materials.set(key, m);
  }
  return m;
}

const geometries = new Map<string, THREE.BufferGeometry>();
function geo<T extends THREE.BufferGeometry>(key: string, make: () => T): T {
  let g = geometries.get(key) as T | undefined;
  if (!g) geometries.set(key, (g = make()));
  return g;
}
const box = (w: number, h: number, d: number) => geo(`box${w},${h},${d}`, () => new THREE.BoxGeometry(w, h, d));
const cyl = (rt: number, rb: number, h: number, seg = 8) => geo(`cyl${rt},${rb},${h},${seg}`, () => new THREE.CylinderGeometry(rt, rb, h, seg));
const cone = (r: number, h: number, seg = 4) => geo(`cone${r},${h},${seg}`, () => new THREE.ConeGeometry(r, h, seg));
const sphere = (r: number, seg = 8) => geo(`sph${r},${seg}`, () => new THREE.SphereGeometry(r, seg, Math.max(4, seg - 2)));

function part(g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
  const mesh = new THREE.Mesh(g, m);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** A gabled (ridge) roof over a w×d rectangle. */
function gable(w: number, d: number, h: number): THREE.BufferGeometry {
  return geo(`gable${w},${d},${h}`, () => {
    const shape = new THREE.Shape();
    shape.moveTo(-w / 2 - 0.08, 0);
    shape.lineTo(w / 2 + 0.08, 0);
    shape.lineTo(0, h);
    shape.closePath();
    const g = new THREE.ExtrudeGeometry(shape, { depth: d + 0.16, bevelEnabled: false });
    g.translate(0, 0, -(d + 0.16) / 2);
    return g;
  });
}

// ───────────── Race materials ─────────────

/** Walls, trim and roofs in each race's style. */
const RACE_STYLE: Record<string, { wall: number; trim: number; roof: number }> = {
  humans: { wall: 0xd9cdb0, trim: 0x6b4a2e, roof: 0x8e3b2e },
  elves: { wall: 0xe8eee4, trim: 0x8aa07a, roof: 0x3f7a6a },
  dwarves: { wall: 0x8c877e, trim: 0x4a4540, roof: 0x3a4048 },
  orcs: { wall: 0x7a5a3e, trim: 0x4a2e1e, roof: 0x8a3a24 },
  trolls: { wall: 0x6e7458, trim: 0x46402e, roof: 0x4e5a34 },
  goblins: { wall: 0x8a7a52, trim: 0x5a4628, roof: 0x7a6a2e },
  beastfolk: { wall: 0xb08a5a, trim: 0x6a4a2a, roof: 0xc2a25a },
  dragonkin: { wall: 0x3a3236, trim: 0x8a2a1e, roof: 0xa83a22 },
  undead: { wall: 0xb8b2a6, trim: 0x4a4458, roof: 0x3e3850 },
  demons: { wall: 0x2e2228, trim: 0x8a1e1e, roof: 0x5a1414 },
  abyssals: { wall: 0x2e4a50, trim: 0x1e2e3a, roof: 0x2a6a6e },
  celestials: { wall: 0xf2efe6, trim: 0xc9a227, roof: 0xe2c86a },
};
export const styleOf = (race: string | undefined) => RACE_STYLE[race ?? "humans"] ?? RACE_STYLE.humans!;

// ───────────── Buildings ─────────────

export type BuildingSpec = { id: string; category: string; w: number; h: number; race?: string; color: number; wall?: boolean; gate?: boolean; tier: number };

/** A building model, footprint centred on the origin. `color` is the owner's banner colour. */
export function buildingModel(b: BuildingSpec): THREE.Group {
  const g = new THREE.Group();
  const st = styleOf(b.race);
  const wallM = mat(st.wall);
  const trimM = mat(st.trim);
  const roofM = mat(st.roof);
  const banner = mat(b.color, { rough: 0.6 });
  const { w, h } = b;
  const scale = 1 + b.tier * 0.12;
  const id = b.id;
  const add = (m: THREE.Object3D) => (g.add(m), m);

  if (b.gate) {
    // An arched gate: two pillars and a lintel, with the owner's banner.
    add(part(box(0.32, 1.7, 0.7), wallM, -0.36, 0.85, 0));
    add(part(box(0.32, 1.7, 0.7), wallM, 0.36, 0.85, 0));
    add(part(box(1.04, 0.36, 0.76), trimM, 0, 1.78, 0));
    add(part(box(0.5, 0.5, 0.06), banner, 0, 1.3, 0.4));
    return g;
  }
  if (id.includes("tower") || id === "watchtower") {
    const r = Math.min(w, h) * 0.38;
    add(part(cyl(r, r * 1.12, 2.6 * scale, 10), wallM, 0, 1.3 * scale, 0));
    add(part(cyl(r * 1.25, r * 1.25, 0.25, 10), trimM, 0, 2.6 * scale + 0.12, 0));
    add(part(cone(r * 1.35, 1.1, 10), roofM, 0, 2.6 * scale + 0.8, 0));
    add(part(box(0.04, 0.5, 0.04), trimM, 0, 2.6 * scale + 1.55, 0));
    add(part(box(0.32, 0.2, 0.02), banner, 0.17, 2.6 * scale + 1.7, 0));
    return g;
  }
  switch (b.category) {
    case "agricultural": {
      // Fields in rows with a small barn in a corner.
      const field = new THREE.Mesh(box(w * 0.96, 0.06, h * 0.96), mat(0x8a6a3a));
      field.position.y = 0.03;
      field.receiveShadow = true;
      add(field);
      const rowM = mat(0x7fa64a);
      for (let i = 0; i < Math.floor(h * 2); i++) add(part(box(w * 0.86, 0.14, 0.16), rowM, 0, 0.12, -h / 2 + 0.3 + i * 0.5));
      add(part(box(0.9, 0.7, 0.8), wallM, w / 2 - 0.6, 0.35, -h / 2 + 0.55));
      add(part(gable(0.9, 0.8, 0.45), roofM, w / 2 - 0.6, 0.7, -h / 2 + 0.55));
      return g;
    }
    case "infrastructure": {
      add(part(cyl(0.38, 0.42, 0.5, 10), mat(0x8a857c), 0, 0.25, 0));
      add(part(cyl(0.3, 0.3, 0.06, 10), mat(0x2f5f86, { rough: 0.2 }), 0, 0.48, 0));
      add(part(box(0.06, 0.8, 0.06), trimM, -0.3, 0.8, 0));
      add(part(box(0.06, 0.8, 0.06), trimM, 0.3, 0.8, 0));
      add(part(gable(0.8, 0.5, 0.3), roofM, 0, 1.2, 0));
      return g;
    }
    case "economic": {
      if (id.includes("market")) {
        // Stalls with coloured awnings around a square.
        const awnings = [0xc0392b, 0x2f6fb3, 0xc9a227, 0x3a8a3a];
        for (let i = 0; i < 4; i++) {
          const a = (i / 4) * Math.PI * 2;
          const x = Math.cos(a) * w * 0.28;
          const z = Math.sin(a) * h * 0.28;
          add(part(box(0.7, 0.45, 0.5), trimM, x, 0.22, z));
          add(part(box(0.86, 0.06, 0.66), mat(awnings[i]!), x, 0.72, z));
        }
        add(part(cyl(0.12, 0.12, 1.4, 6), trimM, 0, 0.7, 0));
        add(part(box(0.5, 0.3, 0.02), banner, 0.26, 1.25, 0));
        return g;
      }
      // Smithy: stone forge with a chimney that glows.
      add(part(box(w * 0.8, 0.9, h * 0.7), wallM, 0, 0.45, 0));
      add(part(gable(w * 0.8, h * 0.7, 0.55), roofM, 0, 0.9, 0));
      add(part(box(0.35, 1.3, 0.35), mat(0x5a5550), w * 0.25, 1.0, -h * 0.15));
      add(part(box(0.2, 0.1, 0.2), mat(0xff7a2a, { emissive: 0xff5a1a }), w * 0.25, 1.68, -h * 0.15));
      return g;
    }
    case "religious": {
      // A long nave with a dome and a spire.
      add(part(box(w * 0.55, 1.4 * scale, h * 0.9), wallM, 0, 0.7 * scale, 0));
      add(part(gable(w * 0.55, h * 0.9, 0.7), roofM, 0, 1.4 * scale, 0));
      const dome = part(sphere(w * 0.3, 12), mat(st.roof, { metal: 0.3, rough: 0.5 }), 0, 1.4 * scale + 0.4, -h * 0.25);
      dome.scale.y = 0.8;
      add(dome);
      add(part(cyl(0.16, 0.22, 2.2 * scale, 6), wallM, 0, 1.1 * scale, h * 0.38));
      add(part(cone(0.3, 0.9, 6), roofM, 0, 2.2 * scale + 0.45, h * 0.38));
      return g;
    }
    case "magical": {
      add(part(cyl(0.45, 0.6, 3.2 * scale, 8), mat(0x6a5a8a), 0, 1.6 * scale, 0));
      add(part(cone(0.7, 1.4, 8), mat(0x4a2e7a, { metal: 0.2 }), 0, 3.2 * scale + 0.7, 0));
      add(part(sphere(0.16, 8), mat(0xc8a8ff, { emissive: 0x9b7bd8 }), 0, 3.2 * scale + 1.55, 0));
      return g;
    }
    case "military": {
      add(part(box(w * 0.9, 1.0 * scale, h * 0.75), wallM, 0, 0.5 * scale, 0));
      add(part(gable(w * 0.9, h * 0.75, 0.5), roofM, 0, 1.0 * scale, 0));
      add(part(box(0.05, 1.2, 0.05), trimM, w * 0.4, 1.6 * scale, h * 0.4));
      add(part(box(0.45, 0.3, 0.02), banner, w * 0.4 + 0.24, 2.0 * scale, h * 0.4));
      if (id.includes("archery")) for (let i = -1; i <= 1; i++) add(part(cyl(0.22, 0.22, 0.06, 12), mat(0xd8c690), i * 0.7, 0.5, -h * 0.45));
      return g;
    }
    case "resource": {
      if (id.includes("lumber")) {
        add(part(box(1.2, 0.8, 1.0), trimM, -w * 0.2, 0.4, 0));
        add(part(gable(1.2, 1.0, 0.45), roofM, -w * 0.2, 0.8, 0));
        const log = mat(0x7a5432);
        for (let i = 0; i < 3; i++) {
          const l = part(cyl(0.12, 0.12, 1.2, 6), log, w * 0.25, 0.12 + i * 0.22, -0.3 + i * 0.2);
          l.rotation.z = Math.PI / 2;
          add(l);
        }
        return g;
      }
      if (id.includes("quarry") || id.includes("mine")) {
        add(part(box(w * 0.8, 0.2, h * 0.8), mat(0x4a4440), 0, 0.1, 0));
        add(part(box(0.9, 0.9, 0.9), mat(0x9a948a), -w * 0.2, 0.45, h * 0.15));
        const frame = mat(0x5a3e24);
        add(part(box(0.08, 1.5, 0.08), frame, w * 0.25, 0.75, -h * 0.25));
        add(part(box(0.08, 1.5, 0.08), frame, w * 0.25 + 0.6, 0.75, -h * 0.25));
        add(part(box(0.76, 0.08, 0.08), frame, w * 0.25 + 0.3, 1.5, -h * 0.25));
        if (id.includes("mine")) add(part(box(0.5, 0.5, 0.05), mat(0x1a1612), 0, 0.3, -h * 0.4));
        return g;
      }
      // Storehouse.
      add(part(box(w * 0.85, 1.0, h * 0.8), trimM, 0, 0.5, 0));
      add(part(gable(w * 0.85, h * 0.8, 0.55), roofM, 0, 1.0, 0));
      for (let i = 0; i < 3; i++) add(part(cyl(0.16, 0.16, 0.34, 8), mat(0x8a6a3a), -w * 0.3 + i * 0.35, 0.17, h * 0.48));
      return g;
    }
    case "government": {
      // A hall with a keep tower and banners.
      add(part(box(w * 0.85, 1.4 * scale, h * 0.6), wallM, 0, 0.7 * scale, h * 0.12));
      add(part(gable(w * 0.85, h * 0.6, 0.8), roofM, 0, 1.4 * scale, h * 0.12));
      const tw = Math.min(w, h) * 0.32;
      add(part(box(tw, 2.8 * scale, tw), wallM, -w * 0.22, 1.4 * scale, -h * 0.22));
      for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) add(part(box(tw * 0.28, 0.3, tw * 0.28), wallM, -w * 0.22 + (dx * tw) / 2.6, 2.8 * scale + 0.15, -h * 0.22 + (dz * tw) / 2.6));
      add(part(box(0.05, 1.2, 0.05), trimM, -w * 0.22, 3.4 * scale, -h * 0.22));
      add(part(box(0.6, 0.38, 0.02), banner, -w * 0.22 + 0.32, 3.8 * scale, -h * 0.22));
      return g;
    }
    default: {
      // Houses and anything else: walls, beams and a ridge roof.
      const hw = w * 0.78;
      const hd = h * 0.7;
      add(part(box(hw, 0.85 * scale, hd), wallM, 0, 0.42 * scale, 0));
      add(part(box(hw + 0.04, 0.08, hd + 0.04), trimM, 0, 0.85 * scale, 0));
      add(part(gable(hw, hd, 0.6), roofM, 0, 0.85 * scale, 0));
      add(part(box(0.18, 0.4, 0.18), mat(0x6a6460), hw * 0.28, 0.85 * scale + 0.45, 0));
      add(part(box(0.22, 0.4, 0.02), mat(0x3a2a1a), 0, 0.2, hd / 2 + 0.01));
      return g;
    }
  }
}

/** A wall tile, joined towards its wall neighbours (bit 1 east, 2 south, 4 west, 8 north). */
export function wallModel(race: string | undefined, mask: number, stone: boolean): THREE.Group {
  const g = new THREE.Group();
  const st = styleOf(race);
  const m = stone ? mat(st.wall) : mat(0x7a5432);
  const height = stone ? 1.5 : 1.25;
  const thick = stone ? 0.5 : 0.3;
  g.add(part(box(thick + 0.08, height + 0.1, thick + 0.08), m, 0, (height + 0.1) / 2, 0));
  const arms: [number, number, number][] = [
    [1, 0.25, 0],
    [2, 0, 0.25],
    [4, -0.25, 0],
    [8, 0, -0.25],
  ];
  for (const [bit, x, z] of arms) {
    if (!(mask & bit)) continue;
    g.add(part(x !== 0 ? box(0.5, height, thick) : box(thick, height, 0.5), m, x, height / 2, z));
  }
  if (stone) for (let i = 0; i < 2; i++) g.add(part(box(0.14, 0.2, thick + 0.04), m, i ? 0.18 : -0.18, height + 0.1, 0));
  else for (let i = 0; i < 3; i++) g.add(part(cone(0.07, 0.25, 5), m, -0.14 + i * 0.14, height + 0.12, 0));
  return g;
}

/** Scaffolding over a building under construction (shown with the model rising from the ground). */
export function scaffold(w: number, h: number): THREE.Group {
  const g = new THREE.Group();
  const m = mat(0xa07a4a);
  for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) g.add(part(box(0.06, 1.6, 0.06), m, (x * w) / 2.2, 0.8, (z * h) / 2.2));
  g.add(part(box(w * 0.92, 0.05, 0.06), m, 0, 0.8, -h / 2.2));
  g.add(part(box(w * 0.92, 0.05, 0.06), m, 0, 0.8, h / 2.2));
  return g;
}

// ───────────── Units ─────────────

export type UnitRig = { root: THREE.Group; legs: THREE.Object3D[]; arm?: THREE.Object3D; body: THREE.Object3D; height: number };

const RACE_SIZE: Record<string, number> = { trolls: 1.35, orcs: 1.15, goblins: 0.78, dwarves: 0.85, dragonkin: 1.2, celestials: 1.1, demons: 1.15, elves: 1.05 };
const SKIN: Record<string, number> = { humans: 0xe0b08a, elves: 0xf0d6c0, dwarves: 0xd29a7a, orcs: 0x6a8a3a, trolls: 0x5a7a6a, goblins: 0x8aa04a, beastfolk: 0xa07a4a, dragonkin: 0xa04a2a, undead: 0xc8c2b0, demons: 0x9a2a2a, abyssals: 0x3a6a7a, celestials: 0xf6ead0 };

/** A soldier, worker or rider: a small figure in the owner's colours with its weapon or tools. */
export function unitModel(tags: string[], race: string | undefined, color: number): UnitRig {
  const root = new THREE.Group();
  const s = RACE_SIZE[race ?? ""] ?? 1;
  const tunic = mat(color, { rough: 0.7 });
  const skin = mat(SKIN[race ?? "humans"] ?? SKIN.humans!);
  const steel = mat(0xb8bcc4, { metal: 0.7, rough: 0.35 });
  const wood = mat(0x7a5432);
  if (tags.includes("siege")) {
    // A ram or catapult on wheels.
    const body = part(box(0.9, 0.35, 0.5), wood, 0, 0.45, 0);
    root.add(body);
    for (const [x, z] of [[-0.3, -0.28], [0.3, -0.28], [-0.3, 0.28], [0.3, 0.28]] as const) {
      const wheel = part(cyl(0.18, 0.18, 0.08, 10), wood, x, 0.18, z);
      wheel.rotation.x = Math.PI / 2;
      root.add(wheel);
    }
    const arm = part(box(0.08, 0.08, 0.9), wood, 0, 0.75, 0);
    arm.rotation.x = -0.6;
    root.add(arm);
    return { root, legs: [], arm, body, height: 1 };
  }
  const mounted = tags.includes("cavalry");
  const legs: THREE.Object3D[] = [];
  let y0 = 0;
  if (mounted) {
    const horse = mat(0x6a4a32);
    root.add(part(box(0.32, 0.32, 0.8), horse, 0, 0.55, 0));
    root.add(part(box(0.18, 0.34, 0.22), horse, 0, 0.78, 0.42));
    for (const [x, z] of [[-0.11, -0.3], [0.11, -0.3], [-0.11, 0.3], [0.11, 0.3]] as const) {
      const leg = new THREE.Group();
      leg.position.set(x, 0.42, z);
      leg.add(part(box(0.08, 0.42, 0.08), horse, 0, -0.21, 0));
      root.add(leg);
      legs.push(leg);
    }
    y0 = 0.55;
  } else
    for (const x of [-0.07, 0.07]) {
      const leg = new THREE.Group();
      leg.position.set(x * s, 0.36 * s, 0);
      leg.add(part(box(0.09 * s, 0.36 * s, 0.1 * s), mat(0x4a3a2a), 0, -0.18 * s, 0));
      root.add(leg);
      legs.push(leg);
    }
  const torsoY = y0 + (mounted ? 0.25 : 0.52 * s);
  const body = part(box(0.28 * s, 0.34 * s, 0.18 * s), tunic, 0, torsoY, 0);
  root.add(body);
  if (tags.includes("armored")) root.add(part(box(0.3 * s, 0.2 * s, 0.2 * s), steel, 0, torsoY + 0.07 * s, 0));
  root.add(part(sphere(0.1 * s, 8), skin, 0, torsoY + 0.27 * s, 0));
  if (tags.includes("armored") || tags.includes("elite")) root.add(part(cone(0.11 * s, 0.16 * s, 8), steel, 0, torsoY + 0.38 * s, 0));
  const arm = new THREE.Group();
  arm.position.set(0.18 * s, torsoY + 0.1 * s, 0);
  arm.add(part(box(0.07 * s, 0.28 * s, 0.07 * s), tunic, 0, -0.12 * s, 0));
  // What it carries.
  if (tags.includes("ranged") && !tags.includes("caster")) {
    const bow = part(geo("bow", () => new THREE.TorusGeometry(0.2, 0.015, 4, 12, Math.PI)), wood, 0.04, -0.15 * s, 0.05);
    bow.rotation.z = Math.PI / 2;
    arm.add(bow);
  } else if (tags.includes("caster")) {
    arm.add(part(box(0.03, 0.6 * s, 0.03), wood, 0, -0.05 * s, 0.06));
    arm.add(part(sphere(0.05, 6), mat(0xc8a8ff, { emissive: 0x9b7bd8 }), 0, 0.27 * s, 0.06));
  } else if (tags.includes("civilian")) {
    arm.add(part(box(0.03, 0.4 * s, 0.03), wood, 0, -0.2 * s, 0.06));
    arm.add(part(box(0.14, 0.05, 0.04), steel, 0.04, -0.38 * s, 0.06));
  } else if (mounted || tags.includes("infantry")) {
    arm.add(part(box(0.025, mounted ? 0.9 : 0.5 * s, 0.025), mounted ? wood : steel, 0, mounted ? 0.1 : -0.2 * s, 0.06));
    if (!mounted) root.add(part(box(0.04, 0.26 * s, 0.2 * s), mat(color, { rough: 0.5, metal: 0.2 }), -0.18 * s, torsoY, 0.02));
  }
  root.add(arm);
  if (tags.includes("flying")) {
    const wingM = mat(0xe8e2d0);
    for (const sx of [-1, 1]) {
      const wing = part(box(0.6, 0.03, 0.3), wingM, sx * 0.4, torsoY + 0.15, 0);
      root.add(wing);
      legs.push(wing);
    }
  }
  return { root, legs, arm, body, height: torsoY + 0.45 * s };
}

// ───────────── Creatures ─────────────

const SIZE: Record<string, number> = { small: 0.45, medium: 0.8, large: 1.3, huge: 2.2 };
/** A colour for a creature from its name (fur, scales, feathers…), stable per species. */
function creatureColor(name: string, tags: string[]): number {
  if (tags.includes("undead")) return 0xc8c2b0;
  const palette = [0x8a6a4a, 0x6a5a4a, 0xa08a6a, 0x5a4a3a, 0x9a7a5a, 0x7a7a6a, 0xb0a080, 0x4a4a52, 0x8a5a3a, 0xd8d0c0];
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  if (/frost|snow|ice|white/i.test(name)) return 0xe6ecef;
  if (/fire|ember|lava|ash/i.test(name)) return 0x9a3a22;
  if (/shadow|night|void|black/i.test(name)) return 0x2e2a36;
  if (/gold|sun/i.test(name)) return 0xc9a24a;
  return palette[h % palette.length]!;
}

export type CreatureRig = { root: THREE.Group; legs: THREE.Object3D[]; flying: boolean; height: number };

/** A beast: four legs, a body, a head and a tail; or a bird with beating wings. */
export function creatureModel(def: { name: string; size: string; movement: string; tags: string[] }): CreatureRig {
  const root = new THREE.Group();
  const s = SIZE[def.size] ?? 0.8;
  const coat = mat(creatureColor(def.name, def.tags), { rough: 0.95 });
  const dark = mat(0x2a2420);
  const legs: THREE.Object3D[] = [];
  if (def.movement === "flying") {
    const body = part(sphere(0.18 * s, 8), coat, 0, 0, 0);
    body.scale.set(1, 0.8, 1.6);
    root.add(body);
    root.add(part(sphere(0.1 * s, 6), coat, 0, 0.06 * s, 0.3 * s));
    root.add(part(cone(0.04 * s, 0.12 * s, 4), mat(0xc9a24a), 0, 0.05 * s, 0.42 * s)).rotation.x = Math.PI / 2;
    for (const sx of [-1, 1]) {
      const wing = new THREE.Group();
      wing.position.set(sx * 0.12 * s, 0.04, 0);
      wing.add(part(box(0.55 * s, 0.03, 0.25 * s), coat, sx * 0.28 * s, 0, 0));
      root.add(wing);
      legs.push(wing);
    }
    return { root, legs, flying: true, height: 0.4 * s };
  }
  const legH = 0.32 * s;
  const body = part(sphere(0.25 * s, 8), coat, 0, legH + 0.18 * s, 0);
  body.scale.set(0.9, 0.85, 1.7);
  root.add(body);
  const head = part(sphere(0.16 * s, 8), coat, 0, legH + 0.32 * s, 0.46 * s);
  head.scale.z = 1.3;
  root.add(head);
  root.add(part(sphere(0.03 * s, 4), dark, 0.07 * s, legH + 0.38 * s, 0.58 * s));
  root.add(part(sphere(0.03 * s, 4), dark, -0.07 * s, legH + 0.38 * s, 0.58 * s));
  if (/stag|deer|elk|caribou|ox|ram|goat|bull|horn/i.test(def.name)) {
    for (const sx of [-1, 1]) {
      const horn = part(cone(0.03 * s, 0.3 * s, 4), mat(0xd8cbb0), sx * 0.08 * s, legH + 0.5 * s, 0.42 * s);
      horn.rotation.z = -sx * 0.4;
      root.add(horn);
    }
  }
  const tail = part(cone(0.05 * s, 0.3 * s, 4), coat, 0, legH + 0.2 * s, -0.48 * s);
  tail.rotation.x = -2.2;
  root.add(tail);
  for (const [x, z] of [[-0.12, -0.25], [0.12, -0.25], [-0.12, 0.25], [0.12, 0.25]] as const) {
    const leg = new THREE.Group();
    leg.position.set(x * s, legH, z * s);
    leg.add(part(box(0.08 * s, legH, 0.08 * s), coat, 0, -legH / 2, 0));
    root.add(leg);
    legs.push(leg);
  }
  return { root, legs, flying: false, height: legH + 0.5 * s };
}

// ───────────── Scenery ─────────────

/** Instanced scenery geometry: a conifer, a broadleaf tree, a rock and a crystal. */
export const scenery = {
  trunk: () => cyl(0.06, 0.09, 0.5, 5),
  conifer: () => cone(0.38, 1.1, 6),
  crown: () => sphere(0.38, 7),
  rock: () => geo("rock", () => new THREE.DodecahedronGeometry(0.32, 0)),
  crystal: () => geo("crystal", () => new THREE.OctahedronGeometry(0.22, 0)),
  bush: () => sphere(0.18, 5),
};
