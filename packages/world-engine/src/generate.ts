/**
 * Generates the established world of Aetheryon: twelve known continents, each the homeland of a
 * race and its twelve ancestral kingdoms (from the lore), divided into provinces and territories
 * whose borders follow mountains, rivers and coasts, and filled with settlements, peoples, rulers,
 * armies and wealth. Deterministic: the same configuration always produces the same planet.
 *
 * The hidden divine continent is never generated here: this code ships to browsers.
 */
import { getCivilization, raceCivilizations } from "@aetheryon/game-config";
import { Rng } from "@aetheryon/game-engine";
import { races as loreRaces } from "@aetheryon/lore";
import { ValueNoise } from "@aetheryon/map-engine";
import { BIOME, BIOMES, CONTINENT_CLIMATE, familyOf, TERRAIN_BIOMES } from "./biomes";
import { cellDistance, grow, type Grid } from "./grow";
import { Namer } from "./names";
import {
  DEFAULT_WORLD_CONFIG,
  NONE,
  SETTLEMENT_TIERS,
  tierOf,
  type Continent,
  type Kingdom,
  type OwnershipState,
  type PopulationGroup,
  type Province,
  type Settlement,
  type Territory,
  type World,
  type WorldConfig,
} from "./types";

/** Kilometres across one cell: a planet ten times Earth-sized maps of 20 km cells in area (≈63 km). */
const KM_PER_CELL = 20 * Math.sqrt(10);
/** Sea this many cells from land can be crossed by influence (islands join their neighbours). */
const SEA_REACH = 10;
/** Farthest open sea, in steps from a coast, where islands rise. */
const ISLAND_REACH = 10;
/** Land of different families never comes closer than this (cells): a sea channel parts them. */
/** Least open sea, in steps, between the land of different families (lone races count as their own). */
const FAMILY_GAP = 14;
/** How far a continent's pull must exceed another family's before the land rises: a wide ocean between them. */
const FAMILY_MARGIN = 0.3;

const GOVERNMENTS: Record<string, string> = {
  humans: "Feudal monarchy",
  elves: "Elder monarchy with a council of ages",
  dwarves: "Clan high-kingship",
  orcs: "Clan chieftaincy by consent of the elders",
  beastfolk: "Tribal confederation under spirit-treaty",
  dragonkin: "Bloodline sovereignty",
  undead: "Necrocracy of the eldest dead",
  demons: "Infernal house bound by contract",
  celestials: "Theocratic order",
  goblins: "Merchant compact",
  trolls: "Priest-kingship",
  abyssals: "Conclave of seekers",
};

/** Share of a race's people who bear arms in peacetime, and its peoples' working share. */
const MARTIAL: Record<string, number> = {
  humans: 0.008,
  elves: 0.006,
  dwarves: 0.01,
  orcs: 0.02,
  beastfolk: 0.012,
  dragonkin: 0.012,
  undead: 0.018,
  demons: 0.015,
  celestials: 0.01,
  goblins: 0.005,
  trolls: 0.012,
  abyssals: 0.008,
};

const RACE_HUE: Record<string, number> = {
  humans: 270,
  elves: 140,
  dwarves: 20,
  orcs: 0,
  beastfolk: 35,
  dragonkin: 10,
  undead: 190,
  demons: 345,
  celestials: 50,
  goblins: 95,
  trolls: 165,
  abyssals: 290,
};

function hsl(h: number, s: number, l: number): number {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return (f(0) << 16) | (f(8) << 8) | f(4);
}

