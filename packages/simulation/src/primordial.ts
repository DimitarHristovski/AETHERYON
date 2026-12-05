/**
 * Ancient sanctuaries (Phase 10). Rare sites, each guarded by a primordial creature. Once its
 * guardian has fallen (or wandered off), any unit that reaches a sanctuary claims its boon for its
 * kingdom, once per kingdom. Very rarely a discovery is met by a *presence*: for a time no blow can
 * be struck near the sanctuary, and nothing more is shown.
 *
 * The simulation knows sanctuaries only by number. What a sanctuary is, and who or what the
 * presence is, is not part of the game data shipped to players: the game server narrates it after
 * verifying the discovery (see apps/server/src/chronicle.ts).
 */
import { primordial } from "@aetheryon/game-config";
import { Kind, NATURE, Ownership, Position, Raider, Renderable, Sanctuary, Selectable, toFixed, Vision, type Entity } from "@aetheryon/game-engine";
import { TerrainId } from "@aetheryon/terrain-engine";
import { creatureDef, spawnCreature } from "./creatures";
import type { GameSession } from "./session";

/** Expected sanctuaries per 128×128 of map (fractional part is a chance). */
const PER_128 = 0.8;
const START_CLEARANCE = 22;
const DISCOVER_RANGE = 2.5;
const CHECK_TICKS = 10;
/** Chance that a qualifying discovery meets the presence (once per game at most). */
const PRESENCE_CHANCE = 0.2;
/** The presence appears only to kingdoms of at least this age. */
const PRESENCE_MIN_AGE = 3;
const STILLNESS_SECONDS = 90;
const STILLNESS_RADIUS = 12;

export type Presence = { player: number; site: Entity; tick: number; until: number; x: number; y: number };

const SITE_TERRAINS = new Set(["grassland", "hills", "forest", "desert", "snow", "ashlands", "jungle", "swamp"].map((t) => TerrainId[t]!));

/** Places this map's sanctuaries and their guardians (deterministic from the map seed). */
export function spawnSanctuaries(s: GameSession) {
  const authored = s.setup.scenario?.sanctuaries;
  if (authored) {
    for (const a of authored) createSanctuary(s, a.x, a.y, a.index % primordial.boons.length, a.guardian ?? null);
    return;
  }
  const rng = s.rng.fork("sanctuaries");
  const map = s.map;
  const expected = ((map.width * map.height) / (128 * 128)) * PER_128;
  const count = Math.floor(expected) + (rng.next() < expected % 1 ? 1 : 0);
  const placed: { x: number; y: number }[] = [];
  for (let n = 0; n < count; n++) {
    for (let tries = 0; tries < 600; tries++) {
      const x = rng.int(4, map.width - 5);
      const y = rng.int(4, map.height - 5);
      if (!SITE_TERRAINS.has(map.terrain[map.idx(x, y)]!)) continue;
      if (s.moveCost(x, y) <= 0 || s.occupancy[map.idx(x, y)] !== 0) continue;
      if (s.generated.starts.some((st) => Math.hypot(st.x - x, st.y - y) < START_CLEARANCE)) continue;
      if (placed.some((p) => Math.hypot(p.x - x, p.y - y) < 24)) continue;
      placed.push({ x, y });
      const index = rng.int(0, primordial.boons.length - 1);
      const guardian = rng.int(0, primordial.guardians.length - 1);
      createSanctuary(s, x, y, index, guardian);
      break;
    }
  }
}

