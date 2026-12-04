import { getCivilization, type Civilization } from "@aetheryon/game-config";
import {
  FixedClock,
  Footprint,
  Health,
  Kind,
  Ownership,
  Position,
  Renderable,
  Rng,
  Selectable,
  toFixed,
  Vision,
  World,
  type Entity,
} from "@aetheryon/game-engine";
import { generateMap, type GeneratedMap, type MapConfig } from "@aetheryon/map-engine";
import { terrainDef } from "@aetheryon/terrain-engine";

export type PlayerSetup = { kingdom: string; controller: "human" | "ai" };

export type GameSetup = {
  map: Partial<MapConfig>;
  players: PlayerSetup[];
  ticksPerSecond?: number;
};

export type PlayerState = {
  index: number;
  kingdom: string;
  controller: "human" | "ai";
  civ: Civilization;
  resources: Record<string, number>;
  capital: Entity;
};

/**
 * One running game: map, entities, players and the fixed-step clock.
 * Phase 1 sets up the world; later phases add systems run by `step`.
 */
export class GameSession {
  readonly world = new World();
  readonly clock: FixedClock;
  readonly rng: Rng;
  readonly generated: GeneratedMap;
  readonly players: PlayerState[] = [];

  constructor(setup: GameSetup) {
    if (setup.players.length < 1) throw new Error("at least one player is required");
    const civs = setup.players.map((p) => {
      const civ = getCivilization(p.kingdom);
      if (!civ) throw new Error(`${p.kingdom} is not playable yet`);
      return civ;
    });
    const footprint = Math.max(...civs.map((c) => c.buildings.find((b) => b.id === c.start.building)!.footprint.w));
    this.generated = generateMap({ ...setup.map, players: setup.players.length, startFootprint: footprint });
    this.rng = new Rng(`${this.generated.effectiveSeed}/session`);
    this.clock = new FixedClock(setup.ticksPerSecond ?? 20);

    setup.players.forEach((p, index) => {
      const civ = civs[index]!;
      const start = this.generated.starts[index]!;
      const capital = this.spawnBuilding(index, civ, civ.start.building, start.x, start.y);
      this.claimTerritory(index, start.x + footprint / 2, start.y + footprint / 2, 9);
      this.spawnStartingUnits(index, civ, start.x, start.y, footprint);
      this.players.push({
        index,
        kingdom: p.kingdom,
        controller: p.controller,
        civ,
        resources: { ...civ.startingResources },
        capital,
      });
    });
  }

  get map() {
    return this.generated.map;
  }

  /** Advance one simulation tick. Systems are added here phase by phase. */
  step(): void {
    // Phase 1: no simulation systems yet (construction, gathering and combat arrive in Phases 2–4).
  }

  spawnBuilding(player: number, civ: Civilization, defId: string, x: number, y: number): Entity {
    const def = civ.buildings.find((b) => b.id === defId);
    if (!def) throw new Error(`unknown building ${defId}`);
    if (!this.map.isAreaBuildable(x, y, def.footprint.w, def.footprint.h, player)) {
      throw new Error(`cannot place ${defId} at ${x},${y}`);
    }
    const e = this.world.create();
    this.world
      .add(e, Kind, { category: "building", defId })
      .add(e, Footprint, { x, y, w: def.footprint.w, h: def.footprint.h })
      .add(e, Position, { x: toFixed(x + def.footprint.w / 2), y: toFixed(y + def.footprint.h / 2) })
      .add(e, Ownership, { player })
      .add(e, Health, { current: def.maxHealth, max: def.maxHealth })
      .add(e, Vision, { radiusTiles: def.visionTiles })
      .add(e, Renderable, { assetKey: def.assetKey, radiusTiles: Math.max(def.footprint.w, def.footprint.h) / 2 })
      .add(e, Selectable, true);
    for (let yy = y; yy < y + def.footprint.h; yy++)
      for (let xx = x; xx < x + def.footprint.w; xx++) this.map.owner[this.map.idx(xx, yy)] = player;
    return e;
  }

  spawnUnit(player: number, civ: Civilization, defId: string, x: number, y: number): Entity {
    const def = civ.units.find((u) => u.id === defId);
    if (!def) throw new Error(`unknown unit ${defId}`);
    const e = this.world.create();
    this.world
      .add(e, Kind, { category: "unit", defId })
      .add(e, Position, { x: toFixed(x), y: toFixed(y) })
      .add(e, Ownership, { player })
      .add(e, Health, { current: def.maxHealth, max: def.maxHealth })
      .add(e, Vision, { radiusTiles: def.visionTiles })
      .add(e, Renderable, { assetKey: def.assetKey, radiusTiles: 0.35 })
      .add(e, Selectable, true);
    return e;
  }