export function generateWorld(partial: Partial<WorldConfig> = {}): World {
  const config: WorldConfig = { ...DEFAULT_WORLD_CONFIG, ...partial };
  const { width: W, height: H } = config;
  const grid: Grid = { width: W, height: H };
  const N = W * H;
  const rng = new Rng(`world/${config.seed}`);
  const races = loreRaces.filter((r) => raceCivilizations[r.slug]);

  // ───────────── Continents and elevation ─────────────
  const warp = new ValueNoise(`${config.seed}/warp`);
  const coastN = new ValueNoise(`${config.seed}/coast`);
  const ridgeN = new ValueNoise(`${config.seed}/ridge`);
  const moistN = new ValueNoise(`${config.seed}/moist`);
  const tempN = new ValueNoise(`${config.seed}/temp`);
  const specialN = new ValueNoise(`${config.seed}/special`);

  const crng = rng.fork("continents");
  // Continents of one family lie side by side; lone races are scattered between and around them.
  const shuffle = <T,>(xs: T[]) => {
    for (let i = xs.length - 1; i > 0; i--) {
      const j = crng.int(0, i);
      [xs[i], xs[j]] = [xs[j]!, xs[i]!];
    }
    return xs;
  };
  const groups = [...new Set(races.map((r) => familyOf(r.slug)))].map((f) => shuffle(races.map((r, i) => [r, i] as const).filter(([r]) => familyOf(r.slug) === f).map(([, i]) => i)));
  const blocks = groups.filter((g) => g.length > 1);
  const alone = shuffle(groups.filter((g) => g.length === 1));
  // Spread the lone continents evenly among the family blocks.
  const sequence: number[][] = [];
  const per = alone.length / Math.max(1, blocks.length);
  blocks.forEach((b, i) => {
    sequence.push(b);
    sequence.push(...alone.slice(Math.round(i * per), Math.round((i + 1) * per)));
  });
  if (blocks.length === 0) sequence.push(...alone);
  const order = sequence.flat();
  const baseRadius = Math.sqrt((N * 0.4) / (Math.PI * races.length));
  const centres = races.map((race, i) => {
    const climate = CONTINENT_CLIMATE[race.slug]!;
    const slot = order.indexOf(i);
    const x = ((slot + 0.5) / races.length) * W + (crng.next() - 0.5) * (W / races.length) * 0.5;
    const y = H / 2 - climate.latitude * H * 0.44 + (crng.next() - 0.5) * H * 0.06;
    return { x, y, r: baseRadius * (0.8 + crng.next() * 0.45) };
  });

  const families = [...new Set(races.map((r) => familyOf(r.slug)))];
  const famOf = Uint8Array.from(races, (r) => families.indexOf(familyOf(r.slug)));
  const elevation = new Float32Array(N);
  const infl = new Float64Array(races.length);
  const continentOf = new Uint8Array(N).fill(255);
  const land = new Uint8Array(N);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const wx = (warp.fbm(x / 90, y / 90, 3) - 0.5) * 70;
      const wy = (warp.fbm(x / 90 + 50, y / 90 + 50, 3) - 0.5) * 70;
      let best = -Infinity;
      let bestK = 0;
      for (let k = 0; k < centres.length; k++) {
        const c = centres[k]!;
        let dx = Math.abs(x + wx - c.x);
        if (dx > W / 2) dx = W - dx;
        const d = Math.hypot(dx, (y + wy - c.y) * 1.15);
        const inf = 1 - d / c.r;
        infl[k] = inf;
        if (inf > best) ((best = inf), (bestK = k));
      }
      // The strongest pull of a continent of another family: land rises only well clear of it.
      let rival = -Infinity;
      for (let k = 0; k < centres.length; k++) if (famOf[k] !== famOf[bestK] && infl[k]! > rival) rival = infl[k]!;
      const coast = (coastN.fbm(x / 40, y / 40, 4) - 0.5) * 0.55;
      const value = best + coast;
      const clear = best - rival + coast * 0.6 > FAMILY_MARGIN;
      if (value > 0.05 && clear && y > 6 && y < H - 7) {
        land[i] = 1;
        continentOf[i] = bestK;
        const ridge = 1 - Math.abs(2 * ridgeN.fbm(x / 70, y / 70, 4) - 1);
        const relief = CONTINENT_CLIMATE[races[bestK]!.slug]!.relief;
        elevation[i] = Math.min(1, 0.1 + Math.min(1, value) * 0.3 + Math.pow(ridge, 4) * (0.5 + relief) + relief * 0.25);
      } else {
        elevation[i] = Math.max(0, 0.1 + value * 0.2);
      }
    }
  }

  // Islands: archipelagos and lone isles in the coastal seas, each belonging to the nearest
  // continent (and so to its race). Most lie within sailing reach of the mainland.
  {
    const islandN = new ValueNoise(`${config.seed}/islands`);
    const dist = new Uint8Array(N).fill(255);
    const owner = new Uint8Array(N).fill(255);
    const queue = new Int32Array(N);
    let head = 0;
    let tail = 0;
    for (let i = 0; i < N; i++) if (land[i]) ((dist[i] = 0), (owner[i] = continentOf[i]!), (queue[tail++] = i));
    while (head < tail) {
      const c = queue[head++]!;
      const d = dist[c]!;
      if (d >= ISLAND_REACH) continue;
      for (const nb of neighbours4(c, W, H)) if (dist[nb] === 255) ((dist[nb] = d + 1), (owner[nb] = owner[c]!), (queue[tail++] = nb));
    }
    for (let y = 8; y < H - 9; y++)
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        const d = dist[i]!;
        if (land[i] || d < 3 || d > ISLAND_REACH) continue;
        // Island clusters: broad noise chooses the archipelagos, fine noise raises the isles.
        const cluster = islandN.fbm(x / 55, y / 55, 2);
        const isle = islandN.fbm(x / 7 + 300, y / 7 + 300, 3);
        const fade = (d - 3) / (ISLAND_REACH - 3);
        if (cluster > 0.52 && isle > 0.6 + fade * 0.12) {
          land[i] = 1;
          continentOf[i] = owner[i]!;
          elevation[i] = 0.14 + (isle - 0.6) * 1.2;
        }
      }
  }

  // Peoples of different families never share a land border, nor islands within FAMILY_GAP cells of
  // each other: wherever land of two families comes that close, the sea takes it.
  {
    const near = families.map(() => new Uint8Array(N).fill(255));
    const queue = new Int32Array(N);
    families.forEach((_, f) => {
      const dist = near[f]!;
      let head = 0;
      let tail = 0;
      for (let i = 0; i < N; i++) if (land[i] && famOf[continentOf[i]!] === f) ((dist[i] = 0), (queue[tail++] = i));
      while (head < tail) {
        const c = queue[head++]!;
        const d = dist[c]!;
        if (d >= FAMILY_GAP) continue;
        for (const nb of neighbours4(c, W, H)) if (dist[nb] === 255) ((dist[nb] = d + 1), (queue[tail++] = nb));
      }
    });
    for (let i = 0; i < N; i++) {
      if (!land[i]) continue;
      const f = famOf[continentOf[i]!]!;
      if (near.some((d, g) => g !== f && d[i]! <= FAMILY_GAP)) {
        land[i] = 0;
        continentOf[i] = 255;
        elevation[i] = 0.06;
      }
    }
  }

  // Distance to land (sea that influence can cross).
  const seaDist = new Uint8Array(N).fill(255);
  {
    const queue = new Int32Array(N);
    let head = 0;
    let tail = 0;
    for (let i = 0; i < N; i++) if (land[i]) ((seaDist[i] = 0), (queue[tail++] = i));
    while (head < tail) {
      const c = queue[head++]!;
      const d = seaDist[c]!;
      if (d >= SEA_REACH + 4) continue;
      for (const nb of neighbours4(c, W, H)) if (seaDist[nb] === 255) ((seaDist[nb] = d + 1), (queue[tail++] = nb));
    }
  }
  // Land cells touching the sea.
  const shore = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    if (!land[i]) continue;
    const x = i % W;
    const y = (i - x) / W;
    if (!land[y * W + (x === W - 1 ? 0 : x + 1)] || !land[y * W + (x === 0 ? W - 1 : x - 1)] || (y > 0 && !land[i - W]) || (y < H - 1 && !land[i + W])) shore[i] = 1;
  }

  // ───────────── Rivers ─────────────
  const river = new Uint8Array(N);
  {
    const rr = rng.fork("rivers");
    const sources = Math.round((N / (2048 * 1024)) * 420);
    for (let s = 0; s < sources; s++) {
      let c = -1;
      for (let t = 0; t < 30 && c < 0; t++) {
        const i = rr.int(0, N - 1);
        if (land[i] && elevation[i]! > 0.55) c = i;
      }
      if (c < 0) continue;
      for (let step = 0; step < 600; step++) {
        river[c] = 1;
        let next = -1;
        let low = elevation[c]!;
        for (const nb of neighbours4(c, W, H)) {
          if (!land[nb]) {
            next = -2;
            break;
          }
          const e = elevation[nb]! - (river[nb] ? 0.002 : 0);
          if (e < low) ((low = e), (next = nb));
        }
        if (next === -2) break;
        if (next < 0) {
          // A basin: carve onward to the lowest neighbour so water reaches the sea.
          const nbs = neighbours4(c, W, H).filter((nb) => !river[nb]);
          if (nbs.length === 0) break;
          next = nbs.reduce((a, b2) => (elevation[a]! < elevation[b2]! ? a : b2));
          elevation[next] = Math.min(elevation[next]!, elevation[c]! - 0.0005);
        }
        c = next;
      }
    }
  }
  // ───────────── Climate and natural biomes ─────────────
  const temp = new Float32Array(N);
  const moist = new Float32Array(N);
  for (let y = 0; y < H; y++) {
    const lat = Math.abs(y / H - 0.5) * 2;
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (!land[i]) continue;
      const cl = CONTINENT_CLIMATE[races[continentOf[i]!]!.slug]!;
      temp[i] = 0.98 - lat * 1.55 + cl.temp * 1.6 - Math.max(0, elevation[i]! - 0.5) * 0.9 + (tempN.fbm(x / 60, y / 60, 3) - 0.5) * 0.3;
      moist[i] = moistN.fbm(x / 55, y / 55, 4) + cl.moist + (shore[i] ? 0.12 : 0) + (river[i] ? 0.15 : 0);
    }
  }
  const naturalBiome = (i: number, tShift = 0, mShift = 0, eShift = 0, special: string | null = null) => {
    if (!land[i]) return elevation[i]! < 0.04 || seaDist[i]! > 6 ? BIOME["deep-ocean"]! : BIOME.sea!;
    const x = i % W;
    const y = (i - x) / W;
    const e = elevation[i]! + eShift;
    const t = temp[i]! + tShift;
    const m = moist[i]! + mShift;
    const cl = CONTINENT_CLIMATE[races[continentOf[i]!]!.slug]!.special;
    const sp = specialN.fbm(x / 35, y / 35, 3);
    if (special === "volcanic" || (cl.volcanic && sp > 1 - cl.volcanic && e > 0.35)) return e > 0.6 ? BIOME.volcanic! : BIOME.ashlands!;
    if (special === "rift" || (cl.rift && sp > 1 - cl.rift)) return BIOME.riftland!;
    if (e > 0.9 || (special === "peaks" && e > 0.72) || (cl.peaks && e > 0.86 - cl.peaks * 0.5)) return BIOME.peaks!;
    if (e > 0.76) return BIOME.mountains!;
    if (t < 0.12) return BIOME.snow!;
    if (t < 0.27) return BIOME.tundra!;
    if (e > 0.6) return BIOME.hills!;
    if (shore[i] && e < 0.42) return BIOME.coast!;
    if (cl.moor && sp < cl.moor + 0.15 && t < 0.65) return BIOME.moor!;
    if (t > 0.72 && m < 0.36) return BIOME.desert!;
    if (m < 0.36) return BIOME.steppe!;
    if (t > 0.76 && m > 0.58) return BIOME.jungle!;
    if (m > 0.7 && e < 0.4) return BIOME.swamp!;
    if (m > 0.52) return cl.enchanted && sp < cl.enchanted + 0.2 ? BIOME["enchanted-forest"]! : BIOME.forest!;
    return BIOME.grassland!;
  };
  const natural = new Uint8Array(N);
  for (let i = 0; i < N; i++) natural[i] = naturalBiome(i);
  const naturalCost = Float32Array.from(natural, (b2, i) => (land[i] ? BIOMES[b2]!.cost + (river[i] ? 5 : 0) : 0));

  // ───────────── Kingdoms (from the lore) ─────────────
  const krng = rng.fork("kingdoms");
  type K = { slug: string; name: string; subrace: string; race: string; raceName: string; continent: number; terrain: string; capital: string; seed: number; power: number; lore: (typeof races)[number]["kingdoms"][number] };
  const ks: K[] = [];
  const cellsOfContinent: number[][] = races.map(() => []);
  for (let i = 0; i < N; i++) if (land[i]) cellsOfContinent[continentOf[i]!]!.push(i);
  races.forEach((race, ci) => {
    const pool = cellsOfContinent[ci]!;
    const candidates = Array.from({ length: Math.min(700, pool.length) }, () => pool[krng.int(0, pool.length - 1)]!);
    const chosen: number[] = [];
    const specificity = (t: string) => ["islands", "coast", "riftland", "volcanic", "skyreach", "desert", "jungle", "swamp", "tundra"].indexOf(t);
    const kingdoms = [...race.kingdoms].sort((a, b2) => specificity(b2.terrain) - specificity(a.terrain));
    const spread = Math.sqrt(pool.length / race.kingdoms.length) * 0.8;
    for (const k of kingdoms) {
      const wants = new Set((TERRAIN_BIOMES[k.terrain] ?? ["grassland"]).map((b2) => BIOME[b2]!));
      let best = candidates[0]!;
      let bestScore = -Infinity;
      for (const c of candidates) {
        if (chosen.includes(c)) continue;
        const nb = natural[c]!;
        let fit = wants.has(nb) ? 1 : 0;
        if ((k.terrain === "coast" || k.terrain === "islands") && seaDistAround(c, W, H, land) <= 2) fit = 1;
        if ((k.terrain === "mountains" || k.terrain === "underground" || k.terrain === "skyreach") && elevation[c]! > 0.6) fit = 1;
        const dmin = chosen.length ? Math.min(...chosen.map((s) => cellDistance(grid, s, c))) : spread;
        const score = fit * spread * 0.7 + Math.min(dmin, spread) + krng.next() * 4;
        if (score > bestScore) ((bestScore = score), (best = c));
      }
      chosen.push(best);
      const flagship = k.detail === "complete" || race.kingdoms[0]!.slug === k.slug;
      const power = Math.exp((krng.next() + krng.next() + krng.next() - 1.5) * 0.9) * (flagship ? 1.7 : 1);
      ks.push({ slug: k.slug, name: k.name, subrace: k.subrace, race: race.slug, raceName: race.plural, continent: ci, terrain: k.terrain, capital: k.capital, seed: best, power, lore: k });
    }
  });
  const seaCost = (i: number) => (seaDist[i]! <= SEA_REACH ? BIOMES[BIOME.sea!]!.cost : Infinity);
  const kingdomGrow = grow({
    grid,
    seeds: ks.map((k) => k.seed),
    stepCost: (i) => (land[i] ? naturalCost[i]! : seaCost(i)),
    labelFactor: (l) => 1 / Math.pow(ks[l]!.power, 0.55),
    parentOfCell: Int32Array.from(continentOf),
    parentOfLabel: ks.map((k) => k.continent),
    claimable: (i) => land[i] === 1,
  });
  // Land no seed could reach (remote islets) joins the nearest kingdom; an islet that would thereby
  // pass to another continent's kingdom sinks instead, so every continent stays its own race's.
  fillUnclaimed(kingdomGrow, land, W, H);
  for (let i = 0; i < N; i++) {
    if (land[i] && ks[kingdomGrow[i]!]!.continent !== continentOf[i]) {
      land[i] = 0;
      continentOf[i] = 255;
      natural[i] = BIOME.sea!;
      kingdomGrow[i] = -1;
    }
  }
  // Homelands take on the character of their lore terrain, strongest at the heart of the realm.
  const biome = new Uint8Array(N);
  const kSize = new Float64Array(ks.length);
  for (let i = 0; i < N; i++) if (land[i] && kingdomGrow[i]! >= 0) kSize[kingdomGrow[i]!] = kSize[kingdomGrow[i]!]! + 1;
  for (let i = 0; i < N; i++) {
    const k = land[i] ? kingdomGrow[i]! : -1;
    if (k < 0) {
      biome[i] = natural[i]!;
      continue;
    }
    const kd = ks[k]!;
    const r = Math.sqrt(kSize[k]!) * 0.7 + 1;
    const w = 0.9 * Math.exp(-cellDistance(grid, kd.seed, i) / (r * 1.8));
    if (w < 0.03) {
      biome[i] = natural[i]!;
      continue;
    }
    const bias = TERRAIN_BIAS[kd.terrain] ?? { t: 0, m: 0, e: 0 };
    const special = w > 0.35 ? (bias.special ?? null) : null;
    biome[i] = naturalBiome(i, bias.t * w, bias.m * w, bias.e * w, special);
  }
  // ───────────── Provinces and territories ─────────────
  let landCells = 0;
  for (let i = 0; i < N; i++) landCells += land[i]!;
  const kingdomCells: number[][] = ks.map(() => []);
  for (let i = 0; i < N; i++) if (land[i]) kingdomCells[kingdomGrow[i]!]!.push(i);
  const targetProvinces = ks.length * config.provincesPerKingdom;
  const avgProvinceCells = landCells / targetProvinces;
  const prng = rng.fork("provinces");
  const provinceSeeds: number[] = [];
  const provinceKingdom: number[] = [];
  ks.forEach((_, k) => {
    const cells = kingdomCells[k]!;
    const count = Math.max(3, Math.round(cells.length / avgProvinceCells));
    for (const s of spreadSeeds(prng, grid, cells, count)) {
      provinceSeeds.push(s);
      provinceKingdom.push(k);
    }
  });
  const seaStep = BIOMES[BIOME.sea!]!.cost;
  const regionCosts = Float32Array.from(biome, (b2, i) => (land[i] ? BIOMES[b2]!.cost + (river[i] ? 4 : 0) : seaDist[i]! <= SEA_REACH ? seaStep : Infinity));
  const regionCost = (i: number) => regionCosts[i]!;
  const kingdomOfCell = Int32Array.from(kingdomGrow);
  const provinceGrow = grow({
    grid,
    seeds: provinceSeeds,
    stepCost: regionCost,
    labelFactor: (l) => 0.8 + ((l * 2654435761) % 1000) / 2500,
    parentOfCell: kingdomOfCell,
    parentOfLabel: provinceKingdom,
    claimable: (i) => land[i] === 1,
  });
  fillWithin(provinceGrow, land, W, H, kingdomOfCell, provinceKingdom);
  fillUnclaimed(provinceGrow, land, W, H);

  const provinceCells: number[][] = provinceSeeds.map(() => []);
  for (let i = 0; i < N; i++) if (land[i]) provinceCells[provinceGrow[i]!]!.push(i);
  const targetTerritories = targetProvinces * config.territoriesPerProvince;
  const avgTerritoryCells = landCells / targetTerritories;
  const trng = rng.fork("territories");
  const territorySeeds: number[] = [];
  const territoryProvince: number[] = [];
  provinceSeeds.forEach((_, p) => {
    const cells = provinceCells[p]!;
    if (cells.length === 0) return;
    const count = Math.max(2, Math.min(cells.length, Math.round(cells.length / avgTerritoryCells)));
    for (const s of spreadSeeds(trng, grid, cells, count)) {
      territorySeeds.push(s);
      territoryProvince.push(p);
    }
  });
  if (territorySeeds.length >= NONE) throw new Error("too many territories for the planet grid encoding");
  const territoryGrow = grow({
    grid,
    seeds: territorySeeds,
    stepCost: regionCost,
    labelFactor: (l) => 0.7 + ((l * 2246822519) % 1000) / 1600,
    parentOfCell: Int32Array.from(provinceGrow),
    parentOfLabel: territoryProvince,
    claimable: (i) => land[i] === 1,
  });
  fillWithin(territoryGrow, land, W, H, provinceGrow, territoryProvince);
  fillUnclaimed(territoryGrow, land, W, H);
  // ───────────── Cell arrays ─────────────
  const cells = {
    biome,
    elevation: Uint8Array.from(elevation, (e) => Math.round(Math.min(1, Math.max(0, e)) * 255)),
    river: Uint8Array.from(river, (r, i) => (land[i] ? r : 0)),
    continent: new Uint8Array(N).fill(255),
    kingdom: new Uint16Array(N).fill(NONE),
    province: new Uint16Array(N).fill(NONE),
    territory: new Uint16Array(N).fill(NONE),
  };
  for (let i = 0; i < N; i++) {
    if (!land[i]) continue;
    const k = kingdomGrow[i]!;
    cells.kingdom[i] = k;
    cells.continent[i] = ks[k]!.continent;
    cells.province[i] = provinceGrow[i]!;
    cells.territory[i] = territoryGrow[i]!;
  }

  // ───────────── Territory geography ─────────────
  const T = territorySeeds.length;
  const acc = Array.from({ length: T }, () => ({
    cells: 0,
    sx: 0,
    sy: 0,
    refX: -1,
    elev: 0,
    fert: 0,
    magic: 0,
    coastal: false,
    river: 0,
    biomes: new Map<number, number>(),
    neighbours: new Set<number>(),
    foreignBorder: false,
  }));
  for (let i = 0; i < N; i++) {
    const t = cells.territory[i]!;
    if (t === NONE) continue;
    const a = acc[t]!;
    const x = i % W;
    const y = (i - x) / W;
    if (a.refX < 0) a.refX = x;
    let ux = x;
    if (ux - a.refX > W / 2) ux -= W;
    else if (a.refX - ux > W / 2) ux += W;
    a.cells++;
    a.sx += ux;
    a.sy += y;
    const bd = BIOMES[cells.biome[i]!]!;
    a.elev += elevation[i]!;
    a.fert += bd.fertility * (river[i] ? 1.25 : 1);
    a.magic += bd.magic;
    if (river[i]) a.river++;
    a.biomes.set(bd.id, (a.biomes.get(bd.id) ?? 0) + 1);
    for (const nb of neighbours4(i, W, H)) {
      const u = cells.territory[nb]!;
      if (u === NONE) a.coastal = true;
      else if (u !== t) {
        a.neighbours.add(u);
        if (cells.kingdom[nb] !== cells.kingdom[i]) a.foreignBorder = true;
      }
    }
  }
  // ───────────── Kingdom identity ─────────────
  const kingdoms: Kingdom[] = ks.map((k, index) => {
    const race = raceCivilizations[k.race]!;
    const rulers = (k.slug === "valdoria" ? getCivilization("valdoria")?.rulers : race.rulers) ?? race.rulers;
    const r = rng.fork(`ruler/${k.slug}`);
    const culture = (k.lore as { culture?: { royalDynasty?: { name: string } } }).culture;
    const house = culture?.royalDynasty?.name ?? r.pick(rulers.houses);
    return {
      index,
      slug: k.slug,
      name: k.name,
      subrace: k.subrace,
      race: k.race,
      raceName: k.raceName,
      continent: k.continent,
      terrain: k.terrain,
      color: hsl((RACE_HUE[k.race]! + (index % 12) * 9 - 50 + 360) % 360, 0.5 + (index % 3) * 0.12, 0.42 + ((index * 7) % 5) * 0.05),
      capital: { name: k.capital, territory: territoryGrow[k.seed]! },
      government: GOVERNMENTS[k.race] ?? "Monarchy",
      ruler: { title: r.pick(rulers.titles), name: r.pick(rulers.names), house },
      dynasty: house,
      power: k.power,
      population: 0,
      wealth: 0,
      army: { standing: 0, reserves: 0 },
      stability: Math.round(25 + r.next() * 70),
      age: 3 + (k.power > 1.6 ? 2 : k.power > 0.9 ? 1 : 0),
      identity: [],
      provinces: [],
      territories: 0,
    };
  });
  // ───────────── Peoples and settlements ─────────────
  const poprng = rng.fork("population");
  const namer = new Namer(rng.fork("names"));
  for (const k of ks) namer.reserve(k.capital);
  const weights = new Float64Array(T);
  for (let t = 0; t < T; t++) {
    const a = acc[t]!;
    const k = kingdoms[provinceKingdom[territoryProvince[t]!]!]!;
    const dominant = [...a.biomes.entries()].sort((x, y) => y[1] - x[1])[0]![0];
    const hab = BIOMES[dominant]!.habitability;
    const fert = a.fert / a.cells / 100;
    const pareto = Math.pow(1 - poprng.next() * 0.995, -1 / 1.35);
    let w = a.cells * hab * (0.35 + fert) * (a.coastal ? 1.35 : 1) * (a.river > 0 ? 1.4 : 1) * pareto * Math.pow(k.power, 1.1);
    if (hab < 0.25 && poprng.next() < 0.45) w *= 0.002; // empty wilds
    weights[t] = w;
  }
  const targetPopulation = T * config.territoryPopulation;
  let wsum = 0;
  for (let t = 0; t < T; t++) wsum += weights[t]!;
  const populations = Float64Array.from(weights, (w) => Math.round((w / wsum) * targetPopulation));

  // Royal capitals: the mightiest crowns rule megalopolises.
  const byPower = [...kingdoms].sort((a, b2) => b2.power - a.power);
  byPower.forEach((k, rank) => {
    const capPop = rank < 12 ? 1_200_000 + poprng.next() * 6_000_000 * (1 - rank / 14) : rank < 50 ? 280_000 + poprng.next() * 650_000 : 60_000 + poprng.next() * 180_000;
    populations[k.capital.territory] = Math.max(populations[k.capital.territory]!, Math.round(capPop / 0.75));
  });

  const territories: Territory[] = [];
  for (let t = 0; t < T; t++) {
    const a = acc[t]!;
    const province = territoryProvince[t]!;
    const kIndex = provinceKingdom[province]!;
    const k = kingdoms[kIndex]!;
    const kd = ks[kIndex]!;
    const sorted = [...a.biomes.entries()].sort((x, y) => y[1] - x[1]);
    const dominant = BIOMES[sorted[0]![0]]!;
    const pop = populations[t]!;
    const isCapital = k.capital.territory === t;
    const r = poprng;

    // Settlements: the largest place, a few named others, and many small ones.
    const settlements: Settlement[] = [];
    let villages = 0;
    let hamlets = 0;
    if (pop >= 100) {
      const mainShare = isCapital ? 0.75 : pop > 200_000 ? 0.55 + r.next() * 0.25 : 0.3 + r.next() * 0.4;
      const main = Math.round(pop * mainShare);
      const tier = tierOf(main);
      settlements.push({ name: isCapital ? kd.capital : namer.settlement(k.race), tier, population: main, seat: isCapital ? "royal" : null, districts: districtsFor(tier, r) });
      let rest = pop - main;
      const towns = Math.min(3, Math.floor(rest / 30_000));
      for (let s = 0; s < towns; s++) {
        const p = Math.round(rest * (0.25 + r.next() * 0.2));
        rest -= p;
        const tr = tierOf(p);
        settlements.push({ name: namer.settlement(k.race), tier: tr, population: p, seat: null, districts: districtsFor(tr, r) });
      }
      villages = Math.floor((rest * 0.6) / 2_800);
      hamlets = Math.max(0, Math.floor((rest - villages * 2_800) / 350));
    }
    const top = settlements[0];
    const tier = top ? top.tier : 0;

    const coastal = a.coastal;
    const fertility = Math.round(a.fert / a.cells);
    const magic = Math.round(a.magic / a.cells);
    const elev = a.elev / a.cells;
    const cx = (((a.sx / a.cells) % W) + W) % W;
    const cy = a.sy / a.cells;
    const climate = climateOf(dominant.key);
    const groups = peoples(kd, ks, kingdoms, tier, a.foreignBorder, r);
    const workforce = Math.round(pop * (k.race === "undead" ? 0.75 : 0.5));
    const martial = MARTIAL[k.race]!;
    const resources = resourcesOf(sorted.map(([id]) => BIOMES[id]!.key), coastal, a.river > 0, magic);
    const classes = classify(dominant.key, tier, isCapital, fertility, magic, coastal, a.river > 0, a.foreignBorder, elev, sorted.length, r, pop, k.terrain);
    const garrison = Math.round(pop * martial * (classes.military ? 1.8 : 0.6) + (isCapital ? 4_000 : 0));
    territories.push({
      id: t,
      name: namer.territory(k.race),
      province,
      kingdom: kIndex,
      continent: k.continent,
      cells: a.cells,
      areaKm2: Math.round(a.cells * KM_PER_CELL * KM_PER_CELL * Math.cos(((cy / H - 0.5) * Math.PI) / 1.2)),
      cx,
      cy,
      biome: dominant.key,
      biomes: sorted.slice(0, 3).map(([id, n]) => ({ biome: BIOMES[id]!.key, share: n / a.cells })),
      elevation: Math.round(elev * 100),
      fertility,
      magic,
      coastal,
      river: a.river > 0,
      climate,
      population: pop,
      tier,
      settlements,
      villages,
      hamlets,
      groups,
      workforce,
      recruits: Math.round(pop * martial * 3),
      garrison,
      buildings: buildingsFor(pop, tier, classes, isCapital),
      resources,
      classes,
      advantages: [],
      disadvantages: [],
      strategicValue: 0,
      ownership: { original: kIndex, sovereign: kIndex, controller: kIndex, state: "integrated" },
      neighbors: [...a.neighbours].sort((x, y) => x - y),
    });
  }
  // ───────────── Provinces ─────────────
  const provinces: Province[] = provinceSeeds.map((_, p) => ({
    id: p,
    name: "",
    kingdom: provinceKingdom[p]!,
    continent: kingdoms[provinceKingdom[p]!]!.continent,
    territories: [],
    seat: -1,
    population: 0,
    cells: provinceCells[p]!.length,
  }));
  for (const t of territories) {
    const p = provinces[t.province]!;
    p.territories.push(t.id);
    p.population += t.population;
  }
  for (const p of provinces) {
    const k = kingdoms[p.kingdom]!;
    p.name = namer.province(k.race);
    p.seat = p.territories.reduce((best, t) => (territories[t]!.population > territories[best]!.population ? t : best), p.territories[0] ?? -1);
    const seat = territories[p.seat];
    if (seat?.settlements[0] && seat.settlements[0].seat === null) seat.settlements[0].seat = "province";
    k.provinces.push(p.id);
  }
  // Every royal capital is also its province's seat.
  for (const k of kingdoms) {
    const t = territories[k.capital.territory]!;
    provinces[t.province]!.seat = t.id;
  }
  // ───────────── Kingdom totals, troubles and ownership ─────────────
  const orng = rng.fork("ownership");
  for (const t of territories) {
    const k = kingdoms[t.kingdom]!;
    k.population += t.population;
    k.territories++;
  }
  for (const k of kingdoms) {
    const r = rng.fork(`state/${k.slug}`);
    k.wealth = Math.round(k.population * (0.6 + r.next() * 1.4) * (k.race === "goblins" || k.race === "dwarves" ? 1.5 : 1));
    k.army.standing = Math.round(k.population * MARTIAL[k.race]! * (0.6 + r.next() * 0.9));
    k.army.reserves = k.army.standing * 3;
    const mine = territories.filter((t) => t.kingdom === k.index);
    const avg = (f: (t: Territory) => number) => mine.reduce((s, t) => s + f(t), 0) / Math.max(1, mine.length);
    if (byPower.indexOf(k) < 12) k.identity.push("Ancient superpower");
    if (avg((t) => (t.coastal ? 1 : 0)) > 0.35 && k.wealth > k.population * 1.3) k.identity.push("Merchant power");
    if (avg((t) => (t.biome === "mountains" || t.biome === "hills" || t.biome === "peaks" ? 1 : 0)) > 0.4) k.identity.push("Fortress realm");
    if (avg((t) => t.magic) > 50) k.identity.push("Arcane power");
    if (avg((t) => t.fertility) > 60) k.identity.push("Breadbasket");
    if (k.army.standing > k.population * MARTIAL[k.race]! * 1.25) k.identity.push("Great army");
    if (k.stability < 32) k.identity.push(r.next() < 0.5 ? "Civil war" : "In decline");
    if (r.next() < 0.06) k.identity.push("Famine");
    if (k.identity.length === 0) k.identity.push("Established realm");
  }
  for (const t of territories) {
    const k = kingdoms[t.kingdom]!;
    const capital = t.id === k.capital.territory;
    let state: OwnershipState = "integrated";
    if (!capital) {
      const unrest = k.identity.includes("Civil war") ? 0.18 : k.stability < 45 ? 0.05 : 0.01;
      const x = orng.next();
      if (t.population < 100 && x < 0.3) state = "abandoned";
      else if (x < unrest) state = orng.next() < 0.5 ? "rebellious" : "contested";
      else if (t.tier <= 2 && t.classes.military === null && orng.next() < 0.02) state = "independent";
    }
    t.ownership.state = state;
    if (state === "independent" || state === "abandoned") t.ownership.sovereign = t.ownership.controller = -1;
    if (state === "rebellious") t.ownership.controller = -1;
    if (state === "contested") {
      const rival = t.neighbors.map((n) => territories[n]!.kingdom).find((kk) => kk !== t.kingdom);
      if (rival !== undefined) t.ownership.controller = rival;
      else {
        // No neighbour to dispute it: the unrest is a rebellion, held by the rebels.
        t.ownership.state = "rebellious";
        t.ownership.controller = -1;
      }
    }
  }

  // Strategic assessment.
  for (const t of territories) assess(t, territories, kingdoms);

  const settlementsByTier: Record<string, number> = Object.fromEntries(SETTLEMENT_TIERS.map((s) => [s.name, 0]));
  let population = 0;
  for (const t of territories) {
    population += t.population;
    for (const s of t.settlements) settlementsByTier[SETTLEMENT_TIERS[s.tier]!.name]!++;
    settlementsByTier.Village! += t.villages;
    settlementsByTier.Hamlet! += t.hamlets;
  }

  const continents: Continent[] = races.map((race, index) => {
    const ki = kingdoms.filter((k) => k.continent === index);
    const cellsC = cellsOfContinent[index]!.length;
    return {
      index,
      slug: race.continent.slug,
      name: race.continent.name,
      race: race.slug,
      raceName: race.plural,
      kingdoms: ki.map((k) => k.index),
      cells: cellsC,
      population: ki.reduce((s, k) => s + k.population, 0),
      cx: (((centres[index]!.x % W) + W) % W),
      cy: centres[index]!.y,
    };
  });

  return { config, width: W, height: H, cells, continents, kingdoms, provinces, territories, totals: { population, settlements: settlementsByTier, landCells, kmPerCell: KM_PER_CELL } };
}

