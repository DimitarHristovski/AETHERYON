/**
 * Civilization development: ages, research and its effects, and buildings that produce resources
 * (racial resources, mana). Everything a research effect changes is read through `mods(player)`, so
 * systems never hard-code bonuses.
 */
import { primordial, type AgeDef, type Civilization, type Combat, type ResearchDef, type UnitDef } from "@aetheryon/game-config";
import { BuildingState, CombatState, Construction, Footprint, Health, Kind, Ownership, ResearchState, type Entity } from "@aetheryon/game-engine";
import { storageLimit } from "./economy";
import type { GameSession, PlayerState } from "./session";

export type Mods = {
  gather: Record<string, number>;
  cropGrowth: number;
  buildingHealth: number;
  storage: number;
  towerAttack: number;
  trainSpeed: number;
  carry: number;
  spells: Set<string>;
  /** Percent of max health regained every 10 s (racial regeneration). */
  regeneration: number;
  /** Percent change to food upkeep (−100 = none). */
  upkeep: number;
  /** Percent change to spell mana costs. */
  spellCost: number;
  /** Extra attack percent while below half health (rage). */
  woundedAttack: number;
  /** Percent change to construction speed. */
  buildSpeed: number;
  /** Per unit id: stat bonuses from research and traits. */
  unit: Map<string, { attack: number; armor: number; magicResist: number; maxHealth: number; range: number; speed: number }>;
};

const EMPTY_UNIT = { attack: 0, armor: 0, magicResist: 0, maxHealth: 0, range: 0, speed: 0 };

/** Sums the effects of the civilization's permanent traits and every completed research. */
export function computeMods(civ: Civilization, researched: string[], boons: readonly number[] = []): Mods {
  const m: Mods = {
    gather: {},
    cropGrowth: 0,
    buildingHealth: 0,
    storage: 0,
    towerAttack: 0,
    trainSpeed: 0,
    carry: 0,
    spells: new Set(),
    regeneration: 0,
    upkeep: 0,
    spellCost: 0,
    woundedAttack: 0,
    buildSpeed: 0,
    unit: new Map(),
  };
  const sources = [
    ...civ.traits.map((t) => t.effects),
    ...researched.map((id) => civ.research.find((x) => x.id === id)?.effects ?? []),
    ...boons.map((i) => primordial.boons[i]?.effects ?? []),
  ];
  for (const effects of sources) {
    for (const e of effects) {
      switch (e.type) {
        case "gather":
          m.gather[e.resource] = (m.gather[e.resource] ?? 0) + e.percent;
          break;
        case "crop-growth":
          m.cropGrowth += e.percent;
          break;
        case "building-health":
          m.buildingHealth += e.percent;
          break;
        case "storage":
          m.storage += e.percent;
          break;
        case "tower-attack":
          m.towerAttack += e.amount;
          break;
        case "train-speed":
          m.trainSpeed += e.percent;
          break;
        case "carry":
          m.carry += e.amount;
          break;
        case "unlock-spell":
          m.spells.add(e.spell);
          break;
        case "regeneration":
          m.regeneration += e.percent;
          break;
        case "upkeep":
          m.upkeep += e.percent;
          break;
        case "spell-cost":
          m.spellCost += e.percent;
          break;
        case "wounded-attack":
          m.woundedAttack += e.percent;
          break;
        case "build-speed":
          m.buildSpeed += e.percent;
          break;
        case "unit-stat":
          for (const u of civ.units) {
            if (!e.units.includes(u.id) && !e.tags.some((t) => u.tags.includes(t))) continue;
            const cur = { ...(m.unit.get(u.id) ?? EMPTY_UNIT) };
            cur[e.stat] += e.amount;
            m.unit.set(u.id, cur);
          }
          break;
      }
    }
  }
  return m;
}

const modsCache = new WeakMap<PlayerState, { key: string; mods: Mods }>();

export function mods(p: PlayerState): Mods {
  const key = `${p.researched.join(",")}|${p.boons.join(",")}`;
  const hit = modsCache.get(p);
  if (hit && hit.key === key) return hit.mods;
  const m = computeMods(p.civ, p.researched, p.boons);
  modsCache.set(p, { key, mods: m });
  return m;
}

/** A unit's combat stats after its owner's research. */
export function effectiveCombat(s: GameSession, owner: number, def: UnitDef): Combat | undefined {
  const c = def.combat;
  const p = s.players[owner];
  if (!c || !p) return c;
  const bonus = mods(p).unit.get(def.id);
  if (!bonus) return c;
  return {
    ...c,
    attack: Math.max(0, c.attack + bonus.attack),
    armor: Math.max(0, c.armor + bonus.armor),
    magicResist: Math.max(0, Math.min(90, c.magicResist + bonus.magicResist)),
    range: c.range + bonus.range,
  };
}

/** Movement speed of a unit for its owner (base + traits and research), never below a crawl. */
export function unitSpeed(s: GameSession, owner: number, def: UnitDef): number {
  const p = s.players[owner];
  return Math.max(300, def.speed + (p ? (mods(p).unit.get(def.id)?.speed ?? 0) : 0));
}

