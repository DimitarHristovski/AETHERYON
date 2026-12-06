import { Rng } from "@aetheryon/game-engine";
import { DepositId, isWalkable, terrainDef, TerrainId, TileMap } from "@aetheryon/terrain-engine";
import { ValueNoise } from "./noise";

export const MAP_SIZES = { outpost: 32, village: 64, town: 128, city: 256, region: 512 } as const;
export type MapSizeKey = keyof typeof MAP_SIZES;
export type Climate = "temperate" | "cold" | "arid" | "tropical" | "volcanic";
export type Abundance = "scarce" | "normal" | "rich";

export type MapConfig = {
  seed: string;
  size: number;
  climate: Climate;
  abundance: Abundance;
  /** Number of start positions (player + opponents). */
  players: number;
  /** Footprint of the starting Town Hall, in tiles. */
  startFootprint: number;
  /**
   * The world map's biomes at this place, as settlement terrains with their shares (e.g. a snowfield
   * with some forest): the land is covered in them, so the ground matches the world it lies in.
   * Without it the land follows the climate alone.
   */
  biomes?: MapBiome[];
};

/** A world biome as played at settlement scale: its terrain key (snow, forest, desert…) and share of the land. */
export type MapBiome = { terrain: string; share: number };

export type StartPosition = { x: number; y: number; player: number };

export type GeneratedMap = {
  map: TileMap;
  starts: StartPosition[];
  config: MapConfig;
  /** Seed actually used (a derived seed if the first attempt could not be validated). */
  effectiveSeed: string;
};

export class MapGenerationError extends Error {
  override name = "MapGenerationError";
}

const CLIMATE: Record<Climate, { temp: number; moist: number }> = {
  temperate: { temp: 0, moist: 0 },
  cold: { temp: -0.35, moist: 0.05 },
  arid: { temp: 0.25, moist: -0.3 },
  tropical: { temp: 0.3, moist: 0.25 },
  volcanic: { temp: 0.2, moist: -0.15 },
};

const ABUNDANCE: Record<Abundance, number> = { scarce: 0.6, normal: 1, rich: 1.5 };

/** Resource guarantees within START_RADIUS of every start (before abundance scaling). */
export const START_RADIUS = 12;
export const START_MINIMUMS = { wood: 24, stone: 6, iron: 3, fertile: 30 } as const;

export const DEFAULT_CONFIG: MapConfig = {
  seed: "aetheryon",
  size: MAP_SIZES.town,
  climate: "temperate",
  abundance: "normal",
  players: 2,
  startFootprint: 4,
};

export function generateMap(partial: Partial<MapConfig> = {}): GeneratedMap {
  const config: MapConfig = { ...DEFAULT_CONFIG, ...partial };
  if (config.size < 32 || config.size > 1024) throw new RangeError("size must be 32–1024");
  if (config.players < 1 || config.players > 8) throw new RangeError("players must be 1–8");
  for (let attempt = 0; attempt < 12; attempt++) {
    const seed = attempt === 0 ? config.seed : `${config.seed}#${attempt}`;
    const result = tryGenerate(config, seed);
    if (result) return { ...result, config, effectiveSeed: seed };
  }
  throw new MapGenerationError(`could not generate a valid map for seed "${config.seed}"`);
}

