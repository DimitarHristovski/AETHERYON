import { z } from "zod";
import { getKingdom, kingdoms as loreKingdoms, races as loreRaces } from "@aetheryon/lore";
import { Civilization, Ecosystem, Homeland, Primordial, RaceCivilization, ResourceDef, type CreatureDef } from "./schema";
import resourcesJson from "../content/resources.json";
import homelandsJson from "../content/homelands.json";
import valdoriaJson from "../content/civilizations/valdoria.json";
import abyssalsJson from "../content/races/abyssals.json";
import beastfolkJson from "../content/races/beastfolk.json";
import celestialsJson from "../content/races/celestials.json";
import demonsJson from "../content/races/demons.json";
import dragonkinJson from "../content/races/dragonkin.json";
import dwarvesJson from "../content/races/dwarves.json";
import elvesJson from "../content/races/elves.json";
import goblinsJson from "../content/races/goblins.json";
import humansJson from "../content/races/humans.json";
import orcsJson from "../content/races/orcs.json";
import trollsJson from "../content/races/trolls.json";
import undeadJson from "../content/races/undead.json";
import temperateJson from "../content/ecosystems/temperate.json";
import coldJson from "../content/ecosystems/cold.json";
import aridJson from "../content/ecosystems/arid.json";
import tropicalJson from "../content/ecosystems/tropical.json";
import volcanicJson from "../content/ecosystems/volcanic.json";
import primordialJson from "../content/primordial.json";

export * from "./schema";

export const resources = z.array(ResourceDef).parse(resourcesJson);

/** Native fauna by climate. */
export const ecosystems = z.array(Ecosystem).parse([temperateJson, coldJson, aridJson, tropicalJson, volcanicJson]);
export const ecosystemFor = (climate: string) => ecosystems.find((e) => e.climate === climate) ?? ecosystems[0]!;

export const homelands = z.array(Homeland).parse(homelandsJson);

/** Sanctuary guardians and the twelve sanctuary boons. */
export const primordial = Primordial.parse(primordialJson);

/** Each race's civilization, as changes to the template (Valdoria). */
export const raceCivilizations: Record<string, RaceCivilization> = Object.fromEntries(
  [abyssalsJson, beastfolkJson, celestialsJson, demonsJson, dragonkinJson, dwarvesJson, elvesJson, goblinsJson, humansJson, orcsJson, trollsJson, undeadJson]
    .map((raw) => RaceCivilization.parse(raw))
    .map((r) => [r.race, r]),
);

/** Every creature that can appear in a game: climate fauna and the races' sacred creatures. */
export const creatureRegistry: Map<string, CreatureDef> = (() => {
  const all = new Map<string, CreatureDef>();
  const add = (c: CreatureDef, where: string) => {
    if (all.has(c.id)) throw new Error(`${where}: duplicate creature id ${c.id}`);
    all.set(c.id, c);
  };
  for (const e of ecosystems) for (const c of e.creatures) add(c, `ecosystem ${e.climate}`);
  for (const r of Object.values(raceCivilizations)) add(r.sacredCreature, `race ${r.race}`);
  for (const c of primordial.guardians) add(c, "primordial guardians");
  return all;
})();

// ───────────────────────── Kingdoms ─────────────────────────

/** The template every race's civilization is derived from. */
const TEMPLATE_KINGDOM = "valdoria";
const TEMPLATE_RESOURCE = "royal-influence";
const TEMPLATE_ASSETS = "humans/imperial-humans/";

export type PlayableKingdom = {
  slug: string;
  name: string;
  subrace: string;
  race: string;
  raceName: string;
  terrain: string;
  homeland: string;
  climate: Homeland["climate"];
};

/** All 144 kingdoms, grouped by race in lore order. */
export const playableKingdoms: PlayableKingdom[] = loreKingdoms
  .filter((k) => raceCivilizations[k.race.slug])
  .map((k) => {
    const h = homelandOf(k.terrain);
    return { slug: k.slug, name: k.name, subrace: k.subrace, race: k.race.slug, raceName: k.race.plural, terrain: k.terrain, homeland: h.name, climate: h.climate };
  });