// ───────────────────────── Helpers ─────────────────────────

const TERRAIN_BIAS: Record<string, { t: number; m: number; e: number; special?: string }> = {
  plains: { t: 0.05, m: -0.05, e: -0.12 },
  mountains: { t: -0.05, m: 0, e: 0.22, special: "peaks" },
  highlands: { t: -0.05, m: 0, e: 0.12 },
  underground: { t: -0.05, m: -0.05, e: 0.15 },
  tundra: { t: -0.75, m: 0, e: 0 },
  volcanic: { t: 0.15, m: -0.2, e: 0.1, special: "volcanic" },
  forest: { t: 0, m: 0.25, e: -0.05 },
  coast: { t: 0.05, m: 0.05, e: -0.15 },
  islands: { t: 0.1, m: 0.1, e: -0.15 },
  desert: { t: 0.35, m: -0.45, e: -0.05 },
  swamp: { t: 0.1, m: 0.45, e: -0.2 },
  jungle: { t: 0.45, m: 0.4, e: -0.1 },
  riftland: { t: 0, m: 0, e: 0, special: "rift" },
  skyreach: { t: -0.1, m: 0, e: 0.25, special: "peaks" },
  steppe: { t: 0.1, m: -0.25, e: -0.08 },
};

function neighbours4(i: number, W: number, H: number): number[] {
  const x = i % W;
  const y = (i - x) / W;
  const out = [y * W + (x === W - 1 ? 0 : x + 1), y * W + (x === 0 ? W - 1 : x - 1)];
  if (y > 0) out.push(i - W);
  if (y < H - 1) out.push(i + W);
  return out;
}