function tryGenerate(cfg: MapConfig, seed: string) {
  const n = cfg.size;
  const map = new TileMap(n, n);
  const rng = new Rng(seed);
  const elevN = new ValueNoise(rng.nextUint32());
  const moistN = new ValueNoise(rng.nextUint32());
  const tempN = new ValueNoise(rng.nextUint32());
  const magicN = new ValueNoise(rng.nextUint32());
  const detailN = new ValueNoise(rng.nextUint32());
  // Drawn only when biomes are given, so maps without them stay as they always were.
  const biomeN = cfg.biomes?.length ? new ValueNoise(rng.nextUint32()) : null;
  const cover = biomeN ? coverOf(cfg.biomes!) : null;
  const climate = CLIMATE[cfg.climate];
  // Feature scale: about 24 tiles per base noise cell regardless of map size.
  const s = 1 / 24;

  const elev = new Float32Array(n * n);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const i = y * n + x;
      // Gentle edge falloff gives coasts at map edges without making an island every time.
      const dx = Math.min(x, n - 1 - x) / n;
      const dy = Math.min(y, n - 1 - y) / n;
      const edge = Math.min(1, Math.min(dx, dy) * 12);
      const e = elevN.fbm(x * s, y * s, 5) * 0.85 + 0.15 * edge;
      elev[i] = e;
      const moisture = clamp01(moistN.fbm(x * s * 1.3, y * s * 1.3, 4) + climate.moist);
      const temperature = clamp01(tempN.fbm(x * s * 0.5, y * s * 0.5, 3) + climate.temp - Math.max(0, e - 0.6) * 0.8);
      const magic = magicN.fbm(x * s * 2, y * s * 2, 3);

      map.elevation[i] = Math.round((e - 0.3) * 3000);
      map.magic[i] = Math.round(clamp01((magic - 0.45) * 2.2) * 100);
      map.terrain[i] = classify(e, moisture, temperature, magic, cfg.climate);
      if (cover && OPEN_LAND.has(map.terrain[i]!)) map.terrain[i] = cover(biomeN!.fbm(x * s * 0.6, y * s * 0.6, 3), e, moisture, magic, map.terrain[i]!);
      if (map.terrain[i] === TerrainId.forest && detailN.sample(x * 0.7, y * 0.7) > 0.86) {
        map.terrain[i] = cover ? openGround(cfg) : TerrainId.grassland!; // natural clearings
      }
    }
  }

  carveRivers(map, elev, rng.fork("rivers"));
  computeWater(map);
  computeFertility(map, moistN, s);
  placeDeposits(map, rng.fork("deposits"), ABUNDANCE[cfg.abundance]);

  const starts = chooseStarts(map, cfg, rng.fork("starts"));
  if (!starts) return null;
  for (const st of starts) prepareStart(map, st, cfg, rng.fork(`start-${st.player}`));
  if (validateMap(map, starts, cfg).length > 0) return null;
  return { map, starts };
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

function classify(e: number, m: number, t: number, magic: number, climate: Climate): number {
  if (e < 0.25) return TerrainId.ocean!;
  if (e < 0.3) return t < 0.18 ? TerrainId.ice! : TerrainId.lake!;
  if (e < 0.325) return t < 0.2 ? TerrainId.snow! : TerrainId.beach!;
  if (e > 0.78) return climate === "volcanic" && t > 0.45 ? TerrainId.volcanic! : TerrainId.mountains!;
  if (e > 0.66) return t < 0.15 ? TerrainId.snow! : TerrainId.hills!;
  if (t < 0.18) return m > 0.7 ? TerrainId.ice! : TerrainId.snow!;
  if (climate === "volcanic" && m < 0.35 && t > 0.5) return TerrainId.ashlands!;
  if (t > 0.72 && m < 0.32) return TerrainId.desert!;
  if (t > 0.66 && m > 0.62) return TerrainId.jungle!;
  if (m > 0.72 && e < 0.42) return TerrainId.swamp!;
  if (m > 0.52) return magic > 0.8 ? TerrainId["enchanted-forest"]! : TerrainId.forest!;
  return TerrainId.grassland!;
}

/** Land cover the biomes may replace: not water, shores, high hills or mountains (the relief stays). */
const OPEN_LAND = new Set(["grassland", "forest", "swamp", "jungle", "desert", "snow", "enchanted-forest", "ashlands"].map((k) => TerrainId[k]!));

