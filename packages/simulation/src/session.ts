import { getCivilization, TIER_NAMES, type BuildingDef, type Civilization } from "@aetheryon/game-config";
import {
  BuildingState,
  Carrying,
  CombatState,
  Construction,
  Farming,
  FixedClock,
  Footprint,
  Gate,
  Health,
  NATURE,
  Occupation,
  Kind,
  Movement,
  Order,
  Ownership,
  Position,
  Production,
  Projectile,
  Raider,
  Renderable,
  ResearchState,
  StatusEffects,
  TowerState,
  RepairLedger,
  Rng,
  Selectable,
  toFixed,
  Vision,
  Worker,
  World,
  type Entity,
  type WorkerTask,
} from "@aetheryon/game-engine";
import { generateMap, type GeneratedMap, type MapConfig } from "@aetheryon/map-engine";
import { adjacentToRect, atTile, Pathfinder, type Goal } from "@aetheryon/pathfinding-engine";
import { DepositId, terrainDef } from "@aetheryon/terrain-engine";
import type { Command, CommandResult, GameEvent, LoggedCommand } from "./commands";
import { canAttackBuildings, combatSystem, deathSystem, projectileSystem, separationSystem, towerSystem, unitCard } from "./combat";
import { FORMATIONS, orderGroup, raidSystem } from "./military";
import { occupationSystem, victorySystem } from "./conquest";
import {
  ageName,
  beginAge,
  beginResearch,
  buildingMaxHealth,
  cancelAge,
  cancelResearch,
  civilizationSystem,
  mods,
  regenerationSystem,
  researchOptions,
  unitMaxHealth,
  unitSpeed,
} from "./civilization";
import { castSpell, magicSystem, type SpellFlash } from "./magic";
import { cancelTreaty, declareWar, Diplomacy, diplomacySystem, isEnemy, releaseVassal, respond, sendTribute, setEmbargo } from "./diplomacy";
import { createRuler, politicsSystem, propose, rulerLabel, type Ruler } from "./politics";
import { createMarket, marketSystem, trade } from "./market";
import { creatureCard, creatureDef, creatureSystem, huntStep, regrowthSystem, spawnEcosystem } from "./creatures";
import { sanctuaryCard, sanctuarySystem, spawnSanctuaries, type Presence } from "./primordial";
import { invasionSystem, trapSystem } from "./invasion";
import { aiSystem, createAiState, type AiSetup, type AiState } from "./ai";
import {
  AUTO_ASSIGN_TICKS,
  autoAssignSystem,
  cancelTraining,
  cropOf,
  DEPOSIT_RESOURCE,
  economyWorker,
  enqueueTraining,
  farmingSystem,
  growthPerTick,
  initFarm,
  nearestDropOff,
  populationSystem,
  productionSystem,
  trainingInfo,
} from "./economy";

export type Invasion = {
  /** Index of the (off-map) player who invades. */
  by: number;
  /** Seconds of game time when the host arrives. */
  atSeconds: number;
  /** Seconds of warning before it arrives. */
  warnSeconds?: number;
  from: "north" | "south" | "east" | "west";
  units: { unit: string; count: number }[];
};

export type PlayerSetup = {
  kingdom: string;
  controller: "human" | "ai";
  /** Further peoples whose buildings this player may raise (kingdom slugs; multiracial realms). */
  cultures?: string[];
  /**
   * Off-map: a host that marches in from beyond the map (campaign invaders). It has no town here,
   * is not run by the AI and does not count toward defeat or victory.
   */
  external?: boolean;
  /** A prepared start (campaign settlements): resources, standing buildings and people. */
  start?: {
    resources?: Record<string, number>;
    buildings?: { building: string; civ?: string; count: number }[];
    units?: { unit: string; civ?: string; count: number }[];
    /** A ring of walls around the town, with a gate in the middle of each side and towers inside the corners. */
    walls?: { wall: string; gate?: string; tower?: string; margin?: number };
    /** Outlying villages: small clusters of standing buildings away from the town. */
    villages?: { buildings: { building: string; civ?: string; count: number }[] }[];
  };
};

export type GameSetup = {
  map: Partial<MapConfig>;
  players: PlayerSetup[];
  ticksPerSecond?: number;
  /** Sandbox: large starting stockpiles for testing construction before gathering exists. */
  sandbox?: boolean;
  /** Extra scripted raid waves from the first rival (in addition to its AI). */
  raids?: boolean;
  /** AI kingdoms: personality and difficulty; `enabled: false` leaves rivals passive (tests). */
  ai?: AiSetup;
  /** Diplomacy: whether kingdoms begin at war (default) or at peace. */
  diplomacy?: { startAtWar?: boolean };
  /** Invasions: waves of an off-map player's units marching on player 0, at set times. */
  invasions?: Invasion[];
  /** Authored scenario content: sanctuaries placed exactly here instead of at random. */
  scenario?: { sanctuaries?: { x: number; y: number; index: number; guardian?: number | null }[] };
  /** Herds of wildlife relative to the climate's usual number (1 = usual). */
  wildlife?: number;
};

export type PlayerState = {
  index: number;
  kingdom: string;
  controller: "human" | "ai";
  civ: Civilization;
  resources: Record<string, number>;
  capital: Entity;
  /** Civilization age (1 = Settlement). Advancement arrives in Phase 6. */
  age: number;
  economy: EconomyState;
  /** No longer holds any settlement seat. */
  defeated: boolean;
  /** Completed research ids, in completion order. */
  researched: string[];
  /** Advancement into the next age, studied at the seat. */
  ageProgress: { level: number; work: number; total: number; paid: Record<string, number> } | null;
  /** Fractional production owed per resource (exact accounting). */
  produceOwed: Record<string, number>;
  /** Tick at which each spell is ready again. */
  spellReady: Record<string, number>;
  /** 0–100: how far other rulers trust this kingdom's word. */
  reputation: number;
  taxLevel: "low" | "normal" | "high";
  ruler: Ruler;
  /** Sanctuary boons claimed (sanctuary indexes). */
  boons: number[];
  /** Peoples whose buildings this player may raise; the first is its own kingdom. */
  cultures: string[];
  /** Off-map host (see PlayerSetup.external). */
  external: boolean;
  /** AI controller state (null for human players or when the AI is disabled). */
  ai: AiState | null;
};

export type EconomyPriorities = { food: number; wood: number; stone: number; iron: number; gold: number };

export type EconomyState = {
  /** Automatically give idle workers jobs according to `priorities` (0–5 each). */
  autoAssign: boolean;
  priorities: EconomyPriorities;
  /** Food owed for upkeep, in (food per minute × ticks); one unit is due per minute of ticks. */
  foodOwed: number;
  starvingTicks: number;
  growthTicks: number;
  /** Tick of the last "storage full" warning per resource (throttling). */
  storageWarned: Record<string, number>;
};

export type PlacementCheck = {
  ok: boolean;
  reasons: string[];
  /** Per-tile validity of the footprint, row-major, for the placement preview. */
  tiles: boolean[];
  w: number;
  h: number;
};

/** Seconds → ticks. */
const PATHS_PER_TICK = 12;
const REPAIR_COST_SHARE = 0.5; // full repair of a building costs half of its tier I cost
const DEMOLISH_REFUND = 0.2;
/** Planning cost of pushing through an enemy structure (forces a detour when one exists). */
const BREACH_COST = 120;
/** Longest wall line placed by one command. */
const MAX_LINE = 40;
const SANDBOX_STOCK = 5000;

/**
 * One running game: map, entities, players and the fixed-step clock. All state changes go through
 * `execute` (commands) or `step` (systems), in a fixed order, so a seed plus a command log
 * reproduces the game exactly.
 */
export class GameSession {
  readonly world = new World();
  readonly clock: FixedClock;
  readonly rng: Rng;
  readonly generated: GeneratedMap;
  readonly players: PlayerState[] = [];
  readonly commandLog: LoggedCommand[] = [];
  /** Occupancy: 0 = free, otherwise the building entity covering the tile. */
  readonly occupancy: Int32Array;
  private events: GameEvent[] = [];
  /** Index of the last player standing, once only one remains. */
  winner: number | null = null;
  /** Original size of each creature species (for regrowth). */
  readonly creatureCensus: Record<string, number> = {};
  /** Recent spell impacts (renderer effects). */
  spellFlashes: SpellFlash[] = [];
  /** Increments whenever territory ownership changes (renderers redraw borders on change). */
  territoryVersion = 0;
  /** Increments when terrain or deposits change; `dirtyTiles` lists the changed tile indices. */
  mapVersion = 0;
  readonly dirtyTiles = new Set<number>();
  private pathfinder: Pathfinder;
  private pathBudget = 0;
  /** True while systems run (commands issued by the AI then are not logged). */
  private stepping = false;
  private replayCursor = 0;

