/**
 * Group movement (formations), rally points and scripted raids.
 */
import { CombatState, Kind, Order, Ownership, Position, Production, Raider, Worker, type Entity, type OrderType } from "@aetheryon/game-engine";
import { DEPOSIT_RESOURCE, spawnBeside } from "./economy";
import { giveOrder } from "./combat";
import { isEnemy } from "./diplomacy";
import type { GameSession } from "./session";

export const FORMATIONS = ["line", "column", "square", "wedge", "loose"] as const;
export type Formation = (typeof FORMATIONS)[number];

/** Front-to-back order of roles inside a formation. */
const ROLE_RANK: Record<string, number> = {
  "shield-guardian": 0,
  "heavy-infantry": 1,
  "royal-guard": 1,
  spearman: 2,
  "light-infantry": 3,
  assassin: 4,
  cavalry: 5,
  scout: 5,
  legendary: 6,
  worker: 7,
  archer: 8,
  "battle-mage": 9,
  healer: 10,
};

/** Slot offsets (tiles) for `n` units, row 0 at the front, before rotation. */
export function formationOffsets(n: number, formation: Formation): [number, number][] {
  const out: [number, number][] = [];
  const spacing = formation === "loose" ? 2 : 1;
  if (formation === "wedge") {
    for (let row = 0; out.length < n; row++)
      for (let c = 0; c <= row && out.length < n; c++) out.push([(c - row / 2) * spacing, row * spacing]);
    return out;
  }
  const cols =
    formation === "column" ? Math.min(2, n) : formation === "line" ? (n <= 6 ? n : Math.ceil(n / 2)) : Math.ceil(Math.sqrt(n));
  for (let i = 0; i < n; i++) {
    const row = Math.floor(i / cols);
    const inRow = Math.min(cols, n - row * cols);
    const col = i % cols;
    out.push([(col - (inRow - 1) / 2) * spacing, row * spacing]);
  }
  return out;
}

/**
 * Destination tile for every unit of a group moving to (tx, ty) in a formation facing the
 * direction of travel. Slots are unique, walkable tiles; blocked slots snap to the nearest free one.
 */
export function formationTargets(s: GameSession, units: Entity[], tx: number, ty: number, formation: Formation): Map<Entity, { x: number; y: number }> {
  const result = new Map<Entity, { x: number; y: number }>();
  if (units.length === 0) return result;
  let cx = 0;
  let cy = 0;
  for (const u of units) {
    const p = s.world.get(u, Position)!;
    cx += p.x / 1000;
    cy += p.y / 1000;
  }
  cx /= units.length;
  cy /= units.length;
  // Facing snapped to one of 8 directions.
  const angle = Math.round(Math.atan2(ty + 0.5 - cy, tx + 0.5 - cx) / (Math.PI / 4)) * (Math.PI / 4);
  const fx = Math.round(Math.cos(angle) * 1000) / 1000;
  const fy = Math.round(Math.sin(angle) * 1000) / 1000;
  const rx = -fy;
  const ry = fx;
  const ordered = [...units].sort(
    (a, b) => (ROLE_RANK[s.unitDef(a)?.role ?? ""] ?? 5) - (ROLE_RANK[s.unitDef(b)?.role ?? ""] ?? 5) || a - b,
  );
  const offsets = formationOffsets(ordered.length, formation);
  const used = new Set<number>();
  ordered.forEach((u, i) => {
    const [lx, back] = offsets[i]!;
    const wx = Math.round(tx + rx * lx - fx * back);
    const wy = Math.round(ty + ry * lx - fy * back);
    const flying = s.unitDef(u)?.movement === "flying";
    result.set(u, freeTileNear(s, wx, wy, used, flying));
  });
  return result;
}

function freeTileNear(s: GameSession, x: number, y: number, used: Set<number>, flying: boolean) {
  for (let r = 0; r <= 5; r++)
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const nx = x + dx;
        const ny = y + dy;
        if (!s.map.inBounds(nx, ny)) continue;
        const i = s.map.idx(nx, ny);
        if (used.has(i) || (!flying && s.moveCost(nx, ny) === 0)) continue;
        used.add(i);
        return { x: nx, y: ny };
      }
  return { x: Math.max(0, Math.min(s.map.width - 1, x)), y: Math.max(0, Math.min(s.map.height - 1, y)) };
}