/** The terrain a start is cleared to and its fields are found on: the biome's open ground. */
export function openGround(cfg: Pick<MapConfig, "biomes">): number {
  const main = cfg.biomes?.length ? [...cfg.biomes].sort((a, b) => b.share - a.share)[0]!.terrain : "grassland";
  if (main === "snow" || main === "desert" || main === "ashlands") return TerrainId[main]!;
  if (main === "volcanic") return TerrainId.ashlands!;
  return TerrainId.grassland!;
}

/**
 * Covers open land with the world's biomes: a slow noise field picks the biome at each place (each
 * taking its share of the land), and the biome decides the cover from moisture, height and magic.
 */
function coverOf(biomes: MapBiome[]) {
  const total = biomes.reduce((a, b) => a + Math.max(0, b.share), 0) || 1;
  let acc = 0;
  const bands = biomes.map((b) => ({ terrain: b.terrain, upTo: (acc += Math.max(0, b.share) / total) }));
  const id = (k: string) => TerrainId[k]!;
  return (field: number, e: number, m: number, magic: number, natural: number): number => {
    // fbm clusters around one half; spread it so the shares come out about right.
    const u = clamp01((field - 0.5) * 2.6 + 0.5);
    const terrain = (bands.find((b) => u <= b.upTo) ?? bands[bands.length - 1]!).terrain;
    switch (terrain) {
      case "forest":
        return m > 0.36 ? (magic > 0.86 ? id("enchanted-forest") : id("forest")) : id("grassland");
      case "enchanted-forest":
        return m > 0.38 ? id("enchanted-forest") : id("grassland");
      case "snow":
        return m > 0.8 ? id("ice") : m > 0.6 ? id("forest") : id("snow");
      case "desert":
        return m > 0.78 ? id("grassland") : id("desert");
      case "jungle":
        return m > 0.74 ? id("swamp") : m > 0.38 ? id("jungle") : id("grassland");
      case "swamp":
        return m > 0.5 ? id("swamp") : m > 0.42 ? id("forest") : id("grassland");
      case "hills":
        return e > 0.47 ? id("hills") : natural;
      case "mountains":
        return e > 0.6 ? id("mountains") : e > 0.44 ? id("hills") : natural;
      case "volcanic":
        return e > 0.62 ? id("volcanic") : id("ashlands");
      case "ashlands":
        return m > 0.72 ? id("grassland") : id("ashlands");
      default:
        return natural;
    }
  };
}

/** Rivers flow downhill from highland springs to standing water by steepest descent. */
function carveRivers(map: TileMap, elev: Float32Array, rng: Rng) {
  const n = map.width;
  const count = Math.max(1, Math.round((n * n) / 9000));
  for (let r = 0; r < count; r++) {
    let x = 0;
    let y = 0;
    let found = false;
    for (let tries = 0; tries < 200 && !found; tries++) {
      x = rng.int(2, n - 3);
      y = rng.int(2, n - 3);
      const t = map.terrain[map.idx(x, y)];
      found = t === TerrainId.hills && elev[map.idx(x, y)]! > 0.68;
    }
    if (!found) continue;
    for (let steps = 0; steps < n * 2; steps++) {
      const i = map.idx(x, y);
      if (terrainDef(map.terrain[i]!).water && map.terrain[i] !== TerrainId.river) break;
      map.terrain[i] = TerrainId.river!;
      let best = -1;
      let bestE = elev[i]! + 0.002; // allow tiny climbs over noise ripples
      for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]] as const) {
        const nx = x + dx;
        const ny = y + dy;
        if (!map.inBounds(nx, ny)) continue;
        const j = map.idx(nx, ny);
        if (map.terrain[j] === TerrainId.river) continue;
        if (elev[j]! < bestE) {
          bestE = elev[j]!;
          best = j;
        }
      }
      if (best < 0) break;
      elev[best] = Math.min(elev[best]!, elev[i]! - 0.0005);
      x = best % n;
      y = (best / n) | 0;
    }
  }
}