/** Food a unit eats per minute for its owner (racial upkeep applied, rounded up when any is due). */
export function unitUpkeep(s: GameSession, owner: number, def: UnitDef): number {
  const p = s.players[owner];
  const pct = p ? mods(p).upkeep : 0;
  if (pct <= -100) return 0;
  return Math.max(0, Math.round((def.foodPerMinute * (100 + pct)) / 100));
}

/** Mana a spell costs a player. */
export function spellMana(p: PlayerState, base: number): number {
  return Math.max(1, Math.round((base * (100 + mods(p).spellCost)) / 100));
}

const REGEN_TICKS_SECONDS = 10;
const REGEN_HALT_SECONDS = 10;

/** Racial regeneration: every 10 s units heal a share of their health unless struck by magic lately. */
export function regenerationSystem(s: GameSession) {
  if (s.tick % (REGEN_TICKS_SECONDS * s.ticksPerSecond) !== 0) return;
  for (const p of s.players) {
    const pct = mods(p).regeneration;
    if (pct <= 0) continue;
    for (const e of s.world.query(Health, Ownership, Kind)) {
      if (s.world.get(e, Ownership)!.player !== p.index || s.world.get(e, Kind)!.category !== "unit") continue;
      const hp = s.world.get(e, Health)!;
      if (hp.current <= 0 || hp.current >= hp.max) continue;
      const hit = s.world.get(e, CombatState)?.magicHit;
      if (hit !== undefined && s.tick - hit < REGEN_HALT_SECONDS * s.ticksPerSecond) continue;
      hp.current = Math.min(hp.max, hp.current + Math.max(1, Math.floor((hp.max * pct) / 100)));
    }
  }
}

/** Max health of a unit for its owner (base + research). */
export function unitMaxHealth(s: GameSession, owner: number, def: UnitDef): number {
  const p = s.players[owner];
  return Math.max(1, def.maxHealth + (p ? (mods(p).unit.get(def.id)?.maxHealth ?? 0) : 0));
}

/** Max health of a building tier for its owner (base × research). */
export function buildingMaxHealth(s: GameSession, owner: number, base: number): number {
  const p = s.players[owner];
  return Math.round((base * (100 + (p ? mods(p).buildingHealth : 0))) / 100);
}

// ───────────────────────── Ages ─────────────────────────

export function ageDef(civ: Civilization, level: number): AgeDef | undefined {
  return civ.ages.find((a) => a.level === level);
}

export function ageName(civ: Civilization, level: number) {
  return ageDef(civ, level)?.name ?? `Age ${level}`;
}

/** Requirements for the next age, each with whether it is met. */
export function nextAgeStatus(s: GameSession, player: number) {
  const p = s.players[player]!;
  const next = ageDef(p.civ, p.age + 1);
  if (!next) return null;
  const checks: { label: string; met: boolean }[] = [];
  for (const [res, amount] of Object.entries(next.requires.resources)) {
    checks.push({ label: `${amount} ${res}`, met: (p.resources[res] ?? 0) >= amount });
  }
  if (next.requires.population > 0) {
    const used = s.population(player).used;
    checks.push({ label: `population ${next.requires.population} (now ${used})`, met: used >= next.requires.population });
  }
  for (const b of next.requires.buildings) {
    const have = s.world
      .query(Kind, Ownership, BuildingState)
      .filter((e) => s.world.get(e, Ownership)!.player === player && s.world.get(e, Kind)!.defId === b.id && s.world.get(e, BuildingState)!.tier >= b.tier).length;
    const name = p.civ.buildings.find((x) => x.id === b.id)?.name ?? b.id;
    checks.push({ label: `${b.count}× ${name}${b.tier > 1 ? ` (tier ${b.tier})` : ""}`, met: have >= b.count });
  }
  if (next.requires.research > 0) {
    checks.push({ label: `${next.requires.research} research completed (now ${p.researched.length})`, met: p.researched.length >= next.requires.research });
  }
  return { level: next.level, name: next.name, description: next.description, seconds: next.seconds, checks, ready: checks.every((c) => c.met), inProgress: p.ageProgress };
}

export function beginAge(s: GameSession, player: number): string | null {
  const p = s.players[player]!;
  if (p.ageProgress) return "already advancing";
  const status = nextAgeStatus(s, player);
  if (!status) return "no further age";
  const missing = status.checks.find((c) => !c.met);
  if (missing) return `requires ${missing.label}`;
  const def = ageDef(p.civ, status.level)!;
  s.pay(player, def.requires.resources);
  p.ageProgress = { level: def.level, work: 0, total: def.seconds * s.ticksPerSecond, paid: { ...def.requires.resources } };
  s.emit({ type: "age-started", tick: s.tick, player, age: def.level, name: def.name });
  return null;
}

export function cancelAge(s: GameSession, player: number): string | null {
  const p = s.players[player]!;
  if (!p.ageProgress) return "not advancing";
  s.earn(player, p.ageProgress.paid);
  p.ageProgress = null;
  return null;
}

// ───────────────────────── Research ─────────────────────────