  constructor(readonly setup: GameSetup) {
    if (setup.players.length < 1) throw new Error("at least one player is required");
    const civs = setup.players.map((p) => {
      const civ = getCivilization(p.kingdom);
      if (!civ) throw new Error(`${p.kingdom} is not playable yet`);
      return civ;
    });
    const footprint = Math.max(...civs.map((c) => buildingDef(c, c.start.building).footprint.w));
    this.generated = generateMap({ ...setup.map, players: setup.players.filter((p) => !p.external).length, startFootprint: footprint });
    this.rng = new Rng(`${this.generated.effectiveSeed}/session`);
    const tps = setup.ticksPerSecond ?? 20;
    // Catch up at most one second of game time per frame on slow devices.
    this.clock = new FixedClock(tps, tps);
    this.occupancy = new Int32Array(this.map.size);
    this.pathfinder = new Pathfinder({
      width: this.map.width,
      height: this.map.height,
      cost: (x, y) => this.moveCost(x, y, this.pathPlayer, this.pathBreach),
    });

    let startIndex = 0;
    setup.players.forEach((p, index) => {
      const civ = civs[index]!;
      const start = p.external ? { x: 0, y: 0, player: index } : this.generated.starts[startIndex++]!;
      const resources = setup.sandbox
        ? Object.fromEntries(
            Object.keys({ gold: 0, wood: 0, stone: 0, food: 0, iron: 0, mana: 0, [civ.racialResource]: 0 }).map((k) => [k, SANDBOX_STOCK]),
          )
        : { ...civ.startingResources };
      this.players.push({
        index,
        kingdom: p.kingdom,
        controller: p.controller,
        civ,
        resources,
        capital: 0,
        age: 1,
        defeated: false,
        researched: [],
        ageProgress: null,
        produceOwed: {},
        spellReady: {},
        reputation: 60,
        taxLevel: "normal",
        boons: [],
        cultures: [p.kingdom, ...(p.cultures ?? []).filter((k) => k !== p.kingdom && getCivilization(k))],
        external: !!p.external,
        ruler: null as unknown as Ruler, // assigned below once the RNG exists for every player
        ai: p.controller === "ai" && !p.external && setup.ai?.enabled !== false ? createAiState(setup.ai, index) : null,
        economy: {
          autoAssign: p.controller === "ai" && setup.ai?.enabled !== false,
          priorities: { food: 3, wood: 3, stone: 2, iron: 1, gold: 1 },
          foodOwed: 0,
          starvingTicks: 0,
          growthTicks: 0,
          storageWarned: {},
        },
      });
      if (p.external) {
        this.players[index]!.resources = {};
        return;
      }
      const capital = this.spawnCompleteBuilding(index, civ.start.building, start.x, start.y);
      this.players[index]!.capital = capital;
      const def = buildingDef(civ, civ.start.building);
      this.claimTerritory(index, start.x + footprint / 2, start.y + footprint / 2, def.territoryRadius);
      if (p.start) this.prepareStart(index, p.start, start.x, start.y, footprint);
      else this.spawnStartingUnits(index, civ, start.x, start.y, footprint);
    });
    this.diplomacy = new Diplomacy(this.players.length, setup.diplomacy?.startAtWar !== false);
    // Invaders from beyond the map are at war with everyone on it.
    for (const p of this.players)
      if (p.external) for (const q of this.players) if (q !== p) this.diplomacy.rel(p.index, q.index).stance = "war";
    this.invasionUnits = (setup.invasions ?? []).map(() => []);
    this.invasionState = (setup.invasions ?? []).map(() => "waiting");
    for (const p of this.players) p.ruler = createRuler(this, p, setup.ai?.aggression ?? "balanced");
    spawnEcosystem(this);
    spawnSanctuaries(this);
  }

  /** The stillness at a sanctuary, once it has happened in this game. */
  presence: Presence | null = null;
  /** Units of each invasion wave, and how each stands. */
  invasionUnits: Entity[][] = [];
  invasionState: ("waiting" | "warned" | "marching" | "repelled")[] = [];

  /** Relations, opinions, proposals and vassalage between the kingdoms. */
  diplomacy!: Diplomacy;
  /** Shared market prices (gold per lot). */
  readonly market = createMarket();

  /** Current growth per tick of a farm's crop (0 when dormant). */
  growthNow(farm: Entity): number {
    const f = this.world.get(farm, Farming);
    return f ? growthPerTick(this, farm, cropOf(this, farm, f.crop)) : 0;
  }

  /** Speed and movement mode of anything that walks or flies (units and creatures). */
  moverStats(e: Entity): { speed: number; movement: "ground" | "flying" } | undefined {
    const u = this.unitDef(e);
    if (u) return { speed: unitSpeed(this, this.world.get(e, Ownership)?.player ?? -1, u), movement: u.movement };
    const c = creatureDef(this, e);
    return c ? { speed: c.speed, movement: c.movement } : undefined;
  }

  get map() {
    return this.generated.map;
  }

  /** Builder-ticks of work for `seconds` of construction, after the owner's build speed. */
  buildTicks(player: number, seconds: number): number {
    const p = this.players[player];
    const pct = p ? mods(p).buildSpeed : 0;
    return Math.max(1, Math.round((seconds * this.ticksPerSecond * 100) / (100 + pct)));
  }

  get tick() {
    return this.clock.tick;
  }

  get ticksPerSecond() {
    return this.clock.ticksPerSecond;
  }

  /** @internal Record a game event for the UI and other consumers. */
  emit(e: GameEvent) {
    this.events.push(e);
  }

  /** Events since the last call (UI notifications, audio, persistence). */
  drainEvents(): GameEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  // ───────────────────────── Commands ─────────────────────────

  execute(command: Command): CommandResult {
    const player = this.players[command.player];
    if (!player) return fail("unknown player");
    const result = this.apply(command);
    // Only commands from outside the simulation are recorded: AI decisions made inside `step`
    // are re-derived when the log is replayed.
    if (result.ok && !this.stepping) this.commandLog.push({ tick: this.tick, command });
    return result;
  }

  /**
   * One lockstep tick: apply the commands scheduled for the current tick (in order), then advance.
   * Clients and the server call this with the same batches, so every copy stays identical.
   */
  advance(commands: readonly Command[] = []): CommandResult[] {
    const results = commands.map((c) => this.execute(c));
    this.step();
    this.clock.tick++;
    return results;
  }

  /**
   * Rebuilds a game from its setup and external command log, up to `untilTick` (default: the
   * last logged tick). Deterministic: the result matches the original session tick for tick.
   */
  static replay(setup: GameSetup, log: readonly LoggedCommand[], untilTick?: number): GameSession {
    const s = new GameSession(setup);
    const end = untilTick ?? (log.length ? log[log.length - 1]!.tick : 0);
    s.replayTo(log, end);
    return s;
  }

  /**
   * Advances this session through `log` until `tick`, at most `maxTicks` at a time (so callers
   * can spread a long replay over several frames). Returns true once `tick` is reached.
   */
  replayTo(log: readonly LoggedCommand[], tick: number, maxTicks = Infinity): boolean {
    let i = this.replayCursor;
    // Commands logged before the current tick were already applied.
    while (i < log.length && log[i]!.tick < this.tick) i++;
    let ran = 0;
    while (this.tick < tick && ran < maxTicks) {
      const batch: Command[] = [];
      while (i < log.length && log[i]!.tick === this.tick) batch.push(log[i++]!.command);
      this.advance(batch);
      ran++;
    }
    if (this.tick === tick) while (i < log.length && log[i]!.tick === this.tick) this.execute(log[i++]!.command);
    this.replayCursor = i;
    this.drainEvents(); // replayed history is not news
    this.spellFlashes = [];
    return this.tick >= tick;
  }