/** Issues an order to a group. Movement-type orders spread units into formation slots. */
export function orderGroup(s: GameSession, units: Entity[], order: OrderType | "stop", x?: number, y?: number, target?: Entity, formation: Formation = "line") {
  const military = units.filter((u) => s.world.has(u, Order));
  const workers = units.filter((u) => s.world.has(u, Worker));
  if (order === "stop") {
    for (const u of military) giveOrder(s, u, "idle");
    return;
  }
  const spreads = order === "move" || order === "attack-move" || order === "patrol" || order === "retreat";
  if (spreads && x !== undefined && y !== undefined) {
    const slots = formationTargets(s, [...military, ...(order === "move" ? workers : [])], x, y, formation);
    for (const u of military) {
      const t = slots.get(u)!;
      giveOrder(s, u, order, t.x, t.y);
    }
    if (order === "move") for (const w of workers) s.giveTask(w, { type: "move", x: slots.get(w)!.x, y: slots.get(w)!.y });
    return;
  }
  for (const u of military) giveOrder(s, u, order, x, y, target);
}

/** Sends a freshly trained unit to its building's rally point (gathering if it is a worker on a deposit). */
export function applyRally(s: GameSession, building: Entity, unit: Entity) {
  const rally = s.world.get(building, Production)?.rally;
  if (!rally) return;
  if (s.world.has(unit, Worker)) {
    const i = s.map.idx(rally.x, rally.y);
    const deposit = s.map.deposit[i]!;
    if (DEPOSIT_RESOURCE[deposit] && s.map.depositAmount[i]! > 0) s.giveTask(unit, { type: "gather", x: rally.x, y: rally.y, deposit });
    else s.giveTask(unit, { type: "move", x: rally.x, y: rally.y });
  } else giveOrder(s, unit, "move", rally.x, rally.y);
}

// ───────────────────────── Scripted raids (until AI kingdoms arrive in Phase 5) ─────────────────────────

export const RAID_FIRST_SECONDS = 240;
export const RAID_INTERVAL_SECONDS = 180;

/** Composition of raid wave `n` (1-based). */
export function raidComposition(n: number): Record<string, number> {
  return {
    militia: 2 + n,
    pikeman: Math.floor(n / 2),
    longbowman: Math.floor((n + 1) / 2),
    knight: Math.floor(n / 3),
  };
}

export function raidSystem(s: GameSession) {
  if (!s.setup.raids || s.players.length < 2 || !isEnemy(s, 1, 0)) return;
  const tps = s.ticksPerSecond;
  const t = s.tick - RAID_FIRST_SECONDS * tps;
  if (t < 0 || t % (RAID_INTERVAL_SECONDS * tps) !== 0) return;
  const wave = t / (RAID_INTERVAL_SECONDS * tps) + 1;
  const raider = 1;
  const civ = s.players[raider]!.civ;
  const units: Entity[] = [];
  for (const [unit, count] of Object.entries(raidComposition(wave))) {
    if (!civ.units.some((u) => u.id === unit)) continue;
    for (let i = 0; i < count; i++) {
      const e = spawnBeside(s, raider, unit, s.players[raider]!.capital);
      s.world.add(e, Raider, true);
      units.push(e);
    }
  }
  const target = s.capitalCentre(0);
  orderGroup(s, units, "attack-move", Math.floor(target.x), Math.floor(target.y), undefined, "square");
  s.emit({ type: "raid", tick: s.tick, player: 0, raider, wave, size: units.length });
}

export function isRaider(s: GameSession, e: Entity) {
  return s.world.has(e, Raider);
}

export function militaryCount(s: GameSession, player: number) {
  return s.world.query(Order, Ownership).filter((e) => s.world.get(e, Ownership)!.player === player && !s.world.has(e, Raider)).length;
}

export function defIdOf(s: GameSession, e: Entity) {
  return s.world.get(e, Kind)?.defId;
}

export const hasCombat = (s: GameSession, e: Entity) => s.world.has(e, CombatState);