/** Water availability falls off with distance to any water tile (multi-source BFS). */
function computeWater(map: TileMap) {
  const dist = bfsDistance(map, (i) => terrainDef(map.terrain[i]!).water);
  for (let i = 0; i < map.size; i++) map.water[i] = Math.max(0, 100 - dist[i]! * 8);
}

function computeFertility(map: TileMap, moistN: ValueNoise, s: number) {
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      const i = map.idx(x, y);
      const d = terrainDef(map.terrain[i]!);
      const moist = moistN.fbm(x * s * 1.3, y * s * 1.3, 4);
      const f = d.baseFertility * (0.6 + moist * 0.6) + map.water[i]! * 0.15;
      map.fertility[i] = Math.max(0, Math.min(100, Math.round(d.baseFertility === 0 ? 0 : f)));
    }
  }
}

function placeDeposits(map: TileMap, rng: Rng, mult: number) {
  const chance = (p: number) => rng.next() < p * mult;
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      const i = map.idx(x, y);
      const t = map.terrain[i]!;
      const nearMountain = neighbours8(map, x, y).some((j) => map.terrain[j] === TerrainId.mountains);
      if (t === TerrainId.forest || t === TerrainId["enchanted-forest"] || t === TerrainId.jungle) {
        setDeposit(map, i, DepositId.wood!, rng.int(150, 400));
      } else if (t === TerrainId.hills) {
        if (nearMountain && chance(0.04)) setDeposit(map, i, DepositId.gold!, rng.int(300, 800));
        else if (chance(0.12)) setDeposit(map, i, DepositId.iron!, rng.int(400, 1200));
        else if (chance(0.22)) setDeposit(map, i, DepositId.stone!, rng.int(500, 1500));
      } else if ((t === TerrainId.grassland || t === TerrainId.hills) && map.magic[i]! > 75 && chance(0.05)) {
        setDeposit(map, i, DepositId.crystal!, rng.int(100, 300));
      } else if ((t === TerrainId.swamp || t === TerrainId.grassland) && map.water[i]! > 60 && chance(0.02)) {
        setDeposit(map, i, DepositId.herbs!, rng.int(60, 160));
      } else if ((t === TerrainId.lake || t === TerrainId.ocean) && map.water[i] === 100 && chance(0.015)) {
        setDeposit(map, i, DepositId.fish!, rng.int(200, 500));
      }
    }
  }
}

function setDeposit(map: TileMap, i: number, dep: number, amount: number) {
  map.deposit[i] = dep;
  map.depositAmount[i] = amount;
}

function neighbours8(map: TileMap, x: number, y: number): number[] {
  const out: number[] = [];
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      if (map.inBounds(x + dx, y + dy)) out.push(map.idx(x + dx, y + dy));
    }
  return out;
}

function bfsDistance(map: TileMap, isSource: (i: number) => boolean): Uint16Array {
  const dist = new Uint16Array(map.size).fill(65535);
  const queue = new Int32Array(map.size);
  let head = 0;
  let tail = 0;
  for (let i = 0; i < map.size; i++) if (isSource(i)) ((dist[i] = 0), (queue[tail++] = i));
  while (head < tail) {
    const i = queue[head++]!;
    const x = i % map.width;
    const y = (i / map.width) | 0;
    for (const [nx, ny] of [[x, y - 1], [x + 1, y], [x, y + 1], [x - 1, y]] as const) {
      if (!map.inBounds(nx, ny)) continue;
      const j = map.idx(nx, ny);
      if (dist[j]! > dist[i]! + 1) {
        dist[j] = dist[i]! + 1;
        queue[tail++] = j;
      }
    }
  }
  return dist;
}