function homelandOf(terrain: string): Homeland {
  const h = homelands.find((x) => x.terrain === terrain);
  if (!h) throw new Error(`no homeland trait for terrain ${terrain}`);
  return h;
}

const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
const TIER_ADDS = ["", "enlarged, reinforced and better appointed", "raised to its grandest form, with banners and ornament"];

/** Builds the raw civilization of a kingdom: template + race overlay + homeland. */
export function composeCivilization(kingdom: string): unknown {
  const lore = getKingdom(kingdom);
  if (!lore) throw new Error(`unknown kingdom ${kingdom}`);
  const race = raceCivilizations[lore.race.slug];
  if (!race) throw new Error(`${lore.race.plural} are not playable yet`);
  const homeland = homelandOf(lore.terrain);
  const traits = [...race.traits, { name: homeland.name, source: "homeland" as const, description: homeland.description, effects: homeland.effects }];
  const identity = { kingdom, name: lore.name, subrace: lore.subrace, traits, sacredCreature: race.sacredCreature };

  // Valdoria is hand-authored in full; it gains its traits and sacred creature only.
  if (kingdom === TEMPLATE_KINGDOM) return { ...valdoriaJson, ...identity, rulers: valdoriaJson.rulers };

  const assets = `${race.race}/${slugify(lore.subrace)}/`;
  const raw = JSON.parse(
    JSON.stringify(valdoriaJson)
      .replaceAll(`"${TEMPLATE_RESOURCE}"`, `"${race.racialResource}"`)
      .replaceAll(`"${TEMPLATE_ASSETS}`, `"${assets}`),
  ) as Record<string, unknown> & typeof valdoriaJson;

  const need = <T>(table: Record<string, T>, ids: string[], what: string) => {
    for (const id of ids) if (!table[id]) throw new Error(`race ${race.race}: no ${what} for ${id}`);
    for (const id of Object.keys(table)) if (!ids.includes(id)) throw new Error(`race ${race.race}: unknown ${what} ${id}`);
  };
  need(race.buildings, raw.buildings.map((b) => b.id), "building");
  need(race.units, raw.units.map((u) => u.id), "unit");
  need(race.spells, raw.spells.map((x) => x.id), "spell");
  need(race.crops, raw.crops.map((c) => c.id), "crop");
  for (const id of Object.keys(race.research)) if (!raw.research.some((r) => r.id === id)) throw new Error(`race ${race.race}: unknown research ${id}`);
  for (const id of Object.keys(race.unitStats)) if (!raw.units.some((u) => u.id === id)) throw new Error(`race ${race.race}: stats for unknown unit ${id}`);

  for (const b of raw.buildings) {
    const [name, description, visual] = race.buildings[b.id]!;
    Object.assign(b, { name, description });
    b.tiers.forEach((t, i) => (t.visual = i === 0 ? visual : `${visual}; ${TIER_ADDS[Math.min(i, 2)]}`));
  }
  for (const u of raw.units as Record<string, unknown>[]) {
    const [name, description] = race.units[u.id as string]!;
    Object.assign(u, { name, description });
    const st = race.unitStats[u.id as string];
    if (!st) continue;
    const { attack, armor, magicResist, range, damageType, ...rest } = st;
    Object.assign(u, rest);
    const combat = u.combat as Record<string, unknown> | undefined;
    if (combat) Object.assign(combat, Object.fromEntries(Object.entries({ attack, armor, magicResist, range, damageType }).filter(([, v]) => v !== undefined)));
  }
  for (const sp of raw.spells) Object.assign(sp, race.spells[sp.id]);
  for (const c of raw.crops) {
    const [name, description] = race.crops[c.id]!;
    Object.assign(c, { name, description });
  }
  for (const r of raw.research) {
    const n = race.research[r.id];
    if (n) Object.assign(r, { name: n[0], description: n[1] });
  }
  raw.ages.forEach((a, i) => (a.name = race.ages[i]!));
  return { ...raw, ...identity, race: race.race, racialResource: race.racialResource, rulers: race.rulers };
}