function seaDistAround(i: number, W: number, H: number, land: Uint8Array) {
  const x = i % W;
  const y = (i - x) / W;
  for (let r = 1; r <= 3; r++)
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        const yy = y + dy;
        if (yy < 0 || yy >= H) continue;
        if (!land[yy * W + ((x + dx + W) % W)]) return r;
      }
  return 99;
}

/** Spreads `count` seeds over a region by farthest-point sampling of a random sample. */
function spreadSeeds(rng: Rng, grid: Grid, cells: number[], count: number): number[] {
  if (cells.length <= count) return cells.slice();
  const sample = Array.from({ length: Math.min(cells.length, count * 6) }, () => cells[rng.int(0, cells.length - 1)]!);
  const seeds = [sample[0]!];
  const dist = sample.map((c) => cellDistance(grid, c, seeds[0]!));
  while (seeds.length < count) {
    let best = 0;
    for (let i = 1; i < sample.length; i++) if (dist[i]! > dist[best]!) best = i;
    if (dist[best]! === 0) break;
    seeds.push(sample[best]!);
    for (let i = 0; i < sample.length; i++) dist[i] = Math.min(dist[i]!, cellDistance(grid, sample[i]!, sample[best]!));
  }
  return seeds;
}

/**
 * Gives unlabelled land (an island its region's growth could not reach across another region's
 * coast) the nearest label of the same parent region, searching across the sea.
 */
