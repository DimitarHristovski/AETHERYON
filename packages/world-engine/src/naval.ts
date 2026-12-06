/**
 * Harbours and landings (campaign Phase 9). The continents are parted by wide oceans, so an empire
 * that would rule the planet must cross them: from a harbour on its own coast the army can be
 * shipped to any coast within the fleets' reach, paying for the passage and landing weaker than it
 * marches. The landed army has no supply until the land behind it is integrated or given a depot.
 */
import type { EmpireState } from "./founding";
import type { Territory, World } from "./types";

/** Farthest a fleet sails from its harbour, in planet steps (about 7,600 km): enough for every continent. */
export const NAVAL_RANGE = 120;
export const HARBOUR_COST = 300;
export const HARBOUR_UPKEEP = 20;
/** Gold to ship each soldier across the sea. */
export const PASSAGE_COST = 2;
/** A landing from the sea weakens the army by this much. */
export const LANDING_PENALTY = 0.25;

const coasts = new WeakMap<World, Territory[]>();
function coastalTerritories(world: World): Territory[] {
  let c = coasts.get(world);
  if (!c) coasts.set(world, (c = world.territories.filter((t) => t.coastal && t.cells > 0)));
  return c;
}

export function seaDistance(world: World, a: Territory, b: Territory): number {
  let dx = Math.abs(a.cx - b.cx);
  if (dx > world.width / 2) dx = world.width - dx;
  return Math.hypot(dx, a.cy - b.cy);
}

/** Coasts the fleets can reach from the empire's harbours, with the harbour each sails from. */
export function seaTargets(world: World, empire: EmpireState): Map<number, { harbour: number; distance: number }> {
  const out = new Map<number, { harbour: number; distance: number }>();
  const harbours = empire.realm?.harbours ?? [];
  if (harbours.length === 0) return out;
  const held = new Set(empire.territories);
  for (const t of coastalTerritories(world)) {
    if (held.has(t.id)) continue;
    for (const h of harbours) {
      const d = seaDistance(world, world.territories[h]!, t);
      if (d <= NAVAL_RANGE && d < (out.get(t.id)?.distance ?? Infinity)) out.set(t.id, { harbour: h, distance: Math.round(d) });
    }
  }
  return out;
}

export function buildHarbour(world: World, empire: EmpireState, territory: number): { ok: true; empire: EmpireState } | { ok: false; reasons: string[] } {
  const realm = empire.realm;
  if (!realm) return { ok: false, reasons: ["this empire has no realm"] };
  const t = world.territories[territory];
  if (!t || !empire.territories.includes(territory)) return { ok: false, reasons: ["harbours can only be built in the empire's own land"] };
  if (!t.coastal) return { ok: false, reasons: [`${t.name} has no coast`] };
  if (realm.harbours?.includes(territory)) return { ok: false, reasons: ["there is already a harbour there"] };
  const most = 1 + Math.floor(empire.territories.length / 6);
  if ((realm.harbours?.length ?? 0) >= most) return { ok: false, reasons: [`the empire can keep only ${most} harbours for now (one more for every six territories)`] };
  if (empire.treasury < HARBOUR_COST) return { ok: false, reasons: [`a harbour costs ${HARBOUR_COST} gold`] };
  const next = structuredClone(empire);
  next.treasury -= HARBOUR_COST;
  next.realm!.harbours = [...(realm.harbours ?? []), territory];
  return { ok: true, empire: next };
}