  private apply(c: Command): CommandResult {
    switch (c.type) {
      case "place":
        return this.place(c);
      case "assign": {
        const target = c.target;
        if (!this.ownedBy(target, c.player) || !this.world.has(target, Footprint)) return fail("not your building");
        const workers = this.ownWorkers(c.player, c.units);
        if (workers.length === 0) return fail("select workers to assign");
        let task: WorkerTask;
        if (this.world.has(target, Construction)) task = { type: "build", target };
        else if (this.needsRepair(target)) task = { type: "repair", target };
        else if (this.world.has(target, Farming)) {
          const max = this.defOf(target)?.farming?.maxFarmers ?? 1;
          if (this.workersAssigned(target, "farm") >= max) return fail(`this farm already has ${max} farmers`);
          task = { type: "farm", target };
          for (const w of workers.slice(0, max - this.workersAssigned(target, "farm"))) this.giveTask(w, task, c.queue);
          return { ok: true };
        } else return fail("this building needs no work");
        for (const w of workers) this.giveTask(w, task, c.queue);
        return { ok: true };
      }
      case "move": {
        const workers = this.ownUnits(c.player, c.units);
        if (workers.length === 0) return fail("select units to move");
        if (!this.map.inBounds(c.x, c.y) || this.moveCost(c.x, c.y) === 0) return fail("cannot move there");
        orderGroup(this, workers, "move", c.x, c.y, undefined, "line");
        return { ok: true };
      }
      case "stop": {
        for (const u of this.ownUnits(c.player, c.units)) {
          const w = this.world.get(u, Worker);
          if (w) ((w.tasks = []), (w.state = "idle"));
          this.world.remove(u, Movement);
        }
        return { ok: true };
      }
      case "cancel":
        return this.cancel(c.player, c.building);
      case "upgrade":
        return this.upgrade(c.player, c.building, c.builders);
      case "demolish":
        return this.demolish(c.player, c.building);
      case "gather": {
        const workers = this.ownWorkers(c.player, c.units);
        if (workers.length === 0) return fail("select workers to gather");
        if (!this.map.inBounds(c.x, c.y)) return fail("outside the map");
        const i = this.map.idx(c.x, c.y);
        const deposit = this.map.deposit[i]!;
        const resource = DEPOSIT_RESOURCE[deposit];
        if (!resource || this.map.depositAmount[i] === 0) return fail("nothing to gather there");
        const owner = this.map.owner[i]!;
        if (owner !== -1 && owner !== c.player) return fail("that deposit lies in foreign territory");
        if (!workers.some((w) => nearestDropOff(this, w, resource) !== undefined)) return fail(`build a drop-off that accepts ${resource} first`);
        for (const w of workers) this.giveTask(w, { type: "gather", x: c.x, y: c.y, deposit }, c.queue);
        return { ok: true };
      }
      case "train": {
        if (!this.ownedBy(c.building, c.player)) return fail("not your building");
        const err = enqueueTraining(this, c.player, c.building, c.unit);
        return err ? fail(err) : { ok: true };
      }
      case "cancel-training": {
        if (!this.ownedBy(c.building, c.player)) return fail("not your building");
        const err = cancelTraining(this, c.player, c.building, c.index);
        return err ? fail(err) : { ok: true };
      }
      case "set-crop": {
        if (!this.ownedBy(c.farm, c.player)) return fail("not your farm");
        const f = this.world.get(c.farm, Farming);
        if (!f) return fail("not a working farm");
        if (!this.players[c.player]!.civ.crops.some((x) => x.id === c.crop)) return fail("unknown crop");
        f.nextCrop = c.crop;
        return { ok: true };
      }
      case "order": {
        const units = this.ownUnits(c.player, c.units);
        if (units.length === 0) return fail("select units to command");
        if (!units.some((u) => this.world.has(u, Order)) && c.order !== "move") return fail("only soldiers can take that order");
        const needsPoint = c.order === "move" || c.order === "attack-move" || c.order === "patrol";
        if (needsPoint && (c.x === undefined || c.y === undefined || !this.map.inBounds(c.x, c.y))) return fail("choose a point on the map");
        if (c.order === "attack") {
          if (c.target === undefined || !this.world.isAlive(c.target)) return fail("choose a target");
          const owner = this.world.get(c.target, Ownership)?.player;
          if (owner === c.player) return fail("cannot attack your own forces");
          if (owner !== undefined && !isEnemy(this, c.player, owner)) return fail(`you are not at war with ${this.players[owner]?.ruler ? rulerLabel(this.players[owner]!) : "them"} — declare war first`);
        }
        if ((c.order === "guard" || c.order === "follow") && (c.target === undefined || !this.ownedBy(c.target, c.player))) {
          return fail(`choose one of your own units or buildings to ${c.order}`);
        }
        if (c.formation && !(FORMATIONS as readonly string[]).includes(c.formation)) return fail("unknown formation");
        if (c.order === "retreat") {
          const home = this.capitalCentre(c.player);
          orderGroup(this, units, "retreat", Math.floor(home.x), Math.floor(home.y), undefined, c.formation ?? "loose");
        } else orderGroup(this, units, c.order, c.x, c.y, c.target, c.formation ?? "line");
        return { ok: true };
      }
      case "place-line":
        return this.placeLine(c);
      case "advance-age": {
        const err = beginAge(this, c.player);
        return err ? fail(err) : { ok: true };
      }
      case "cancel-age": {
        const err = cancelAge(this, c.player);
        return err ? fail(err) : { ok: true };
      }
      case "research": {
        if (!this.ownedBy(c.building, c.player)) return fail("not your building");
        const err = beginResearch(this, c.player, c.building, c.research);
        return err ? fail(err) : { ok: true };
      }
      case "cancel-research": {
        if (!this.ownedBy(c.building, c.player)) return fail("not your building");
        const err = cancelResearch(this, c.player, c.building);
        return err ? fail(err) : { ok: true };
      }
      case "cast": {
        if (this.players[c.player]!.defeated) return fail("your kingdom has fallen");
        const err = castSpell(this, c.player, c.spell, c.x, c.y);
        return err ? fail(err) : { ok: true };
      }
      case "declare-war": {
        const err = declareWar(this, c.player, c.target);
        return err ? fail(err) : { ok: true };
      }
      case "propose": {
        if (this.diplomacy.overlord[c.player] !== -1 && c.proposal !== "peace") return fail("a vassal's diplomacy is set by its overlord");
        const r = propose(this, { from: c.player, to: c.target, type: c.proposal, amount: c.amount });
        if (typeof r === "string") return fail(r);
        return { ok: true, accepted: r.accepted, message: r.reason };
      }
      case "respond": {
        const err = respond(this, c.player, c.proposal, c.accept);
        return err ? fail(err) : { ok: true };
      }
      case "tribute": {
        const err = sendTribute(this, c.player, c.target, c.amount);
        return err ? fail(err) : { ok: true };
      }
      case "embargo": {
        const err = setEmbargo(this, c.player, c.target, c.on);
        return err ? fail(err) : { ok: true };
      }
      case "cancel-treaty": {
        const err = cancelTreaty(this, c.player, c.target, c.treaty);
        return err ? fail(err) : { ok: true };
      }
      case "release-vassal": {
        const err = releaseVassal(this, c.player, c.target);
        return err ? fail(err) : { ok: true };
      }
      case "set-tax": {
        if (!["low", "normal", "high"].includes(c.level)) return fail("unknown tax level");
        this.players[c.player]!.taxLevel = c.level;
        return { ok: true };
      }
      case "market": {
        const err = trade(this, c.player, c.action, c.resource);
        return err ? fail(err) : { ok: true };
      }
      case "hunt": {
        const workers = this.ownWorkers(c.player, c.units);
        if (workers.length === 0) return fail("select workers to hunt");
        const def = this.world.isAlive(c.target) ? creatureDef(this, c.target) : undefined;
        if (!def) return fail("choose an animal to hunt");
        if (!def.huntable) return fail(`${def.name} cannot be hunted by workers — send soldiers`);
        for (const w of workers) this.giveTask(w, { type: "hunt", target: c.target }, c.queue);
        return { ok: true };
      }
      case "set-gate": {
        if (!this.ownedBy(c.building, c.player)) return fail("not your gate");
        const gate = this.world.get(c.building, Gate);
        if (!gate) return fail("not a gate");
        gate.locked = c.locked;
        return { ok: true };
      }
      case "set-rally": {
        if (!this.ownedBy(c.building, c.player)) return fail("not your building");
        if (!this.map.inBounds(c.x, c.y)) return fail("outside the map");
        const def = this.defOf(c.building);
        if (!def || def.trains.length === 0) return fail("this building does not train units");
        let prod = this.world.get(c.building, Production);
        if (!prod) this.world.add(c.building, Production, (prod = { queue: [], work: 0, blocked: null }));
        prod.rally = { x: c.x, y: c.y };
        return { ok: true };
      }
      case "adopt-culture": {
        const p = this.players[c.player]!;
        if (typeof c.civ !== "string" || !getCivilization(c.civ)) return fail("unknown people");
        if (p.cultures.includes(c.civ)) return fail("that people already builds here");
        p.cultures.push(c.civ);
        return { ok: true };
      }
      case "set-economy": {
        const eco = this.players[c.player]!.economy;
        if (c.autoAssign !== undefined) eco.autoAssign = c.autoAssign;
        for (const [k, v] of Object.entries(c.priorities ?? {})) {
          if (!(k in eco.priorities) || !Number.isInteger(v) || v < 0 || v > 5) return fail("priorities must be whole numbers from 0 to 5");
          eco.priorities[k as keyof EconomyPriorities] = v;
        }
        return { ok: true };
      }
    }
  }

  /** Validates placing a building without changing anything (drives the placement preview). */
  checkPlacement(player: number, defId: string, x: number, y: number, rotated = false, culture?: string): PlacementCheck {
    const p = this.players[player];
    const def = this.cultureCiv(player, culture)?.buildings.find((b) => b.id === defId);
    if (!p || !def) return { ok: false, reasons: ["unknown building"], tiles: [], w: 0, h: 0 };
    const rot = rotated && def.rotatable;
    if (this.players[player]!.defeated) return { ok: false, reasons: ["your kingdom has fallen"], tiles: [], w: 0, h: 0 };
    const w = rot ? def.footprint.h : def.footprint.w;
    const h = rot ? def.footprint.w : def.footprint.h;
    const reasons = new Set<string>();
    if (!def.buildable) reasons.add(`${def.name} cannot be built`);
    if (def.age > p.age) reasons.add(`requires age ${def.age}`);
    if (def.unique && this.countBuildings(player, def.id) > 0) reasons.add(`only one ${def.name} allowed`);
    const missing = this.missingResources(player, def.tiers[0]!.cost);
    if (missing) reasons.add(`not enough ${missing}`);

    const unitTiles = new Set<number>();
    for (const u of this.world.query(Position)) {
      if (this.world.has(u, Footprint)) continue;
      const pos = this.world.get(u, Position)!;
      unitTiles.add(this.map.idx(Math.floor(pos.x / 1000), Math.floor(pos.y / 1000)));
    }

    const tiles: boolean[] = [];
    let water = 100;
    let fertility = 0;
    for (let yy = y; yy < y + h; yy++)
      for (let xx = x; xx < x + w; xx++) {
        let ok = true;
        if (!this.map.inBounds(xx, yy)) {
          reasons.add("outside the map");
          tiles.push(false);
          continue;
        }
        const i = this.map.idx(xx, yy);
        const t = terrainDef(this.map.terrain[i]!);
        const owner = this.map.owner[i]!;
        if (!t.buildable) ((ok = false), reasons.add(`cannot build on ${t.name.toLowerCase()}`));
        else if (this.map.deposit[i] !== 0) ((ok = false), reasons.add("a resource deposit is in the way"));
        if (this.occupancy[i] !== 0) ((ok = false), reasons.add("another building is in the way"));
        if (unitTiles.has(i)) ((ok = false), reasons.add("units are standing there"));
        if (def.placement.ownTerritory ? owner !== player : owner !== -1 && owner !== player) {
          ok = false;
          reasons.add(def.placement.ownTerritory ? "must be inside your territory" : "cannot build in foreign territory");
        }
        water = Math.min(water, this.map.water[i]!);
        fertility += this.map.fertility[i]!;
        tiles.push(ok);
      }
    const rules = def.placement;
    if (rules.minWater !== undefined && water < rules.minWater) reasons.add("needs groundwater (build nearer to water)");
    if (rules.minFertility !== undefined && fertility / (w * h) < rules.minFertility) reasons.add("needs fertile ground");
    if (rules.nearDeposit && !this.depositNear(x, y, w, h, rules.nearDeposit.deposits, rules.nearDeposit.radius)) {
      reasons.add(`must be within ${rules.nearDeposit.radius} tiles of ${rules.nearDeposit.deposits.join(" or ")}`);
    }
    return { ok: reasons.size === 0, reasons: [...reasons], tiles, w, h };
  }