function fillWithin(label: Int32Array, land: Uint8Array, W: number, H: number, parentOfCell: ArrayLike<number>, parentOfLabel: number[]) {
  const N = W * H;
  const missing = new Map<number, number>();
  for (let i = 0; i < N; i++) if (land[i] && label[i]! < 0) missing.set(parentOfCell[i]!, (missing.get(parentOfCell[i]!) ?? 0) + 1);
  if (missing.size === 0) return;
  const queue = new Int32Array(N);
  const carry = new Int32Array(N);
  const seen = new Uint32Array(N);
  let stamp = 0;
  for (const [parent, count] of missing) {
    stamp++;
    let left = count;
    let head = 0;
    let tail = 0;
    for (let i = 0; i < N; i++) {
      const l = label[i]!;
      if (l >= 0 && parentOfLabel[l] === parent) ((queue[tail++] = i), (carry[i] = l), (seen[i] = stamp));
    }
    while (head < tail && left > 0) {
      const c = queue[head++]!;
      for (const nb of neighbours4(c, W, H)) {
        if (seen[nb] === stamp) continue;
        seen[nb] = stamp;
        carry[nb] = carry[c]!;
        if (land[nb] && label[nb]! < 0 && parentOfCell[nb] === parent) {
          label[nb] = carry[c]!;
          left--;
        }
        queue[tail++] = nb;
      }
    }
  }
}