function validate(civ: Civilization): Civilization {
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
  for (const b of civ.buildings) for (const t of b.tiers) check(`building ${b.id} production`, t.produces);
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
  for (const t of civ.traits) if (t.effects.some((e) => e.type === "unlock-spell")) throw new Error(`${civ.kingdom} trait ${t.name}: traits cannot unlock spells`);
  for (const a of civ.ages) {
    check(`age ${a.level}`, a.requires.resources);
    for (const b of a.requires.buildings) if (!buildingIds.has(b.id)) throw new Error(`${civ.kingdom} age ${a.level}: unknown building ${b.id}`);
  }
  if (civ.ages.length > 0 && civ.ages.some((a, i) => a.level !== i + 1)) throw new Error(`${civ.kingdom}: ages must be numbered 1, 2, 3…`);
  for (const sp of civ.spells) {
    for (const src of sp.sources) if (!buildingIds.has(src) && !civ.units.some((u) => u.id === src)) throw new Error(`${civ.kingdom} spell ${sp.id}: unknown source ${src}`);
    if (!civ.research.some((r) => r.effects.some((e) => e.type === "unlock-spell" && e.spell === sp.id))) throw new Error(`${civ.kingdom} spell ${sp.id}: no research unlocks it`);
  }
  if (new Set(civ.buildings.map((b) => b.id)).size !== civ.buildings.length) throw new Error(`${civ.kingdom}: duplicate building ids`);
  const racial = resources.find((r) => r.id === civ.racialResource);
  if (!racial) throw new Error(`${civ.kingdom}: unknown racial resource`);
  if (racial.race !== civ.race) throw new Error(`${civ.kingdom}: ${civ.racialResource} belongs to ${racial.race}, not ${civ.race}`);
  if (civ.sacredCreature && civ.sacredCreature.sacredTo !== civ.race) throw new Error(`${civ.kingdom}: sacred creature must be sacred to ${civ.race}`);
  return civ;
}

const cache = new Map<string, Civilization>();

/** The civilization of any playable kingdom (built and validated on first use). */
export function getCivilization(kingdom: string): Civilization | undefined {
  const hit = cache.get(kingdom);
  if (hit) return hit;
  if (!getKingdom(kingdom) || !raceCivilizations[getKingdom(kingdom)!.race.slug]) return undefined;
  const civ = validate(Civilization.parse(composeCivilization(kingdom)));
  cache.set(kingdom, civ);
  return civ;
}

export const isPlayable = (kingdom: string) => playableKingdoms.some((k) => k.slug === kingdom);

/** Races in lore order, with their kingdoms (for kingdom pickers). */
export const playableRaces = loreRaces
  .filter((r) => raceCivilizations[r.slug])
  .map((r) => ({ slug: r.slug, name: r.plural, kingdoms: playableKingdoms.filter((k) => k.race === r.slug) }));

/**
 * Rival kingdoms for AI seats, chosen deterministically from the map seed (so every client and the
 * server build the same game): "same" keeps the first player's race, "mixed" draws from all races.
 */
export function pickRivals(seed: string, count: number, mode: "same" | "mixed", taken: readonly string[]): string[] {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  const next = () => {
    h = Math.imul(h ^ (h >>> 15), 2246822519) ^ Math.imul(h ^ (h >>> 13), 3266489917);
    return (h >>> 0) / 4294967296;
  };
  const race = playableKingdoms.find((k) => k.slug === taken[0])?.race;
  const pool = playableKingdoms.filter((k) => !taken.includes(k.slug) && (mode === "mixed" || k.race === race)).map((k) => k.slug);
  const out: string[] = [];
  while (out.length < count && pool.length) out.push(pool.splice(Math.floor(next() * pool.length), 1)[0]!);
  return out;
}

/** Game-time length of one season. */
export const SEASON_SECONDS = 180;