export function researchOptions(s: GameSession, b: Entity) {
  const owner = s.world.get(b, Ownership)?.player ?? 0;
  const p = s.players[owner];
  const def = s.defOf(b);
  if (!p || !def) return [];
  const busy = s.world.get(b, ResearchState);
  return p.civ.research
    .filter((r) => r.building === def.id && !p.researched.includes(r.id))
    .map((r) => ({ ...r, reason: researchBlocker(s, owner, b, r) ?? undefined, active: busy?.id === r.id }));
}

function researchBlocker(s: GameSession, player: number, b: Entity, r: ResearchDef): string | null {
  const p = s.players[player]!;
  if ((s.world.get(b, BuildingState)?.tier ?? 0) === 0) return "finish construction first";
  if (p.researched.includes(r.id)) return "already researched";
  if (r.age > p.age) return `requires the ${ageName(p.civ, r.age)} age`;
  const missingReq = r.requires.find((q) => !p.researched.includes(q));
  if (missingReq) return `requires ${p.civ.research.find((x) => x.id === missingReq)?.name ?? missingReq}`;
  if (s.world.has(b, ResearchState)) return "this building is already researching";
  for (const e of s.world.query(ResearchState, Ownership)) {
    if (s.world.get(e, Ownership)!.player === player && s.world.get(e, ResearchState)!.id === r.id) return "already being researched";
  }
  const missing = s.missingResources(player, r.cost);
  return missing ? `not enough ${missing}` : null;
}

export function beginResearch(s: GameSession, player: number, b: Entity, id: string): string | null {
  const p = s.players[player]!;
  const def = s.defOf(b);
  const r = p.civ.research.find((x) => x.id === id);
  if (!r || !def || r.building !== def.id) return "this building cannot research that";
  const blocker = researchBlocker(s, player, b, r);
  if (blocker) return blocker;
  s.pay(player, r.cost);
  s.world.add(b, ResearchState, { id, work: 0, total: r.seconds * s.ticksPerSecond, paid: { ...r.cost } });
  return null;
}

export function cancelResearch(s: GameSession, player: number, b: Entity): string | null {
  const rs = s.world.get(b, ResearchState);
  if (!rs) return "nothing is being researched";
  s.earn(player, rs.paid);
  s.world.remove(b, ResearchState);
  return null;
}

/** Applies research that changes existing entities (health of units and buildings). */
function applyRetroactive(s: GameSession, player: number) {
  const world = s.world;
  for (const e of world.query(Kind, Ownership, Health)) {
    if (world.get(e, Ownership)!.player !== player) continue;
    const hp = world.get(e, Health)!;
    let max: number | undefined;
    if (world.has(e, Footprint)) {
      const tier = world.get(e, BuildingState)?.tier ?? 0;
      const base = s.defOf(e)?.tiers[Math.max(0, tier - 1)]?.maxHealth;
      if (base !== undefined && tier > 0) max = buildingMaxHealth(s, player, base);
    } else {
      const def = s.unitDef(e);
      if (def) max = unitMaxHealth(s, player, def);
    }
    if (max !== undefined && max > hp.max) {
      hp.current += max - hp.max;
      hp.max = max;
    }
  }
}

// ───────────────────────── Per-tick system ─────────────────────────

export function civilizationSystem(s: GameSession) {
  const world = s.world;
  // Research progress.
  for (const b of world.query(ResearchState, Ownership)) {
    if (world.has(b, Construction)) continue;
    const rs = world.get(b, ResearchState)!;
    rs.work++;
    if (rs.work < rs.total) continue;
    const owner = world.get(b, Ownership)!.player;
    const p = s.players[owner]!;
    world.remove(b, ResearchState);
    if (!p.researched.includes(rs.id)) p.researched.push(rs.id);
    applyRetroactive(s, owner);
    s.emit({ type: "research-complete", tick: s.tick, player: owner, id: rs.id, name: p.civ.research.find((r) => r.id === rs.id)?.name ?? rs.id });
  }

  for (const p of s.players) {
    if (p.defeated) continue;
    // Age advancement, studied at the seat.
    if (p.ageProgress && ++p.ageProgress.work >= p.ageProgress.total) {
      p.age = p.ageProgress.level;
      p.ageProgress = null;
      s.emit({ type: "age-reached", tick: s.tick, player: p.index, age: p.age, name: ageName(p.civ, p.age) });
    }
    // Production by buildings (exact integer accounting, capped by storage).
    const perUnit = 60 * s.ticksPerSecond;
    for (const b of world.query(Footprint, BuildingState, Ownership)) {
      if (world.get(b, Ownership)!.player !== p.index) continue;
      const tier = world.get(b, BuildingState)!.tier;
      if (tier === 0) continue;
      const produces = s.defOf(b)?.tiers[tier - 1]?.produces;
      if (!produces) continue;
      for (const [res, perMinute] of Object.entries(produces)) {
        const owed = (p.produceOwed[res] ?? 0) + perMinute;
        const due = Math.floor(owed / perUnit);
        p.produceOwed[res] = owed - due * perUnit;
        if (due > 0) p.resources[res] = Math.min(storageLimit(s, p.index), (p.resources[res] ?? 0) + due);
      }
    }
  }
}