  /** Units gather on walkable tiles in a ring just outside the capital's footprint. */
  private spawnStartingUnits(player: number, civ: Civilization, sx: number, sy: number, f: number) {
    const spots: [number, number][] = [];
    for (let y = sy - 1; y <= sy + f; y++)
      for (let x = sx - 1; x <= sx + f; x++) {
        const onRing = x === sx - 1 || y === sy - 1 || x === sx + f || y === sy + f;
        if (onRing && this.map.inBounds(x, y) && terrainDef(this.map.terrain[this.map.idx(x, y)]!).moveCost > 0) {
          spots.push([x, y]);
        }
      }
    let k = 0;
    for (const { unit, count } of civ.start.units)
      for (let n = 0; n < count; n++) {
        const [x, y] = spots[(k++ * 3) % spots.length]!;
        this.spawnUnit(player, civ, unit, x + 0.5, y + 0.5);
      }
  }

  private claimTerritory(player: number, cx: number, cy: number, radius: number) {
    for (let y = Math.floor(cy - radius); y <= cy + radius; y++)
      for (let x = Math.floor(cx - radius); x <= cx + radius; x++) {
        if (!this.map.inBounds(x, y) || Math.hypot(x + 0.5 - cx, y + 0.5 - cy) > radius) continue;
        const i = this.map.idx(x, y);
        if (this.map.owner[i] === -1) this.map.owner[i] = player;
      }
  }

  /** Entity at a tile position (buildings by footprint, units by radius), topmost unit first. */
  pick(tx: number, ty: number): Entity | undefined {
    let best: Entity | undefined;
    let bestD = Infinity;
    for (const e of this.world.query(Position, Renderable, Selectable)) {
      if (this.world.has(e, Footprint)) continue;
      const p = this.world.get(e, Position)!;
      const r = this.world.get(e, Renderable)!;
      const d = Math.hypot(p.x / 1000 - tx, p.y / 1000 - ty);
      if (d <= Math.max(r.radiusTiles, 0.45) && d < bestD) ((bestD = d), (best = e));
    }
    if (best !== undefined) return best;
    for (const e of this.world.query(Footprint, Selectable)) {
      const f = this.world.get(e, Footprint)!;
      if (tx >= f.x && ty >= f.y && tx < f.x + f.w && ty < f.y + f.h) return e;
    }
    return undefined;
  }

  /** Display description of an entity for the HUD. */
  describe(e: Entity) {
    const kind = this.world.get(e, Kind);
    const owner = this.world.get(e, Ownership);
    if (!kind || !owner) return null;
    const player = this.players[owner.player]!;
    const def =
      kind.category === "building"
        ? player.civ.buildings.find((b) => b.id === kind.defId)
        : player.civ.units.find((u) => u.id === kind.defId);
    const hp = this.world.get(e, Health);
    const pos = this.world.get(e, Position)!;
    return {
      entity: e,
      category: kind.category,
      name: def?.name ?? kind.defId,
      description: def?.description ?? "",
      player: owner.player,
      kingdom: player.kingdom,
      health: hp ? { current: hp.current, max: hp.max } : null,
      vision: this.world.get(e, Vision)?.radiusTiles ?? 0,
      tile: { x: Math.floor(pos.x / 1000), y: Math.floor(pos.y / 1000) },
    };
  }

  /** Population in use (units) and capacity (from buildings) for a player. */
  population(player = 0): { used: number; capacity: number } {
    const civ = this.players[player]!.civ;
    let used = 0;
    let capacity = 0;
    for (const e of this.world.query(Kind, Ownership)) {
      if (this.world.get(e, Ownership)!.player !== player) continue;
      const k = this.world.get(e, Kind)!;
      if (k.category === "unit") used += civ.units.find((u) => u.id === k.defId)?.populationCost ?? 0;
      else capacity += civ.buildings.find((b) => b.id === k.defId)?.populationCapacity ?? 0;
    }
    return { used, capacity };
  }

  capitalCentre(player = 0) {
    const p = this.world.get(this.players[player]!.capital, Position)!;
    return { x: p.x / 1000, y: p.y / 1000 };
  }
}