/** Gives every unlabelled land cell the label of the nearest labelled cell (breadth-first). */
function fillUnclaimed(label: Int32Array, land: Uint8Array, W: number, H: number) {
  const N = W * H;
  const queue = new Int32Array(N);
  let head = 0;
  let tail = 0;
  const seen = new Uint8Array(N);
  for (let i = 0; i < N; i++) if (label[i]! >= 0) ((queue[tail++] = i), (seen[i] = 1));
  let missing = 0;
  for (let i = 0; i < N; i++) if (land[i] && label[i]! < 0) missing++;
  if (missing === 0) return;
  const carry = new Int32Array(N).fill(-1);
  for (let i = 0; i < tail; i++) carry[queue[i]!] = label[queue[i]!]!;
  while (head < tail && missing > 0) {
    const c = queue[head++]!;
    for (const nb of neighbours4(c, W, H)) {
      if (seen[nb]) continue;
      seen[nb] = 1;
      carry[nb] = carry[c]!;
      if (land[nb] && label[nb]! < 0) {
        label[nb] = carry[c]!;
        missing--;
      }
      queue[tail++] = nb;
    }
  }
}

function climateOf(biome: string): Territory["climate"] {
  if (biome === "snow" || biome === "tundra" || biome === "peaks") return "cold";
  if (biome === "desert" || biome === "steppe") return "arid";
  if (biome === "jungle" || biome === "swamp") return "tropical";
  if (biome === "volcanic" || biome === "ashlands" || biome === "riftland") return "volcanic";
  return "temperate";
}