  private place(c: Extract<Command, { type: "place" }>): CommandResult {
    const check = this.checkPlacement(c.player, c.building, c.x, c.y, c.rotated, c.civ);
    if (!check.ok) return fail(check.reasons[0]!);
    const civ = this.cultureCiv(c.player, c.civ);
    if (!civ) return fail("your empire has none of that people");
    const def = buildingDef(civ, c.building);
    const tier = def.tiers[0]!;
    this.pay(c.player, tier.cost);
    const e = this.createBuildingEntity(c.player, def, c.x, c.y, check.w, check.h, c.civ);
    this.world
      .add(e, Health, { current: Math.max(1, Math.floor(tier.maxHealth / 10)), max: buildingMaxHealth(this, c.player, tier.maxHealth) })
      .add(e, Vision, { radiusTiles: 2 })
      .add(e, BuildingState, { tier: 0, invested: {} })
      .add(e, Construction, { kind: "build", targetTier: 1, work: 0, total: this.buildTicks(c.player, tier.buildSeconds), paid: { ...tier.cost } });
    this.events.push({ type: "construction-started", tick: this.tick, player: c.player, entity: e, name: def.name });
    this.sendBuilders(c.player, e, c.builders, c.queue);
    return { ok: true, entity: e };
  }

  /** Tiles of a wall line from (x1, y1) to (x2, y2): along the longer axis first, then the other (an L). */
  static lineTiles(x1: number, y1: number, x2: number, y2: number): [number, number][] {
    const out: [number, number][] = [];
    const horizontalFirst = Math.abs(x2 - x1) >= Math.abs(y2 - y1);
    const sx = Math.sign(x2 - x1);
    const sy = Math.sign(y2 - y1);
    let x = x1;
    let y = y1;
    out.push([x, y]);
    const stepX = () => {
      while (x !== x2) out.push([(x += sx), y]);
    };
    const stepY = () => {
      while (y !== y2) out.push([x, (y += sy)]);
    };
    if (horizontalFirst) (stepX(), stepY());
    else (stepY(), stepX());
    return out;
  }

  /** Validates every tile of a wall line (preview). */
  checkLine(player: number, defId: string, x1: number, y1: number, x2: number, y2: number, culture?: string) {
    const def = this.cultureCiv(player, culture)?.buildings.find((b) => b.id === defId);
    const tiles = GameSession.lineTiles(x1, y1, x2, y2).slice(0, MAX_LINE);
    const cost = def?.tiers[0]!.cost ?? {};
    const res = { ...this.players[player]!.resources };
    return tiles.map(([x, y]) => {
      const check = this.checkPlacement(player, defId, x, y, false, culture);
      // Affordability across the whole line: later segments may run out.
      const reasons = check.reasons.filter((r) => !r.startsWith("not enough"));
      let affordable = true;
      for (const [k, v] of Object.entries(cost)) if ((res[k] ?? 0) < v) affordable = false;
      if (affordable && reasons.length === 0) for (const [k, v] of Object.entries(cost)) res[k] = (res[k] ?? 0) - v;
      if (!affordable) reasons.push("not enough resources");
      return { x, y, ok: reasons.length === 0, reasons };
    });
  }

  private placeLine(c: Extract<Command, { type: "place-line" }>): CommandResult {
    const def = this.cultureCiv(c.player, c.civ)?.buildings.find((b) => b.id === c.building);
    if (!def || !def.wall) return fail("only walls can be built as a line");
    const plan = this.checkLine(c.player, c.building, c.x1, c.y1, c.x2, c.y2, c.civ).filter((t) => t.ok);
    if (plan.length === 0) return fail("no segment of that line can be built");
    let first: Entity | undefined;
    let builders = c.builders && c.builders.length > 0 ? this.ownWorkers(c.player, c.builders) : undefined;
    for (const t of plan) {
      const r = this.place({ type: "place", player: c.player, building: c.building, x: t.x, y: t.y, builders: builders ?? [], queue: first !== undefined || c.queue });
      if (!r.ok) continue;
      first ??= r.entity;
      // Without chosen builders, the worker sent to the first segment builds the whole line.
      if (!builders) {
        const w = this.world
          .query(Worker)
          .find((e) => this.world.get(e, Worker)!.tasks.some((task) => task.type === "build" && task.target === r.entity));
        builders = w === undefined ? undefined : [w];
      }
    }
    return { ok: true, entity: first, count: plan.length };
  }

  private cancel(player: number, b: Entity): CommandResult {
    if (!this.ownedBy(b, player)) return fail("not your building");
    const con = this.world.get(b, Construction);
    if (!con) return fail("nothing to cancel");
    const refund = scale(con.paid, (con.total - con.work) / con.total);
    this.earn(player, refund);
    const name = this.nameOf(b);
    if (con.kind === "build") this.removeBuilding(b);
    else {
      this.world.remove(b, Construction);
      this.releaseWorkers(b);
    }
    this.events.push({ type: "cancelled", tick: this.tick, player, name, refund });
    return { ok: true };
  }

  /** Upgrade availability and cost, for the HUD and validation. */
  upgradeInfo(b: Entity): { available: boolean; reason?: string; tier?: number; name?: string; cost?: Record<string, number>; visual?: string } {
    const kind = this.world.get(b, Kind);
    const state = this.world.get(b, BuildingState);
    const owner = this.world.get(b, Ownership);
    if (!kind || kind.category !== "building" || !state || !owner) return { available: false, reason: "not a building" };
    const def = this.defOf(b) ?? buildingDef(this.players[owner.player]!.civ, kind.defId);
    if (state.tier === 0) return { available: false, reason: "finish construction first" };
    if (this.world.has(b, Construction)) return { available: false, reason: "already upgrading" };
    const next = def.tiers[state.tier];
    if (!next) return { available: false, reason: "highest tier reached" };
    const p = this.players[owner.player]!;
    if (state.tier + 1 > p.age) return { available: false, reason: `requires the ${ageName(p.civ, state.tier + 1)} age`, tier: state.tier + 1, name: TIER_NAMES[state.tier], cost: next.cost, visual: next.visual };
    const missing = this.missingResources(owner.player, next.cost);
    return {
      available: !missing,
      reason: missing ? `not enough ${missing}` : undefined,
      tier: state.tier + 1,
      name: TIER_NAMES[state.tier],
      cost: next.cost,
      visual: next.visual,
    };
  }

  private upgrade(player: number, b: Entity, builders?: Entity[]): CommandResult {
    if (!this.ownedBy(b, player)) return fail("not your building");
    const info = this.upgradeInfo(b);
    if (!info.available) return fail(info.reason ?? "cannot upgrade");
    const def = this.defOf(b)!;
    const next = def.tiers[info.tier! - 1]!;
    this.pay(player, next.cost);
    this.world.add(b, Construction, {
      kind: "upgrade",
      targetTier: info.tier!,
      work: 0,
      total: this.buildTicks(player, next.buildSeconds),
      paid: { ...next.cost },
    });
    this.events.push({ type: "construction-started", tick: this.tick, player, entity: b, name: `${def.name} (${info.name})` });
    this.sendBuilders(player, b, builders, false);
    return { ok: true };
  }

  demolishInfo(b: Entity): { available: boolean; reason?: string; refund: Record<string, number> } {
    const owner = this.world.get(b, Ownership);
    if (!owner || !this.world.has(b, Footprint)) return { available: false, reason: "not a building", refund: {} };
    if (this.players[owner.player]!.capital === b) return { available: false, reason: "the capital cannot be demolished", refund: {} };
    if (this.world.has(b, Construction) && this.world.get(b, BuildingState)!.tier === 0) {
      return { available: false, reason: "cancel construction instead", refund: {} };
    }
    return { available: true, refund: scale(this.world.get(b, BuildingState)!.invested, DEMOLISH_REFUND) };
  }

  private demolish(player: number, b: Entity): CommandResult {
    if (!this.ownedBy(b, player)) return fail("not your building");
    const info = this.demolishInfo(b);
    if (!info.available) return fail(info.reason!);
    const con = this.world.get(b, Construction);
    const refund = add(info.refund, con ? scale(con.paid, (con.total - con.work) / con.total) : {});
    const name = this.nameOf(b);
    this.earn(player, refund);
    this.removeBuilding(b);
    this.events.push({ type: "demolished", tick: this.tick, player, name, refund });
    return { ok: true };
  }

  // ───────────────────────── Simulation step ─────────────────────────

  /** Run whole ticks without rendering (tests, servers, offline simulation). */
  runTicks(n: number): void {
    for (let i = 0; i < n; i++) {
      this.step();
      this.clock.tick++;
    }
  }

  /** Advance one tick. System order is fixed for determinism. */
  step(): void {
    this.stepping = true;
    try {
      this.runSystems();
    } finally {
      this.stepping = false;
    }
  }

  private runSystems() {
    this.pathBudget = PATHS_PER_TICK;
    aiSystem(this);
    this.workerSystem();
    creatureSystem(this);
    combatSystem(this);
    this.movementSystem();
    separationSystem(this);
    towerSystem(this);
    projectileSystem(this);
    this.constructionSystem();
    this.repairSystem();
    farmingSystem(this);
    productionSystem(this);
    populationSystem(this);
    if (this.tick % AUTO_ASSIGN_TICKS === 0) autoAssignSystem(this);
    raidSystem(this);
    civilizationSystem(this);
    diplomacySystem(this);
    politicsSystem(this);
    marketSystem(this);
    magicSystem(this);
    regenerationSystem(this);
    regrowthSystem(this);
    deathSystem(this);
    occupationSystem(this);
    invasionSystem(this);
    trapSystem(this);
    sanctuarySystem(this);
    victorySystem(this);
  }