/** Creates a sanctuary at a tile, with guardian number `guardian` (or none). */
export function createSanctuary(s: GameSession, x: number, y: number, index: number, guardian: number | null): Entity {
  const map = s.map;
  const site = s.world.create();
  const def = guardian === null ? undefined : primordial.guardians[guardian];
  const gx = Math.min(map.width - 2, x + 2);
  const g = def && s.moveCost(gx, y) > 0 ? spawnCreature(s, "primordial", def, gx, y, x, y) : null;
  s.world
    .add(site, Kind, { category: "site", defId: "sanctuary" })
    .add(site, Position, { x: toFixed(x + 0.5), y: toFixed(y + 0.5) })
    .add(site, Ownership, { player: NATURE })
    .add(site, Vision, { radiusTiles: 0 })
    .add(site, Renderable, { assetKey: "sites/ancient-sanctuary", radiusTiles: 0.9 })
    .add(site, Selectable, true)
    .add(site, Sanctuary, { index, guardian: g, discoveredBy: [] });
  return site;
}

/** Units reaching an unguarded sanctuary claim its boon for their kingdom. */
export function sanctuarySystem(s: GameSession) {
  if (s.tick % CHECK_TICKS !== 0) return;
  const world = s.world;
  for (const site of world.query(Sanctuary, Position)) {
    const sc = world.get(site, Sanctuary)!;
    if (sc.guardian !== null && world.isAlive(sc.guardian)) {
      // A guardian that has strayed far from its post no longer bars the way.
      const g = world.get(sc.guardian, Position);
      const p = world.get(site, Position)!;
      if (g && Math.hypot(g.x - p.x, g.y - p.y) / 1000 < 6) continue;
    }
    const at = world.get(site, Position)!;
    for (const u of world.query(Kind, Ownership, Position)) {
      if (world.get(u, Kind)!.category !== "unit" || world.has(u, Raider)) continue;
      const owner = world.get(u, Ownership)!.player;
      if (owner < 0 || sc.discoveredBy.includes(owner) || s.players[owner]?.defeated) continue;
      const q = world.get(u, Position)!;
      if (Math.hypot(q.x - at.x, q.y - at.y) / 1000 > DISCOVER_RANGE) continue;
      discover(s, site, sc, owner);
    }
  }
}

function discover(s: GameSession, site: Entity, sc: Sanctuary, player: number) {
  const p = s.players[player]!;
  sc.discoveredBy.push(player);
  if (!p.boons.includes(sc.index)) p.boons.push(sc.index);
  const boon = primordial.boons[sc.index]!;
  s.emit({ type: "sanctuary-found", tick: s.tick, player, site, index: sc.index, boon: boon.name });
  // The presence: at most once in any game, only for a kingdom of some standing, and seldom then.
  if (s.presence === null && p.age >= PRESENCE_MIN_AGE && s.rng.fork(`presence-${s.tick}-${site}`).next() < PRESENCE_CHANCE) {
    const at = s.world.get(site, Position)!;
    s.presence = { player, site, tick: s.tick, until: s.tick + STILLNESS_SECONDS * s.ticksPerSecond, x: at.x, y: at.y };
    for (const other of s.players) s.emit({ type: "stillness", tick: s.tick, player: other.index, site, witness: other.index === player });
  }
}

/** Whether a point (fixed-point coordinates) lies in the stillness, where no blow can be struck. */
export function inStillness(s: GameSession, x: number, y: number): boolean {
  const pr = s.presence;
  return !!pr && s.tick < pr.until && Math.hypot(x - pr.x, y - pr.y) / 1000 <= STILLNESS_RADIUS;
}

/** Sanctuary card for the HUD (no lore: only what players can see). */
export function sanctuaryCard(s: GameSession, site: Entity) {
  const sc = s.world.get(site, Sanctuary);
  if (!sc) return null;
  const guarded = sc.guardian !== null && s.world.isAlive(sc.guardian);
  const boon = primordial.boons[sc.index]!;
  return {
    guarded,
    guardian: guarded ? (creatureDef(s, sc.guardian!)?.name ?? null) : null,
    /** Kingdoms that have claimed this sanctuary's boon (the HUD shows the boon only to them). */
    discoveredBy: [...sc.discoveredBy],
    boon: { name: boon.name, description: boon.description },
    still: !!s.presence && s.presence.site === site && s.tick < s.presence.until,
  };
}
