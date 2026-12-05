import { z } from "zod";
import { Civilization, ResourceDef } from "./schema";
import resourcesJson from "../content/resources.json";
import valdoriaJson from "../content/civilizations/valdoria.json";

export * from "./schema";

export const resources = z.array(ResourceDef).parse(resourcesJson);

function loadCivilization(raw: unknown): Civilization {
  const civ = Civilization.parse(raw);
  const resIds = new Set(resources.map((r) => r.id));
  const check = (where: string, cost: Record<string, number>) => {
    for (const k of Object.keys(cost)) if (!resIds.has(k)) throw new Error(`${civ.kingdom} ${where}: unknown resource ${k}`);
  };
  check("startingResources", civ.startingResources);
  for (const b of civ.buildings) b.tiers.forEach((t, i) => check(`building ${b.id} tier ${i + 1}`, t.cost));
  for (const u of civ.units) check(`unit ${u.id}`, u.cost);
  if (!civ.buildings.some((b) => b.id === civ.start.building)) throw new Error(`${civ.kingdom}: unknown start building`);
  for (const s of civ.start.units) if (!civ.units.some((u) => u.id === s.unit)) throw new Error(`${civ.kingdom}: unknown start unit ${s.unit}`);
  const depositKeys = new Set(["wood", "stone", "iron", "gold", "crystal", "herbs", "fish"]);
  for (const b of civ.buildings)
    for (const d of b.placement.nearDeposit?.deposits ?? [])
      if (!depositKeys.has(d)) throw new Error(`${civ.kingdom} building ${b.id}: unknown deposit ${d}`);
  for (const b of civ.buildings) {
    for (const r of b.dropOff) if (r !== "*" && !resIds.has(r)) throw new Error(`${civ.kingdom} building ${b.id}: unknown drop-off ${r}`);
    for (const u of b.trains) if (!civ.units.some((x) => x.id === u)) throw new Error(`${civ.kingdom} building ${b.id}: trains unknown unit ${u}`);
  }
  for (const b of civ.buildings) for (const t of b.tiers) if (t.defense?.ammo && !resIds.has(t.defense.ammo.resource)) throw new Error(`${civ.kingdom} building ${b.id}: unknown ammo ${t.defense.ammo.resource}`);
  for (const b of civ.buildings) if ((b.wall || b.gate) && (b.footprint.w !== 1 || b.footprint.h !== 1)) throw new Error(`${civ.kingdom} building ${b.id}: walls and gates must be 1×1`);
  for (const u of civ.units) for (const r of Object.keys(u.gatherPerMinute)) if (!resIds.has(r)) throw new Error(`${civ.kingdom} unit ${u.id}: unknown resource ${r}`);
  if (new Set(civ.crops.map((c) => c.id)).size !== civ.crops.length) throw new Error(`${civ.kingdom}: duplicate crop ids`);
  if (civ.buildings.some((b) => b.farming) && civ.crops.length === 0) throw new Error(`${civ.kingdom}: farms need at least one crop`);
  const buildingIds = new Set(civ.buildings.map((b) => b.id));
  const researchIds = new Set(civ.research.map((r) => r.id));
  const spellIds = new Set(civ.spells.map((x) => x.id));
  for (const r of civ.research) {
    if (!buildingIds.has(r.building)) throw new Error(`${civ.kingdom} research ${r.id}: unknown building ${r.building}`);
    check(`research ${r.id}`, r.cost);
    for (const q of r.requires) if (!researchIds.has(q)) throw new Error(`${civ.kingdom} research ${r.id}: unknown prerequisite ${q}`);
    for (const e of r.effects) if (e.type === "unlock-spell" && !spellIds.has(e.spell)) throw new Error(`${civ.kingdom} research ${r.id}: unknown spell ${e.spell}`);
  }
  for (const a of civ.ages) {
    check(`age ${a.level}`, a.requires.resources);
    for (const b of a.requires.buildings) if (!buildingIds.has(b.id)) throw new Error(`${civ.kingdom} age ${a.level}: unknown building ${b.id}`);
  }
  if (civ.ages.length > 0 && civ.ages.some((a, i) => a.level !== i + 1)) throw new Error(`${civ.kingdom}: ages must be numbered 1, 2, 3…`);
  for (const sp of civ.spells) {
    for (const src of sp.sources) if (!buildingIds.has(src) && !civ.units.some((u) => u.id === src)) throw new Error(`${civ.kingdom} spell ${sp.id}: unknown source ${src}`);
    if (!civ.research.some((r) => r.effects.some((e) => e.type === "unlock-spell" && e.spell === sp.id))) throw new Error(`${civ.kingdom} spell ${sp.id}: no research unlocks it`);
  }
  if (new Set(civ.creatures.map((c) => c.id)).size !== civ.creatures.length) throw new Error(`${civ.kingdom}: duplicate creature ids`);
  if (new Set(civ.buildings.map((b) => b.id)).size !== civ.buildings.length) throw new Error(`${civ.kingdom}: duplicate building ids`);
  if (!resources.some((r) => r.id === civ.racialResource)) throw new Error(`${civ.kingdom}: unknown racial resource`);
  return civ;
}

/** Playable civilizations. The first playable version ships Valdoria only. */
export const civilizations: Record<string, Civilization> = {
  valdoria: loadCivilization(valdoriaJson),
};

export const getCivilization = (kingdom: string) => civilizations[kingdom];

/** Game-time length of one season. */
export const SEASON_SECONDS = 180;