  private workerSystem() {
    for (const e of this.world.query(Worker, Position)) {
      const w = this.world.get(e, Worker)!;
      const task = w.tasks[0];
      if (!task) {
        w.state = "idle";
        continue;
      }
      if (task.type === "move") {
        const p = this.tileOf(e);
        if (p.x === task.x && p.y === task.y && !this.world.has(e, Movement)) {
          w.tasks.shift();
          continue;
        }
        if (!this.world.has(e, Movement) && this.startPath(e, atTile(task.x, task.y)) === "unreachable") this.dropTask(e, w);
        w.state = "moving";
        continue;
      }
      if (task.type === "gather" || task.type === "farm") {
        economyWorker(this, e, w, task);
        continue;
      }
      if (task.type === "hunt") {
        huntStep(this, e, w, task);
        continue;
      }
      // build / repair
      if (!this.world.isAlive(task.target) || !this.taskStillValid(task)) {
        w.tasks.shift();
        continue;
      }
      const f = this.world.get(task.target, Footprint)!;
      if (this.isAdjacent(e, f)) {
        this.world.remove(e, Movement);
        w.state = task.type === "build" ? "building" : "repairing";
      } else {
        if (!this.world.has(e, Movement) && this.startPath(e, adjacentToRect(f.x, f.y, f.w, f.h)) === "unreachable") {
          this.dropTask(e, w);
        }
        w.state = "moving";
      }
    }
  }

  private movementSystem() {
    for (const e of this.world.query(Movement, Position)) {
      const m = this.world.get(e, Movement)!;
      const p = this.world.get(e, Position)!;
      const owner = this.world.get(e, Ownership)?.player ?? -1;
      let budget = m.speed;
      while (budget > 0 && m.next < m.path.length) {
        const [tx, ty] = m.path[m.next]!;
        if (!m.flying && m.next > 0 && this.moveCost(tx, ty, owner) === 0) {
          // Something blocks the next step. Soldiers attack an enemy structure in the way (a breach);
          // everyone else re-plans from here next tick.
          const blocker = this.occupancy[this.map.idx(tx, ty)]!;
          const cs = this.world.get(e, CombatState);
          if (cs && blocker !== 0 && this.world.get(blocker, Ownership)?.player !== owner && canAttackBuildings(this, e)) {
            cs.target = blocker;
          }
          this.world.remove(e, Movement);
          break;
        }
        const cx = Math.floor(p.x / 1000);
        const cy = Math.floor(p.y / 1000);
        const terrain = m.flying ? 10 : Math.max(10, this.moveCost(cx, cy, owner) || 10);
        const goalX = tx * 1000 + 500;
        const goalY = ty * 1000 + 500;
        const dx = goalX - p.x;
        const dy = goalY - p.y;
        const dist = Math.hypot(dx, dy);
        const reach = Math.floor((budget * 10) / terrain);
        if (dist <= reach) {
          p.x = goalX;
          p.y = goalY;
          budget -= Math.ceil((dist * terrain) / 10);
          m.next++;
        } else {
          p.x += Math.round((dx * reach) / dist);
          p.y += Math.round((dy * reach) / dist);
          budget = 0;
        }
      }
      if (this.world.has(e, Movement) && m.next >= m.path.length) this.world.remove(e, Movement);
    }
  }

  private constructionSystem() {
    for (const b of this.world.query(Construction)) {
      const con = this.world.get(b, Construction)!;
      const def = this.defOf(b)!;
      const builders = Math.min(def.maxBuilders, this.workersAt(b, "building"));
      if (builders === 0) continue;
      con.work = Math.min(con.total, con.work + builders);
      if (con.kind === "build") {
        const hp = this.world.get(b, Health)!;
        hp.current = Math.max(hp.current, Math.floor(hp.max / 10 + ((hp.max * 9) / 10) * (con.work / con.total)));
      }
      if (con.work >= con.total) this.completeConstruction(b, con, def);
    }
  }

  private completeConstruction(b: Entity, con: Construction, def: BuildingDef) {
    const owner = this.world.get(b, Ownership)!.player;
    const state = this.world.get(b, BuildingState)!;
    const tier = def.tiers[con.targetTier - 1]!;
    state.tier = con.targetTier;
    state.invested = add(state.invested, con.paid);
    const hp = this.world.get(b, Health)!;
    const maxHp = buildingMaxHealth(this, owner, tier.maxHealth);
    if (con.kind === "build") hp.current = maxHp;
    else hp.current = Math.min(maxHp, hp.current + (maxHp - hp.max));
    hp.max = maxHp;
    this.world.get(b, Vision)!.radiusTiles = tier.visionTiles;
    this.world.remove(b, Construction);
    if (con.kind === "build" && def.farming) initFarm(this, b);
    if (con.kind === "build" && def.territoryRadius > 0) {
      const f = this.world.get(b, Footprint)!;
      this.claimTerritory(owner, f.x + f.w / 2, f.y + f.h / 2, def.territoryRadius);
    }
    this.events.push(
      con.kind === "build"
        ? { type: "construction-complete", tick: this.tick, player: owner, entity: b, name: def.name }
        : { type: "upgrade-complete", tick: this.tick, player: owner, entity: b, name: def.name, tier: state.tier },
    );
  }

  private repairSystem() {
    for (const b of this.world.query(Footprint, Health, BuildingState)) {
      if (this.world.has(b, Construction)) continue;
      const repairers = this.workersAt(b, "repairing");
      if (repairers === 0) continue;
      const hp = this.world.get(b, Health)!;
      if (hp.current >= hp.max) continue;
      const def = this.defOf(b)!;
      const owner = this.world.get(b, Ownership)!.player;
      const base = def.tiers[0]!;
      const heal = Math.min(hp.max - hp.current, Math.min(def.maxBuilders, repairers) * Math.max(1, Math.ceil(hp.max / (base.buildSeconds * this.ticksPerSecond))));
      let ledger = this.world.get(b, RepairLedger);
      if (!ledger) this.world.add(b, RepairLedger, (ledger = { owed: {}, stalled: false }));
      // Accumulate fractional cost (thousandths); charge whole units once owed.
      const due: Record<string, number> = {};
      for (const [res, amount] of Object.entries(base.cost)) {
        const owed = (ledger.owed[res] ?? 0) + Math.round((amount * REPAIR_COST_SHARE * 1000 * heal) / hp.max);
        if (owed >= 1000) due[res] = Math.floor(owed / 1000);
        ledger.owed[res] = owed;
      }
      const missing = this.missingResources(owner, due);
      if (missing) {
        for (const [res, amount] of Object.entries(base.cost)) ledger.owed[res]! -= Math.round((amount * REPAIR_COST_SHARE * 1000 * heal) / hp.max);
        if (!ledger.stalled) this.events.push({ type: "repair-stalled", tick: this.tick, player: owner, entity: b, name: def.name, missing });
        ledger.stalled = true;
        continue;
      }
      ledger.stalled = false;
      this.pay(owner, due);
      for (const [res, n] of Object.entries(due)) ledger.owed[res]! -= n * 1000;
      hp.current += heal;
      if (hp.current >= hp.max) this.events.push({ type: "repair-complete", tick: this.tick, player: owner, entity: b, name: def.name });
    }
  }

  // ───────────────────────── Queries for UI ─────────────────────────