function districtsFor(tier: number, r: Rng) {
  return [0, 0, 1, 2 + r.int(0, 2), 4 + r.int(0, 5), 8 + r.int(0, 12), 20 + r.int(0, 40)][tier]!;
}

/**
 * Peoples of a territory: mostly the kingdom's own subrace, with kin of the same race in cities and
 * borderlands. Every continent begins pure of race; mixing comes later, by conquest and migration.
 */
function peoples(kd: { slug: string; race: string; continent: number }, ks: { slug: string; race: string; subrace: string; continent: number }[], kingdoms: Kingdom[], tier: number, border: boolean, r: Rng): PopulationGroup[] {
  const own = kingdoms.find((k) => k.slug === kd.slug)!;
  const groups: PopulationGroup[] = [];
  let ownShare = 0.97 - tier * 0.04 - (border ? 0.08 : 0) - r.next() * 0.05;
  ownShare = Math.max(0.55, ownShare);
  groups.push({ kingdom: own.slug, race: own.race, subrace: own.subrace, share: ownShare });
  let rest = 1 - ownShare;
  const kin = ks.filter((k) => k.race === kd.race && k.slug !== kd.slug);
  const extra = Math.min(4, 1 + Math.floor(tier / 2) + (border ? 1 : 0));
  for (let i = 0; i < extra && rest > 0.005; i++) {
    const pool = kin;
    const k = pool[r.int(0, pool.length - 1)]!;
    if (groups.some((g) => g.kingdom === k.slug)) continue;
    const share = i === extra - 1 ? rest : rest * (0.35 + r.next() * 0.4);
    rest -= share;
    groups.push({ kingdom: k.slug, race: k.race, subrace: k.subrace, share });
  }
  if (rest > 0) groups[0]!.share += rest;
  return groups.sort((a, b) => b.share - a.share);
}