/** Connected components of ground-walkable tiles; returns component id per tile (−1 = blocked). */
export function walkableComponents(map: TileMap): { comp: Int32Array; sizes: number[] } {
  const comp = new Int32Array(map.size).fill(-1);
  const sizes: number[] = [];
  const queue = new Int32Array(map.size);
  for (let start = 0; start < map.size; start++) {
    if (comp[start] !== -1 || !isWalkable(terrainDef(map.terrain[start]!))) continue;
    const id = sizes.length;
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    comp[start] = id;
    while (head < tail) {
      const i = queue[head++]!;
      const x = i % map.width;
      const y = (i / map.width) | 0;
      for (const [nx, ny] of [[x, y - 1], [x + 1, y], [x, y + 1], [x - 1, y]] as const) {
        if (!map.inBounds(nx, ny)) continue;
        const j = map.idx(nx, ny);
        if (comp[j] === -1 && isWalkable(terrainDef(map.terrain[j]!))) {
          comp[j] = id;
          queue[tail++] = j;
        }
      }
    }
    sizes.push(tail);
  }
  return { comp, sizes };
}

function chooseStarts(map: TileMap, cfg: MapConfig, rng: Rng): StartPosition[] | null {
  const n = map.width;
  const { comp, sizes } = walkableComponents(map);
  if (sizes.length === 0) return null;
  const main = sizes.indexOf(Math.max(...sizes));
  if (sizes[main]! < map.size * 0.25) return null;

  const margin = Math.min(10, Math.floor(n / 6));
  const f = cfg.startFootprint;
  const candidates: { x: number; y: number; score: number }[] = [];
  const step = Math.max(2, Math.floor(n / 48));
  for (let y = margin; y < n - margin - f; y += step) {
    for (let x = margin; x < n - margin - f; x += step) {
      if (comp[map.idx(x, y)] !== main) continue;
      let flat = 0;
      for (let yy = y - 2; yy < y + f + 2; yy++)
        for (let xx = x - 2; xx < x + f + 2; xx++) if (map.isBuildable(xx, yy)) flat++;
      if (flat < (f + 4) * (f + 4) * 0.7) continue;
      const r = countAround(map, x + f / 2, y + f / 2, START_RADIUS);
      const score = Math.min(r.wood, 60) + Math.min(r.stone, 15) * 3 + Math.min(r.fertile, 80) * 0.5 + flat;
      candidates.push({ x, y, score: score + rng.next() });
    }
  }
  if (candidates.length < cfg.players) return null;
  candidates.sort((a, b) => b.score - a.score);
  const pool = candidates.slice(0, Math.max(cfg.players, Math.ceil(candidates.length * 0.4)));

  // Greedy farthest-point selection: best start first, then maximise the minimum distance.
  const chosen = [pool[0]!];
  while (chosen.length < cfg.players) {
    let best: (typeof pool)[number] | null = null;
    let bestD = -1;
    for (const c of pool) {
      const d = Math.min(...chosen.map((s) => Math.hypot(s.x - c.x, s.y - c.y)));
      if (d > bestD) ((bestD = d), (best = c));
    }
    if (!best) return null;
    chosen.push(best);
  }
  const minSeparation = cfg.players > 1 ? n * 0.4 : 0;
  for (let a = 0; a < chosen.length; a++)
    for (let b = a + 1; b < chosen.length; b++)
      if (Math.hypot(chosen[a]!.x - chosen[b]!.x, chosen[a]!.y - chosen[b]!.y) < minSeparation) return null;
  return chosen.map((c, player) => ({ x: c.x, y: c.y, player }));
}

export function countAround(map: TileMap, cx: number, cy: number, radius: number) {
  const out = { wood: 0, stone: 0, iron: 0, gold: 0, fertile: 0 };
  for (let y = Math.floor(cy - radius); y <= cy + radius; y++)
    for (let x = Math.floor(cx - radius); x <= cx + radius; x++) {
      if (!map.inBounds(x, y) || Math.hypot(x - cx, y - cy) > radius) continue;
      const i = map.idx(x, y);
      const d = map.deposit[i];
      if (d === DepositId.wood) out.wood++;
      else if (d === DepositId.stone) out.stone++;
      else if (d === DepositId.iron) out.iron++;
      else if (d === DepositId.gold) out.gold++;
      if (map.fertility[i]! >= 50 && map.isBuildable(x, y)) out.fertile++;
    }
  return out;
}