  /** Entity at a tile position (units first, then buildings by footprint). */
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
    const i = this.map.inBounds(Math.floor(tx), Math.floor(ty)) ? this.occupancy[this.map.idx(Math.floor(tx), Math.floor(ty))]! : 0;
    return i > 0 ? i : undefined;
  }

  describe(e: Entity) {
    const kind = this.world.get(e, Kind);
    const owner = this.world.get(e, Ownership);
    if (!kind || !owner) return null;
    if (kind.category === "creature") return this.describeCreature(e);
    if (kind.category === "site") return this.describeSite(e);
    const player = this.players[owner.player]!;
    const bdef = kind.category === "building" ? this.defOf(e) : undefined;
    const udef = kind.category === "unit" ? this.unitDef(e) : undefined;
    const hp = this.world.get(e, Health);
    const pos = this.world.get(e, Position)!;
    const state = this.world.get(e, BuildingState);
    const con = this.world.get(e, Construction);
    const worker = this.world.get(e, Worker);
    return {
      entity: e,
      category: kind.category,
      defId: kind.defId,
      name: bdef?.name ?? udef?.name ?? kind.defId,
      description: bdef?.description ?? udef?.description ?? "",
      player: owner.player,
      kingdom: player.kingdom,
      health: hp ? { current: hp.current, max: hp.max } : null,
      vision: this.world.get(e, Vision)?.radiusTiles ?? 0,
      tile: { x: Math.floor(pos.x / 1000), y: Math.floor(pos.y / 1000) },
      tier: state && state.tier > 0 ? { level: state.tier, name: TIER_NAMES[state.tier - 1]!, visual: bdef!.tiers[state.tier - 1]!.visual } : null,
      construction: con
        ? {
            kind: con.kind,
            progress: con.work / con.total,
            builders: this.workersAt(e, "building"),
            maxBuilders: bdef?.maxBuilders ?? 1,
            secondsLeft: Math.ceil((con.total - con.work) / Math.max(1, Math.min(bdef?.maxBuilders ?? 1, this.workersAt(e, "building"))) / this.ticksPerSecond),
          }
        : null,
      worker: worker
        ? {
            state: worker.state,
            queued: worker.tasks.length,
            job: jobLabel(worker.tasks[0]),
            carrying: (() => {
              const c = this.world.get(e, Carrying);
              return c && c.amount > 0 ? { resource: c.resource, amount: c.amount, capacity: udef?.carryCapacity ?? 0 } : null;
            })(),
          }
        : null,
      isWorker: !!worker,
      farm: (() => {
        const f = this.world.get(e, Farming);
        if (!f) return null;
        const crop = cropOf(this, e, f.crop);
        return {
          crop: crop.name,
          cropId: f.crop,
          nextCrop: f.nextCrop,
          stage: f.stage,
          growth: f.growth / 1_000_000,
          growthPerMinute: (growthPerTick(this, e, crop) * this.ticksPerSecond * 60) / 1_000_000,
          stock: f.stock,
          blighted: f.blighted,
          farmers: this.workersAssigned(e, "farm"),
          maxFarmers: bdef?.farming?.maxFarmers ?? 1,
          fertility: f.fertility,
          water: f.water,
        };
      })(),
      training: bdef && bdef.trains.length > 0 && (state?.tier ?? 0) > 0 ? trainingInfo(this, e) : null,
      rally: this.world.get(e, Production)?.rally ?? null,
      unit: kind.category === "unit" ? unitCard(this, e) : null,
      gate: this.world.get(e, Gate) ? { locked: this.world.get(e, Gate)!.locked } : null,
      tower: (() => {
        const t = state && state.tier > 0 ? bdef?.tiers[state.tier - 1]?.defense : undefined;
        return t ? { attack: t.attack, range: t.range, cooldown: t.cooldownSeconds, ammo: t.ammo ?? null, firing: this.world.get(e, TowerState)?.target != null } : null;
      })(),
      occupation: this.world.get(e, Occupation) ? { ...this.world.get(e, Occupation)! } : null,
      research: bdef && player.civ.research.some((r) => r.building === bdef.id) && (state?.tier ?? 0) > 0 ? researchOptions(this, e) : null,
      researching: (() => {
        const rs = this.world.get(e, ResearchState);
        return rs ? { id: rs.id, name: player.civ.research.find((r) => r.id === rs.id)?.name ?? rs.id, progress: rs.work / rs.total } : null;
      })(),
      isSeat: this.players[owner.player]?.capital === e || (bdef?.id === this.civOf(e)?.start.building),
      ward: this.world.get(e, StatusEffects)?.ward && this.world.get(e, StatusEffects)!.ward!.until > this.tick ? this.world.get(e, StatusEffects)!.ward!.percent : 0,
      creature: null as ReturnType<typeof creatureCard>,
      site: null as ReturnType<typeof sanctuaryCard>,
      civ: kind.civ ?? player.kingdom,
      raider: this.world.has(e, Raider),
    };
  }

  private describeCreature(e: Entity) {
    const card = creatureCard(this, e)!;
    const hp = this.world.get(e, Health)!;
    const pos = this.world.get(e, Position)!;
    return {
      entity: e,
      category: "creature" as const,
      defId: card.id,
      name: card.name,
      description: card.description,
      player: NATURE,
      kingdom: "",
      health: { current: hp.current, max: hp.max },
      vision: 0,
      tile: { x: Math.floor(pos.x / 1000), y: Math.floor(pos.y / 1000) },
      tier: null,
      construction: null,
      worker: null,
      isWorker: false,
      farm: null,
      training: null,
      rally: null,
      unit: null,
      raider: false,
      gate: null,
      tower: null,
      occupation: null,
      civ: this.world.get(e, Kind)!.civ ?? "",
      research: null,
      researching: null,
      isSeat: false,
      ward: 0,
      creature: card,
      site: null as ReturnType<typeof sanctuaryCard>,
    };
  }

  private describeSite(e: Entity) {
    const pos = this.world.get(e, Position)!;
    return {
      ...this.describeCreatureShape(e, pos),
      site: sanctuaryCard(this, e),
    };
  }

  private describeCreatureShape(e: Entity, pos: { x: number; y: number }) {
    return {
      entity: e,
      category: "site" as const,
      defId: "sanctuary",
      name: "Ancient Sanctuary",
      description: "Stone without tool marks, standing where no one remembers building anything. Reach it to claim what it holds.",
      player: NATURE,
      kingdom: "",
      health: null,
      vision: 0,
      tile: { x: Math.floor(pos.x / 1000), y: Math.floor(pos.y / 1000) },
      tier: null,
      construction: null,
      worker: null,
      isWorker: false,
      farm: null,
      training: null,
      rally: null,
      unit: null,
      raider: false,
      gate: null,
      tower: null,
      occupation: null,
      civ: "",
      research: null,
      researching: null,
      isSeat: false,
      ward: 0,
      creature: null as ReturnType<typeof creatureCard>,
    };
  }

  /** Population in use (units) and capacity (from completed buildings). */
  population(player = 0): { used: number; capacity: number } {
    const civ = this.players[player]!.civ;
    let used = 0;
    let capacity = 0;
    for (const e of this.world.query(Kind, Ownership)) {
      if (this.world.get(e, Ownership)!.player !== player) continue;
      const k = this.world.get(e, Kind)!;
      if (k.category === "unit") {
        if (!this.world.has(e, Raider)) used += civ.units.find((u) => u.id === k.defId)?.populationCost ?? 0;
      } else {
        const tier = this.world.get(e, BuildingState)?.tier ?? 0;
        if (tier > 0) capacity += civ.buildings.find((b) => b.id === k.defId)?.tiers[tier - 1]?.populationCapacity ?? 0;
      }
    }
    return { used, capacity };
  }

  /** Storage limit per stored resource, including research bonuses. */
  storageCapacity(player = 0): number {
    return Math.round((this.baseStorage(player) * (100 + mods(this.players[player]!).storage)) / 100);
  }

  private baseStorage(player: number): number {
    const civ = this.players[player]!.civ;
    let cap = 0;
    for (const e of this.world.query(Kind, Ownership, BuildingState)) {
      if (this.world.get(e, Ownership)!.player !== player) continue;
      const tier = this.world.get(e, BuildingState)!.tier;
      if (tier > 0) cap += civ.buildings.find((b) => b.id === this.world.get(e, Kind)!.defId)?.tiers[tier - 1]?.storage ?? 0;
    }
    return cap;
  }

  capitalCentre(player = 0) {
    const p = this.world.get(this.players[player]!.capital, Position);
    // Off-map hosts have no seat here: treat the map centre as theirs.
    if (!p) return { x: this.map.width / 2, y: this.map.height / 2 };
    return { x: p.x / 1000, y: p.y / 1000 };
  }

  countBuildings(player: number, defId: string): number {
    return this.world
      .query(Kind, Ownership, Footprint)
      .filter((e) => this.world.get(e, Ownership)!.player === player && this.world.get(e, Kind)!.defId === defId).length;
  }

  /** Order-stable digest of simulation state, for determinism tests and save validation. */
  checksum(): string {
    let h = 2166136261;
    const w = this.world;
    const mix = (n: number) => {
      h ^= n & 0xffffffff;
      h = Math.imul(h, 16777619);
    };
    mix(this.tick);
    for (const e of this.world.query()) {
      mix(e);
      const p = w.get(e, Position);
      if (p) (mix(p.x), mix(p.y));
      const hp = w.get(e, Health);
      if (hp) (mix(hp.current), mix(hp.max));
      const c = w.get(e, Construction);
      if (c) (mix(c.work), mix(c.total));
      const s = w.get(e, BuildingState);
      if (s) mix(s.tier);
    }
    for (const p of this.players) {
      for (const k of Object.keys(p.resources).sort()) mix(p.resources[k]!);
      mix(p.economy.foodOwed);
      mix(p.age);
      mix(p.reputation);
      mix(p.researched.length);
      mix(p.ageProgress?.work ?? -1);
      mix(p.economy.starvingTicks);
      mix(p.economy.growthTicks);
      for (const b of p.boons) mix(b + 77);
    }
    for (const r of this.diplomacy.relations.values()) mix(r.stance === "war" ? 1 : r.stance === "alliance" ? 2 : 3), mix(r.trade ? 1 : 0);
    for (const row of this.diplomacy.opinion) for (const v of row) mix(v + 1000);
    return (h >>> 0).toString(16).padStart(8, "0") + this.map.checksum();
  }

  // ───────────────────────── Internals ─────────────────────────

  /**
   * Movement cost for a unit of `player`: 0 where blocked by terrain or a building. The owner's own
   * open gates are passable. With `breach`, enemy structures count as very expensive but passable, so
   * soldiers plan a route through a wall and attack whatever blocks them.
   */
  moveCost(x: number, y: number, player = -1, breach = false): number {
    if (!this.map.inBounds(x, y)) return 0;
    const i = this.map.idx(x, y);
    const terrain = terrainDef(this.map.terrain[i]!).moveCost;
    const b = this.occupancy[i]!;
    if (b === 0) return terrain;
    if (this.defOf(b)?.passable) return terrain;
    const owner = this.world.get(b, Ownership)?.player;
    const gate = this.world.get(b, Gate);
    if (gate && owner === player && !gate.locked && (this.world.get(b, BuildingState)?.tier ?? 0) > 0) return terrain || 10;
    if (breach && owner !== undefined && player >= 0 && isEnemy(this, player, owner) && terrain > 0) return BREACH_COST;
    return 0;
  }

  /** @internal player and breach mode for the pathfinder's cost callback during one search. */
  private pathPlayer = -1;
  private pathBreach = false;

  /**
   * Plans a path for a unit. Path searches are budgeted per tick ("deferred" = retry next tick) so a
   * burst of orders never stalls a frame.
   */
  /** @internal used by system modules */
  startPath(e: Entity, goal: Goal, opts: { breach?: boolean } = {}): "moving" | "arrived" | "deferred" | "unreachable" {
    const { x, y } = this.tileOf(e);
    if (goal.reached(x, y)) return "arrived";
    const def0 = this.moverStats(e);
    if (def0?.movement === "flying") {
      // Flying units travel in a straight line over terrain, rivers and walls.
      const gx = Math.max(0, Math.min(this.map.width - 1, Math.round(goal.hx)));
      const gy = Math.max(0, Math.min(this.map.height - 1, Math.round(goal.hy)));
      this.world.add(e, Movement, { path: [[x, y], [gx, gy]], next: 1, speed: Math.round(def0.speed / this.ticksPerSecond), flying: true });
      return "moving";
    }
    if (this.pathBudget <= 0) return "deferred";
    this.pathBudget--;
    this.pathPlayer = this.world.get(e, Ownership)?.player ?? -1;
    this.pathBreach = !!opts.breach;
    const r = this.pathfinder.find(x, y, goal);
    this.pathBreach = false;
    if (!r) {
      this.events.push({ type: "unreachable", tick: this.tick, player: this.world.get(e, Ownership)!.player, unit: e });
      return "unreachable";
    }
    this.world.add(e, Movement, { path: r.path, next: 1, speed: Math.round((def0?.speed ?? 2000) / this.ticksPerSecond) });
    return "moving";
  }

  /** @internal used by system modules */
  giveTask(w: Entity, task: WorkerTask, queue = false) {
    const worker = this.world.get(w, Worker)!;
    if (queue && worker.tasks.length > 0) worker.tasks.push(task);
    else {
      worker.tasks = [task];
      this.world.remove(w, Movement);
    }
  }

  /** @internal used by system modules */
  dropTask(e: Entity, w: { tasks: WorkerTask[]; state: string }) {
    w.tasks.shift();
    this.world.remove(e, Movement);
  }

  private taskStillValid(task: Extract<WorkerTask, { target: number }>): boolean {
    if (task.type === "build") return this.world.has(task.target, Construction);
    return this.needsRepair(task.target);
  }

  private needsRepair(b: Entity): boolean {
    const hp = this.world.get(b, Health);
    return !!hp && hp.current < hp.max && !this.world.has(b, Construction) && (this.world.get(b, BuildingState)?.tier ?? 0) > 0;
  }

  /** Sends the given builders, or the nearest idle worker when none are given. */
  private sendBuilders(player: number, b: Entity, builders: Entity[] | undefined, queue = false) {
    const task: WorkerTask = { type: "build", target: b };
    const chosen = builders && builders.length > 0 ? this.ownWorkers(player, builders) : this.nearestIdleWorker(player, b);
    for (const w of chosen) this.giveTask(w, task, queue);
  }

  private nearestIdleWorker(player: number, b: Entity): Entity[] {
    const target = this.world.get(b, Position)!;
    let best: Entity | undefined;
    let bestD = Infinity;
    for (const e of this.world.query(Worker, Ownership, Position)) {
      if (this.world.get(e, Ownership)!.player !== player || this.world.get(e, Worker)!.tasks.length > 0) continue;
      const p = this.world.get(e, Position)!;
      const d = Math.hypot(p.x - target.x, p.y - target.y);
      if (d < bestD) ((bestD = d), (best = e));
    }
    return best === undefined ? [] : [best];
  }

  /** Workers whose current task targets `b` and who are in `state` (on site). */
  workersAt(b: Entity, state: "building" | "repairing" | "farming"): number {
    let n = 0;
    for (const e of this.world.query(Worker)) {
      const w = this.world.get(e, Worker)!;
      const t = w.tasks[0];
      if (w.state === state && t && "target" in t && t.target === b) n++;
    }
    return n;
  }

  /** Workers assigned to `b` (current task), wherever they are. */
  workersAssigned(b: Entity, type: "build" | "repair" | "farm"): number {
    let n = 0;
    for (const e of this.world.query(Worker)) {
      const t = this.world.get(e, Worker)!.tasks[0];
      if (t && t.type === type && t.target === b) n++;
    }
    return n;
  }

  /** @internal used by system modules */
  releaseWorkers(b: Entity) {
    for (const e of this.world.query(Worker)) {
      const w = this.world.get(e, Worker)!;
      w.tasks = w.tasks.filter((t) => !("target" in t) || t.target !== b);
    }
  }

  /** @internal used by system modules */
  isAdjacent(e: Entity, f: { x: number; y: number; w: number; h: number }): boolean {
    const { x, y } = this.tileOf(e);
    return adjacentToRect(f.x, f.y, f.w, f.h).reached(x, y) && !this.world.has(e, Movement);
  }

  /** @internal used by system modules */
  tileOf(e: Entity) {
    const p = this.world.get(e, Position)!;
    return { x: Math.floor(p.x / 1000), y: Math.floor(p.y / 1000) };
  }

  private depositNear(x: number, y: number, w: number, h: number, kinds: string[], radius: number): boolean {
    const ids = new Set(kinds.map((k) => DepositId[k]));
    for (let yy = y - radius; yy < y + h + radius; yy++)
      for (let xx = x - radius; xx < x + w + radius; xx++) {
        if (!this.map.inBounds(xx, yy)) continue;
        if (ids.has(this.map.deposit[this.map.idx(xx, yy)]!)) return true;
      }
    return false;
  }

  private createBuildingEntity(player: number, def: BuildingDef, x: number, y: number, w: number, h: number, culture?: string): Entity {
    const e = this.world.create();
    this.world
      .add(e, Kind, { category: "building", defId: def.id, civ: culture && this.cultureCiv(player, culture) ? culture : this.players[player]!.kingdom })
      .add(e, Footprint, { x, y, w, h })
      .add(e, Position, { x: toFixed(x + w / 2), y: toFixed(y + h / 2) })
      .add(e, Ownership, { player })
      .add(e, Renderable, { assetKey: def.assetKey, radiusTiles: Math.max(w, h) / 2 })
      .add(e, Selectable, true);
    for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) this.occupancy[this.map.idx(xx, yy)] = e;
    if (def.gate) this.world.add(e, Gate, { locked: false });
    return e;
  }

  private spawnCompleteBuilding(player: number, defId: string, x: number, y: number, culture?: string): Entity {
    const def = buildingDef(this.cultureCiv(player, culture) ?? this.players[player]!.civ, defId);
    if (!this.map.isAreaBuildable(x, y, def.footprint.w, def.footprint.h, player)) throw new Error(`cannot place ${defId} at ${x},${y}`);
    const t = def.tiers[0]!;
    const e = this.createBuildingEntity(player, def, x, y, def.footprint.w, def.footprint.h, culture);
    const maxHp = buildingMaxHealth(this, player, t.maxHealth);
    this.world
      .add(e, Health, { current: maxHp, max: maxHp })
      .add(e, Vision, { radiusTiles: t.visionTiles })
      .add(e, BuildingState, { tier: 1, invested: { ...t.cost } });
    return e;
  }

  /** @internal used by system modules */
  removeBuilding(b: Entity) {
    const f = this.world.get(b, Footprint)!;
    for (let yy = f.y; yy < f.y + f.h; yy++)
      for (let xx = f.x; xx < f.x + f.w; xx++) {
        const i = this.map.idx(xx, yy);
        if (this.occupancy[i] === b) this.occupancy[i] = 0;
      }
    this.releaseWorkers(b);
    this.world.destroy(b);
  }

  spawnUnit(player: number, defId: string, x: number, y: number, culture?: string): Entity {
    const civ = this.cultureCiv(player, culture) ?? this.players[player]!.civ;
    const def = civ.units.find((u) => u.id === defId);
    if (!def) throw new Error(`unknown unit ${defId}`);
    const e = this.world.create();
    this.world
      .add(e, Kind, { category: "unit", defId, civ: civ === this.players[player]!.civ ? this.players[player]!.kingdom : culture! })
      .add(e, Position, { x: toFixed(x), y: toFixed(y) })
      .add(e, Ownership, { player })
      .add(e, Health, { current: unitMaxHealth(this, player, def), max: unitMaxHealth(this, player, def) })
      .add(e, Vision, { radiusTiles: def.visionTiles })
      .add(e, Renderable, { assetKey: def.assetKey, radiusTiles: 0.35 })
      .add(e, Selectable, true);
    if (def.role === "worker") this.world.add(e, Worker, { tasks: [], state: "idle" });
    else if (def.combat) {
      this.world.add(e, Order, { type: "idle" });
      this.world.add(e, CombatState, { cooldown: 0, healCooldown: 0, target: null, chaseX: -1, chaseY: -1, lastHit: -1000 });
    }
    return e;
  }

  /** The civilization of one of a player's cultures (its own by default). */
  cultureCiv(player: number, culture?: string): Civilization | undefined {
    const p = this.players[player];
    if (!p) return undefined;
    if (!culture || culture === p.kingdom) return p.civ;
    return p.cultures.includes(culture) ? getCivilization(culture) : undefined;
  }

  /** Raises a prepared settlement around the seat: standing buildings, resources and people. */
  private prepareStart(player: number, start: NonNullable<PlayerSetup["start"]>, sx: number, sy: number, f: number) {
    const p = this.players[player]!;
    if (start.resources) p.resources = { ...start.resources };
    for (const b of start.buildings ?? []) {
      const civ = this.cultureCiv(player, b.civ);
      const def = civ?.buildings.find((d) => d.id === b.building);
      if (!civ || !def) continue;
      for (let n = 0; n < b.count; n++) {
        const spot = this.freeSpot(player, def, sx + f / 2, sy + f / 2, b.civ);
        if (!spot) break;
        const e = this.spawnCompleteBuilding(player, def.id, spot.x, spot.y, b.civ);
        if (def.farming) initFarm(this, e);
      }
    }
    if (start.walls) this.raiseWalls(player, start.walls);
    (start.villages ?? []).forEach((v, i) => this.raiseVillage(player, v.buildings, sx + f / 2, sy + f / 2, i));
    const spots: [number, number][] = [];
    for (let r = 1; r < 6 && spots.length < 120; r++)
      for (let y = sy - r; y <= sy + f - 1 + r; y++)
        for (let x = sx - r; x <= sx + f - 1 + r; x++) {
          const onRing = x === sx - r || y === sy - r || x === sx + f - 1 + r || y === sy + f - 1 + r;
          if (onRing && this.moveCost(x, y) > 0 && this.occupancy[this.map.idx(x, y)] === 0) spots.push([x, y]);
        }
    let k = 0;
    for (const u of start.units ?? []) {
      const civ = this.cultureCiv(player, u.civ);
      if (!civ?.units.some((d) => d.id === u.unit) || spots.length === 0) continue;
      for (let n = 0; n < u.count; n++) {
        const [x, y] = spots[(k++ * 7) % spots.length]!;
        this.spawnUnit(player, u.unit, x + 0.5, y + 0.5, u.civ);
      }
    }
  }

  /** A standing building stands where only the ground allows it (cost, age and territory do not apply). */
  private groundAllows(player: number, defId: string, x: number, y: number, civ?: string, anywhere = false) {
    const check = this.checkPlacement(player, defId, x, y, false, civ);
    return check.reasons.every((rs) => rs.startsWith("not enough") || rs.startsWith("requires age") || rs.startsWith("only one") || (anywhere && rs === "must be inside your territory"));
  }

  /** Walls around the player's standing town: a ring with gates at the middle of each side and towers inside the corners. */
  private raiseWalls(player: number, w: NonNullable<NonNullable<PlayerSetup["start"]>["walls"]>) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const e of this.world.query(Ownership, Position)) {
      const k = this.world.get(e, Kind);
      if (k?.category !== "building" || this.world.get(e, Ownership)!.player !== player) continue;
      const fp = this.world.get(e, Footprint);
      if (!fp) continue;
      minX = Math.min(minX, fp.x);
      minY = Math.min(minY, fp.y);
      maxX = Math.max(maxX, fp.x + fp.w - 1);
      maxY = Math.max(maxY, fp.y + fp.h - 1);
    }
    if (!Number.isFinite(minX)) return;
    const m = w.margin ?? 3;
    const x0 = Math.max(1, minX - m);
    const y0 = Math.max(1, minY - m);
    const x1 = Math.min(this.map.width - 2, maxX + m);
    const y1 = Math.min(this.map.height - 2, maxY + m);
    const midX = Math.floor((x0 + x1) / 2);
    const midY = Math.floor((y0 + y1) / 2);
    const place = (id: string, x: number, y: number) => {
      if (this.groundAllows(player, id, x, y)) this.spawnCompleteBuilding(player, id, x, y);
    };
    for (let x = x0; x <= x1; x++)
      for (const y of [y0, y1]) place(w.gate && x === midX ? w.gate : w.wall, x, y);
    for (let y = y0 + 1; y < y1; y++)
      for (const x of [x0, x1]) place(w.gate && y === midY ? w.gate : w.wall, x, y);
    if (w.tower)
      for (const [x, y] of [
        [x0 + 1, y0 + 1],
        [x1 - 2, y0 + 1],
        [x0 + 1, y1 - 2],
        [x1 - 2, y1 - 2],
      ] as const)
        place(w.tower, x, y);
  }

  /** An outlying village at a set distance from the town, in a direction fixed by its index. */
  private raiseVillage(player: number, buildings: { building: string; civ?: string; count: number }[], cx: number, cy: number, index: number) {
    const angle = index * 2.399 + (this.map.width % 7);
    const dist = Math.min(this.map.width, this.map.height) * (0.22 + 0.06 * (index % 3));
    const vx = Math.max(4, Math.min(this.map.width - 5, cx + Math.cos(angle) * dist));
    const vy = Math.max(4, Math.min(this.map.height - 5, cy + Math.sin(angle) * dist));
    for (const b of buildings) {
      const civ = this.cultureCiv(player, b.civ);
      const def = civ?.buildings.find((d) => d.id === b.building);
      if (!def) continue;
      for (let n = 0; n < b.count; n++) {
        const spot = this.freeSpot(player, def, vx, vy, b.civ, true);
        if (!spot) break;
        const e = this.spawnCompleteBuilding(player, def.id, spot.x, spot.y, b.civ);
        if (def.farming) initFarm(this, e);
      }
    }
  }

  /** A buildable spot for a standing building near (cx, cy), spiralling outward (deterministic). */
  private freeSpot(player: number, def: BuildingDef, cx: number, cy: number, civ?: string, anywhere = false): { x: number; y: number } | null {
    for (let r = 2; r < 24; r++)
      for (let dy = -r; dy <= r; dy++)
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const x = Math.floor(cx + dx - def.footprint.w / 2);
          const y = Math.floor(cy + dy - def.footprint.h / 2);
          // Prepared buildings stand already: only the ground has to allow them.
          if (this.groundAllows(player, def.id, x, y, civ, anywhere)) return { x, y };
        }
    return null;
  }

  private spawnStartingUnits(player: number, civ: Civilization, sx: number, sy: number, f: number) {
    const spots: [number, number][] = [];
    for (let y = sy - 1; y <= sy + f; y++)
      for (let x = sx - 1; x <= sx + f; x++) {
        const onRing = x === sx - 1 || y === sy - 1 || x === sx + f || y === sy + f;
        if (onRing && this.moveCost(x, y) > 0) spots.push([x, y]);
      }
    let k = 0;
    for (const { unit, count } of civ.start.units)
      for (let n = 0; n < count; n++) {
        const [x, y] = spots[(k++ * 3) % spots.length]!;
        this.spawnUnit(player, unit, x + 0.5, y + 0.5);
      }
  }

  /** @internal used by system modules */
  claimTerritory(player: number, cx: number, cy: number, radius: number) {
    this.territoryVersion++;
    for (let y = Math.floor(cy - radius); y <= cy + radius; y++)
      for (let x = Math.floor(cx - radius); x <= cx + radius; x++) {
        if (!this.map.inBounds(x, y) || Math.hypot(x + 0.5 - cx, y + 0.5 - cy) > radius) continue;
        const i = this.map.idx(x, y);
        if (this.map.owner[i] === -1) this.map.owner[i] = player;
      }
  }

  /** @internal used by system modules */
  ownedBy(e: Entity, player: number) {
    return this.world.isAlive(e) && this.world.get(e, Ownership)?.player === player;
  }

  /** @internal used by system modules */
  ownUnits(player: number, units: Entity[]) {
    return [...new Set(units)].filter((u) => this.ownedBy(u, player) && !this.world.has(u, Footprint)).sort((a, b) => a - b);
  }

  /** @internal used by system modules */
  ownWorkers(player: number, units: Entity[]) {
    return this.ownUnits(player, units).filter((u) => this.world.has(u, Worker));
  }

  /** @internal used by system modules */
  unitDef(e: Entity) {
    const k = this.world.get(e, Kind);
    if (!k) return undefined;
    return this.civOf(e)?.units.find((u) => u.id === k.defId);
  }

  /** Civilization that made an entity (captured buildings keep their original culture). */
  civOf(e: Entity): Civilization | undefined {
    const k = this.world.get(e, Kind);
    if (k?.civ) return getCivilization(k.civ);
    const o = this.world.get(e, Ownership);
    return o ? this.players[o.player]?.civ : undefined;
  }

  defOf(b: Entity): BuildingDef | undefined {
    const k = this.world.get(b, Kind);
    return k && k.category === "building" ? this.civOf(b)?.buildings.find((d) => d.id === k.defId) : undefined;
  }

  /** @internal used by system modules */
  nameOf(b: Entity) {
    return this.defOf(b)?.name ?? "building";
  }

  /** First resource the player lacks for `cost`, or null if affordable. */
  missingResources(player: number, cost: Record<string, number>): string | null {
    const res = this.players[player]!.resources;
    for (const [k, v] of Object.entries(cost)) if ((res[k] ?? 0) < v) return k;
    return null;
  }

  /** @internal used by system modules */
  pay(player: number, cost: Record<string, number>) {
    const res = this.players[player]!.resources;
    for (const [k, v] of Object.entries(cost)) res[k] = (res[k] ?? 0) - v;
  }

  /** @internal used by system modules */
  earn(player: number, amount: Record<string, number>) {
    const res = this.players[player]!.resources;
    for (const [k, v] of Object.entries(amount)) res[k] = (res[k] ?? 0) + v;
  }
}