function resourcesOf(biomes: string[], coastal: boolean, river: boolean, magic: number): string[] {
  const out = new Set<string>(["water"]);
  for (const b of biomes) {
    if (b === "grassland" || b === "steppe" || b === "coast") out.add("food");
    if (b === "steppe" || b === "grassland") out.add("leather");
    if (b === "forest" || b === "jungle" || b === "enchanted-forest" || b === "swamp") (out.add("wood"), out.add("herbs"));
    if (b === "hills") (out.add("stone"), out.add("copper"), out.add("iron"));
    if (b === "mountains" || b === "peaks") (out.add("stone"), out.add("iron"), out.add("silver"));
    if (b === "volcanic" || b === "ashlands") (out.add("stone"), out.add("gold"), out.add("iron"));
    if (b === "desert") out.add("gold");
    if (b === "tundra" || b === "snow") out.add("leather");
  }
  if (coastal || river) out.add("food");
  if (magic >= 45) out.add("mana");
  if (magic >= 60) out.add("crystals");
  return [...out];
}

function classify(biome: string, tier: number, capital: boolean, fertility: number, magic: number, coastal: boolean, river: boolean, border: boolean, elev: number, variety: number, r: Rng, pop: number, terrain: string): Territory["classes"] {
  const natural =
    terrain === "underground" && (biome === "mountains" || biome === "hills")
      ? "Underground region"
      : biome === "riftland" || biome === "enchanted-forest"
        ? "Magical wilderness"
        : coastal && pop < 1_000 && variety === 1
          ? "Islands"
          : ({
              coast: "Coastal region",
              grassland: "Grasslands",
              steppe: "Grasslands",
              forest: "Forests",
              jungle: "Jungles",
              swamp: "Swamps",
              desert: "Deserts",
              tundra: "Frozen lands",
              snow: "Frozen lands",
              hills: "Mountains",
              mountains: "Mountains",
              peaks: "Mountains",
              volcanic: "Volcanic lands",
              ashlands: "Volcanic lands",
              moor: "Grasslands",
            }[biome] ?? "Empty land");
  let economic: string | null = null;
  if (tier >= 4 && (coastal || river)) economic = "Trading region";
  else if (magic >= 60) economic = "Magical resource region";
  else if (biome === "mountains" || biome === "hills" || biome === "volcanic" || biome === "peaks") economic = "Mining region";
  else if (biome === "forest" || biome === "jungle" || biome === "enchanted-forest") economic = "Lumber-producing region";
  else if (coastal) economic = "Fishing region";
  else if (biome === "steppe") economic = "Livestock region";
  else if (fertility >= 55) economic = "Agricultural region";
  else if (tier >= 3) economic = "Craftsmanship region";
  let military: string | null = null;
  if (border && (biome === "mountains" || biome === "peaks") && elev > 0.65) military = "Defensive mountain pass";
  else if (border && (biome === "hills" || tier >= 3)) military = "Border fortress";
  else if (coastal && tier >= 4) military = "Naval base";
  else if (border && river) military = "Strategic checkpoint";
  else if (border && r.next() < 0.25) military = "Military outpost";
  else if (capital) military = "Fortified settlement";
  let special: string | null = null;
  const x = r.next();
  if (x < 0.002) special = "Ancient sanctuary";
  else if (x < 0.012) special = "Ancient ruins";
  else if (x < 0.02) special = magic >= 55 ? "Magical anomaly" : "Sacred lands";
  else if (x < 0.026) special = "Legendary creature habitat";
  else if (x < 0.031) special = border ? "Ancient battlefield" : "Religious center";
  else if (x < 0.035) special = pop < 2_000 ? "Abandoned civilization" : "Religious center";
  else if (x < 0.038 && (biome === "riftland" || biome === "volcanic")) special = "Forbidden region";
  const population = capital ? "Royal capital" : (["Wilderness", "Hamlets", "Villages", "Towns", "City", "Metropolis", "Megalopolis"][tier] ?? "Wilderness");
  return { natural, economic, military, special, population };
}

function buildingsFor(pop: number, tier: number, classes: Territory["classes"], capital: boolean): Record<string, number> {
  if (pop < 100) return {};
  const b: Record<string, number> = {
    residences: Math.round(pop / 6),
    farms: Math.round(pop / 90),
    workshops: Math.round(pop / 400),
    shrines: Math.max(1, Math.round(pop / 2_500)),
    markets: tier >= 2 ? Math.max(1, Math.round(pop / 20_000)) : 0,
    warehouses: Math.max(1, Math.round(pop / 8_000)),
  };
  if (tier >= 3) b.temples = Math.max(1, Math.round(pop / 40_000));
  if (tier >= 4) (b.academies = Math.max(1, Math.round(pop / 250_000)), (b.walls = 1));
  if (tier >= 5) b.fortresses = Math.max(1, Math.round(pop / 1_000_000));
  if (classes.military) b.barracks = Math.max(1, Math.round(pop / 30_000));
  if (classes.economic === "Mining region") b.mines = Math.max(1, Math.round(pop / 3_000));
  if (classes.economic === "Lumber-producing region") b["lumber camps"] = Math.max(1, Math.round(pop / 3_000));
  if (classes.economic === "Fishing region") b["fishing huts"] = Math.max(1, Math.round(pop / 1_500));
  if (capital) (b.palaces = 1, (b["royal guard halls"] = 1));
  return b;
}

function assess(t: Territory, territories: Territory[], kingdoms: Kingdom[]) {
  const adv = t.advantages;
  const dis = t.disadvantages;
  if (t.fertility >= 60) adv.push("Fertile land feeds many");
  if (t.fertility < 25) dis.push("Poor soil: food must be brought in");
  if (t.river) adv.push("River for trade and irrigation");
  if (t.coastal) adv.push("Sea access for fishing and fleets");
  if (t.biome === "mountains" || t.biome === "peaks" || t.biome === "hills") adv.push("High ground favours defenders");
  if (t.biome === "swamp" || t.biome === "jungle") dis.push("Difficult ground slows armies and builders");
  if (t.magic >= 55) adv.push("Strong flow of magic");
  if (t.classes.military && t.classes.military !== "Fortified settlement") adv.push(`${t.classes.military}`);
  const foreign = t.neighbors.filter((n) => territories[n]!.kingdom !== t.kingdom).length;
  if (foreign > 0) dis.push(`Borders ${foreign} foreign territor${foreign === 1 ? "y" : "ies"}`);
  if (t.ownership.state === "rebellious") dis.push("In open rebellion");
  if (t.ownership.state === "contested") dis.push(`Contested by ${kingdoms[t.ownership.controller]?.name ?? "a rival"}`);
  if (t.population > 1_000_000) dis.push("A vast population to feed");
  t.strategicValue = Math.min(
    100,
    Math.round(
      Math.log10(t.population + 10) * 9 +
        (t.classes.military ? 15 : 0) +
        (t.classes.economic === "Trading region" ? 12 : 0) +
        (t.river ? 5 : 0) +
        (t.coastal ? 5 : 0) +
        (t.classes.special ? 8 : 0) +
        t.fertility / 10,
    ),
  );
}
