/**
 * Invasions (campaign defence): hosts from neighbouring territories march in from a map edge at set
 * times, announced in advance, and attack-move on the defender's seat. A wave is repelled once every
 * one of its soldiers has fallen. Traps wound the first enemy to step on them.
 */
import { Footprint, Health, Kind, Ownership, Position, Raider, type Entity } from "@aetheryon/game-engine";
import { applyDamage } from "./combat";
import { isEnemy } from "./diplomacy";
import { orderGroup } from "./military";
import type { GameSession } from "./session";

const DEFAULT_WARNING_SECONDS = 60;
const TRAP_CHECK_TICKS = 4;

export function invasionSystem(s: GameSession) {
  const invasions = s.setup.invasions;
  if (!invasions || s.players[0]?.defeated) return;
  const tps = s.ticksPerSecond;
  invasions.forEach((inv, i) => {
    const state = s.invasionState[i]!;
    const arrive = inv.atSeconds * tps;
    const size = inv.units.reduce((n, u) => n + u.count, 0);
    if (state === "waiting" && s.tick >= arrive - (inv.warnSeconds ?? DEFAULT_WARNING_SECONDS) * tps) {
      s.invasionState[i] = "warned";
      s.emit({ type: "invasion-warning", tick: s.tick, player: 0, attacker: inv.by, wave: i + 1, size, from: inv.from, inSeconds: Math.max(0, Math.round((arrive - s.tick) / tps)) });
    }
    if ((state === "waiting" || state === "warned") && s.tick >= arrive) {
      s.invasionState[i] = "marching";
      const units = spawnHost(s, inv);
      s.invasionUnits[i] = units;
      const target = s.capitalCentre(0);
      orderGroup(s, units, "attack-move", Math.floor(target.x), Math.floor(target.y), undefined, "wedge");
      s.emit({ type: "invasion", tick: s.tick, player: 0, attacker: inv.by, wave: i + 1, size: units.length, from: inv.from });
    }
    if (state === "marching" && s.tick % tps === 0) {
      const alive = s.invasionUnits[i]!.filter((e) => s.world.isAlive(e) && (s.world.get(e, Health)?.current ?? 0) > 0);
      if (alive.length === 0) {
        s.invasionState[i] = "repelled";
        s.emit({ type: "invasion-repelled", tick: s.tick, player: 0, attacker: inv.by, wave: i + 1, size });
      }
    }
  });
}

/** Spawns a host along one map edge, on walkable ground, spread out (deterministic). */
function spawnHost(s: GameSession, inv: NonNullable<GameSession["setup"]["invasions"]>[number]): Entity[] {
  const W = s.map.width;
  const H = s.map.height;
  const spots: [number, number][] = [];
  for (let depth = 1; depth < 12 && spots.length < 80; depth++)
    for (let k = Math.floor(W * 0.3); k < Math.floor(W * 0.7); k++) {
      const [x, y] = inv.from === "north" ? [k, depth] : inv.from === "south" ? [k, H - 1 - depth] : inv.from === "west" ? [depth, k] : [W - 1 - depth, k];
      if (s.map.inBounds(x, y) && s.moveCost(x, y) > 0) spots.push([x, y]);
    }
  const units: Entity[] = [];
  let n = 0;
  for (const u of inv.units) {
    if (!s.players[inv.by]!.civ.units.some((d) => d.id === u.unit)) continue;
    for (let c = 0; c < u.count && spots.length > 0; c++) {
      const [x, y] = spots[(n++ * 5) % spots.length]!;
      const e = s.spawnUnit(inv.by, u.unit, x + 0.5, y + 0.5);
      s.world.add(e, Raider, true);
      units.push(e);
    }
  }
  return units;
}

/** Traps wound the first enemy ground unit to step on them, and are spent. */
export function trapSystem(s: GameSession) {
  if (s.tick % TRAP_CHECK_TICKS !== 0) return;
  const world = s.world;
  for (const u of world.query(Kind, Ownership, Position, Health)) {
    if (world.get(u, Kind)!.category !== "unit" || s.moverStats(u)?.movement === "flying") continue;
    const p = world.get(u, Position)!;
    const x = Math.floor(p.x / 1000);
    const y = Math.floor(p.y / 1000);
    if (!s.map.inBounds(x, y)) continue;
    const b = s.occupancy[s.map.idx(x, y)]!;
    if (b === 0 || !world.has(b, Footprint)) continue;
    const def = s.defOf(b);
    if (!def?.trap) continue;
    const owner = world.get(b, Ownership)!.player;
    const victim = world.get(u, Ownership)!.player;
    if (!isEnemy(s, owner, victim)) continue;
    applyDamage(s, u, def.trap.damage, owner);
    s.emit({ type: "trap-sprung", tick: s.tick, player: owner, name: def.name, victim: s.unitDef(u)?.name ?? "an enemy" });
    s.removeBuilding(b);
  }
}

/** What the campaign keeps of a settlement after each save: its strength and its battles. */
export function settlementSummary(s: GameSession, player = 0) {
  const tps = s.ticksPerSecond;
  let units = 0;
  let soldiers = 0;
  let buildings = 0;
  for (const e of s.world.query(Kind, Ownership)) {
    if (s.world.get(e, Ownership)!.player !== player) continue;
    const k = s.world.get(e, Kind)!;
    if (k.category === "building") buildings++;
    else if (k.category === "unit") {
      units++;
      if (s.unitDef(e)?.role !== "worker" && s.unitDef(e)?.role !== "scout") soldiers++;
    }
  }
  const invasions = s.setup.invasions ?? [];
  const next = invasions.findIndex((_, i) => s.invasionState[i] === "waiting" || s.invasionState[i] === "warned");
  return {
    tick: s.tick,
    seconds: Math.floor(s.tick / tps),
    units,
    soldiers,
    buildings,
    resources: { ...s.players[player]!.resources },
    invasions: invasions.length,
    repelled: s.invasionState.filter((x) => x === "repelled").length,
    /** Seconds until the next host arrives (null when none is coming). */
    nextInvasionIn: next >= 0 ? Math.max(0, invasions[next]!.atSeconds - Math.floor(s.tick / tps)) : null,
    fallen: s.players[player]!.defeated,
  };
}
export type SettlementSummary = ReturnType<typeof settlementSummary>;