const DEPOSIT_JOB: Record<string, string> = { wood: "Lumberjack", stone: "Quarrier", iron: "Miner", gold: "Miner", crystals: "Crystal cutter", herbs: "Herbalist", food: "Hunter or fisher", leather: "Skinner" };

/** Occupation shown for a worker's current task. */
function jobLabel(t: WorkerTask | undefined): string {
  if (!t) return "Idle";
  switch (t.type) {
    case "build":
      return "Builder";
    case "repair":
      return "Builder (repair)";
    case "farm":
      return "Farmer";
    case "move":
      return "Travelling";
    case "gather":
      return DEPOSIT_JOB[DEPOSIT_RESOURCE[t.deposit] ?? ""] ?? "Gatherer";
    case "hunt":
      return "Hunter";
  }
}

function buildingDef(civ: Civilization, id: string): BuildingDef {
  const d = civ.buildings.find((b) => b.id === id);
  if (!d) throw new Error(`unknown building ${id}`);
  return d;
}

const fail = (reason: string): CommandResult => ({ ok: false, reason });

function scale(cost: Record<string, number>, f: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(cost)) {
    const n = Math.floor(v * f);
    if (n > 0) out[k] = n;
  }
  return out;
}

function add(a: Record<string, number>, b: Record<string, number>): Record<string, number> {
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = (out[k] ?? 0) + v;
  return out;
}
