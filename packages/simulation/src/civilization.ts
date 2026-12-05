/**
 * Civilization development: ages, research and its effects, and buildings that produce resources
 * (racial resources, mana). Everything a research effect changes is read through `mods(player)`, so
 * systems never hard-code bonuses.
 */
import type { AgeDef, Civilization, Combat, ResearchDef, UnitDef } from "@aetheryon/game-config";
import { BuildingState, Construction, Footprint, Health, Kind, Ownership, ResearchState, type Entity } from "@aetheryon/game-engine";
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
  /** Per unit id: stat bonuses from research. */
  unit: Map<string, { attack: number; armor: number; magicResist: number; maxHealth: number; range: number }>;
};

const EMPTY_UNIT = { attack: 0, armor: 0, magicResist: 0, maxHealth: 0, range: 0 };

/** Sums the effects of every completed research of a player. */
export function computeMods(civ: Civilization, researched: string[]): Mods {
  const m: Mods = { gather: {}, cropGrowth: 0, buildingHealth: 0, storage: 0, towerAttack: 0, trainSpeed: 0, carry: 0, spells: new Set(), unit: new Map() };
  for (const id of researched) {
    const r = civ.research.find((x) => x.id === id);
    if (!r) continue;
    for (const e of r.effects) {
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
  const key = p.researched.join(",");
  const hit = modsCache.get(p);
  if (hit && hit.key === key) return hit.mods;
  const m = computeMods(p.civ, p.researched);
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
  return { ...c, attack: c.attack + bonus.attack, armor: c.armor + bonus.armor, magicResist: Math.min(90, c.magicResist + bonus.magicResist), range: c.range + bonus.range };
}

/** Max health of a unit for its owner (base + research). */
export function unitMaxHealth(s: GameSession, owner: number, def: UnitDef): number {
  const p = s.players[owner];
  return def.maxHealth + (p ? (mods(p).unit.get(def.id)?.maxHealth ?? 0) : 0);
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
