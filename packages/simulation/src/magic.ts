/**
 * Kingdom magic. Spells are unlocked by research, paid in mana, limited by cooldowns and must be
 * cast within range of a source (a temple or tower, or a caster unit). Effects are deterministic.
 */
import type { SpellDef } from "@aetheryon/game-config";
import { BuildingState, Farming, Footprint, Health, Kind, Ownership, Position, StatusEffects, type Entity } from "@aetheryon/game-engine";
import { applyDamage, computeDamage, isHostile } from "./combat";
import { mods, spellMana } from "./civilization";
import type { GameSession } from "./session";

export type SpellFlash = { x: number; y: number; radius: number; spell: string; school: string; tick: number };

export function spellStatus(s: GameSession, player: number) {
  const p = s.players[player]!;
  const unlocked = mods(p).spells;
  return p.civ.spells.map((sp) => {
    const readyAt = p.spellReady[sp.id] ?? 0;
    const reason = !unlocked.has(sp.id)
      ? `requires ${p.civ.research.find((r) => r.effects.some((e) => e.type === "unlock-spell" && e.spell === sp.id))?.name ?? "research"}`
      : s.tick < readyAt
        ? `ready in ${Math.ceil((readyAt - s.tick) / s.ticksPerSecond)}s`
        : (p.resources.mana ?? 0) < spellMana(p, sp.mana)
          ? `needs ${spellMana(p, sp.mana)} mana`
          : null;
    return { ...sp, mana: spellMana(p, sp.mana), unlocked: unlocked.has(sp.id), available: reason === null, reason, cooldownLeft: Math.max(0, readyAt - s.tick) };
  });
}

/** Nearest own source of the spell to a point, or null if none is within range. */
function sourceInRange(s: GameSession, player: number, sp: SpellDef, x: number, y: number): Entity | null {
  for (const e of s.world.query(Kind, Ownership, Position)) {
    if (s.world.get(e, Ownership)!.player !== player || !sp.sources.includes(s.world.get(e, Kind)!.defId)) continue;
    if (s.world.has(e, Footprint) && (s.world.get(e, BuildingState)?.tier ?? 0) === 0) continue;
    const p = s.world.get(e, Position)!;
    if (Math.hypot(p.x / 1000 - x, p.y / 1000 - y) <= sp.range) return e;
  }
  return null;
}

export function castSpell(s: GameSession, player: number, spellId: string, tx: number, ty: number): string | null {
  const p = s.players[player]!;
  const sp = p.civ.spells.find((x) => x.id === spellId);
  if (!sp) return "unknown spell";
  const status = spellStatus(s, player).find((x) => x.id === spellId)!;
  if (!status.available) return status.reason ?? "cannot cast";
  if (!s.map.inBounds(tx, ty)) return "outside the map";
  const x = tx + 0.5;
  const y = ty + 0.5;
  if (sourceInRange(s, player, sp, x, y) === null) {
    const names = sp.sources.map((id) => p.civ.buildings.find((b) => b.id === id)?.name ?? p.civ.units.find((u) => u.id === id)?.name ?? id);
    return `must be cast within ${sp.range} tiles of your ${names.join(" or ")}`;
  }

  const world = s.world;
  const inRadius = (e: Entity) => {
    const q = world.get(e, Position)!;
    return Math.hypot(q.x / 1000 - x, q.y / 1000 - y) <= sp.radius + (world.has(e, Footprint) ? 1 : 0);
  };
  switch (sp.effect.type) {
    case "heal": {
      for (const e of world.query(Health, Ownership, Position)) {
        if (world.get(e, Ownership)!.player !== player || world.has(e, Footprint) || !inRadius(e)) continue;
        const hp = world.get(e, Health)!;
        hp.current = Math.min(hp.max, hp.current + sp.effect.amount);
      }
      break;
    }
    case "damage": {
      const fx = sp.effect;
      for (const e of world.query(Health, Ownership, Position)) {
        if (!isHostile(s, player, e) || !inRadius(e)) continue;
        applyDamage(s, e, computeDamage(s, { attack: fx.amount, damageType: fx.damageType, bonus: {} }, e), player, fx.damageType);
      }
      break;
    }
    case "ward": {
      for (const e of world.query(Footprint, Ownership, Position)) {
        if (world.get(e, Ownership)!.player !== player || !inRadius(e)) continue;
        const st = world.get(e, StatusEffects) ?? {};
        st.ward = { percent: sp.effect.percent, until: s.tick + sp.durationSeconds * s.ticksPerSecond };
        world.add(e, StatusEffects, st);
      }
      break;
    }
    case "growth": {
      const farm = s.occupancy[s.map.idx(tx, ty)];
      const f = farm ? world.get(farm, Farming) : undefined;
      if (!farm || !f || world.get(farm, Ownership)?.player !== player) return "target one of your farms";
      if (f.stage !== "growing") return "the field must be growing";
      if (s.growthNow(farm) === 0) return "the crop is dormant this season";
      f.growth = Math.min(1_000_000, f.growth + sp.effect.percent * 10_000);
      break;
    }
  }
  p.resources.mana = (p.resources.mana ?? 0) - spellMana(p, sp.mana);
  p.spellReady[sp.id] = s.tick + sp.cooldownSeconds * s.ticksPerSecond;
  s.spellFlashes.push({ x, y, radius: Math.max(1, sp.radius), spell: sp.id, school: sp.school, tick: s.tick });
  s.emit({ type: "spell-cast", tick: s.tick, player, spell: sp.id, name: sp.name });
  return null;
}

/** Ward damage reduction for a building, if active. */
export function wardPercent(s: GameSession, e: Entity): number {
  const w = s.world.get(e, StatusEffects)?.ward;
  return w && w.until > s.tick ? w.percent : 0;
}

export function magicSystem(s: GameSession) {
  // Forget spell flashes older than two seconds (renderer effects only).
  const horizon = s.tick - 2 * s.ticksPerSecond;
  if (s.spellFlashes.length > 0 && s.spellFlashes[0]!.tick < horizon) s.spellFlashes = s.spellFlashes.filter((f) => f.tick >= horizon);
}