/** Clears the Town Hall site and tops up starting resources so every start is playable. */
function prepareStart(map: TileMap, st: StartPosition, cfg: MapConfig, rng: Rng) {
  const f = cfg.startFootprint;
  const cx = st.x + f / 2;
  const cy = st.y + f / 2;
  const open = openGround(cfg);
  // Clear a buildable plaza around the Town Hall.
  for (let y = st.y - 3; y < st.y + f + 3; y++)
    for (let x = st.x - 3; x < st.x + f + 3; x++) {
      if (!map.inBounds(x, y)) continue;
      const i = map.idx(x, y);
      map.terrain[i] = open;
      map.deposit[i] = 0;
      map.depositAmount[i] = 0;
      map.fertility[i] = Math.max(map.fertility[i]!, 55);
    }

  const have = countAround(map, cx, cy, START_RADIUS);
  const ring: number[] = [];
  for (let y = Math.floor(cy - START_RADIUS); y <= cy + START_RADIUS; y++)
    for (let x = Math.floor(cx - START_RADIUS); x <= cx + START_RADIUS; x++) {
      if (!map.inBounds(x, y)) continue;
      const d = Math.hypot(x - cx, y - cy);
      if (d < f / 2 + 5 || d > START_RADIUS) continue;
      const i = map.idx(x, y);
      if (map.deposit[i] === 0 && map.terrain[i] === open) ring.push(i);
    }

  const topUp = (missing: number, place: (i: number) => void) => {
    for (let k = 0; k < missing && ring.length > 0; k++) {
      const pickAt = rng.int(0, ring.length - 1);
      const i = ring[pickAt]!;
      ring.splice(pickAt, 1);
      place(i);
    }
  };
  topUp(START_MINIMUMS.wood - have.wood, (i) => {
    map.terrain[i] = TerrainId.forest!;
    setDeposit(map, i, DepositId.wood!, rng.int(150, 400));
  });
  topUp(START_MINIMUMS.stone - have.stone, (i) => {
    map.terrain[i] = TerrainId.hills!;
    setDeposit(map, i, DepositId.stone!, rng.int(500, 1500));
  });
  topUp(START_MINIMUMS.iron - have.iron, (i) => {
    map.terrain[i] = TerrainId.hills!;
    setDeposit(map, i, DepositId.iron!, rng.int(400, 1200));
  });
  const fertileNow = countAround(map, cx, cy, START_RADIUS).fertile;
  topUp(START_MINIMUMS.fertile - fertileNow, (i) => {
    map.fertility[i] = Math.max(map.fertility[i]!, 60);
  });
}

/** Returns a list of problems; an empty list means the map is playable. */
export function validateMap(map: TileMap, starts: StartPosition[], cfg: MapConfig): string[] {
  const issues: string[] = [];
  const { comp } = walkableComponents(map);
  const f = cfg.startFootprint;
  const startComp = starts.map((s) => comp[map.idx(s.x, s.y)]);
  if (startComp.some((c) => c === -1 || c !== startComp[0])) issues.push("starts are not mutually reachable on foot");
  for (const s of starts) {
    if (!map.isAreaBuildable(s.x, s.y, f, f)) issues.push(`start ${s.player} footprint is not buildable`);
    const r = countAround(map, s.x + f / 2, s.y + f / 2, START_RADIUS);
    for (const k of ["wood", "stone", "iron", "fertile"] as const) {
      if (r[k] < START_MINIMUMS[k]) issues.push(`start ${s.player} has too little ${k} (${r[k]})`);
    }
  }
  return issues;
}
