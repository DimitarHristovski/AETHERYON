/**
 * Public world content. Safe for any client bundle.
 * Restricted divine lore lives in `@aetheryon/lore/restricted` and must never be imported here.
 */
import { z } from "zod";
import { Language, Race, type Kingdom } from "./schema";

import humans from "../content/races/humans.json";
import elves from "../content/races/elves.json";
import dwarves from "../content/races/dwarves.json";
import orcs from "../content/races/orcs.json";
import beastfolk from "../content/races/beastfolk.json";
import dragonkin from "../content/races/dragonkin.json";
import undead from "../content/races/undead.json";
import demons from "../content/races/demons.json";
import celestials from "../content/races/celestials.json";
import goblins from "../content/races/goblins.json";
import trolls from "../content/races/trolls.json";
import abyssals from "../content/races/abyssals.json";
import languagesJson from "../content/languages.json";

export * from "./schema";

const rawRaces = [
  humans,
  elves,
  dwarves,
  orcs,
  beastfolk,
  dragonkin,
  undead,
  demons,
  celestials,
  goblins,
  trolls,
  abyssals,
];

/** Thrown when world content violates its schema or cross-record rules. */
export class ContentError extends Error {
  override name = "ContentError";
}

function assertUnique(label: string, values: string[]) {
  const seen = new Set<string>();
  for (const v of values) {
    if (seen.has(v)) throw new ContentError(`duplicate ${label}: ${v}`);
    seen.add(v);
  }
}

export function loadWorld(input: { races: unknown[]; languages: unknown }) {
  const races = z.array(Race).length(12).parse(input.races);
  const languages = z.array(Language).parse(input.languages);
  const kingdoms = races.flatMap((r) => r.kingdoms);

  assertUnique("race slug", races.map((r) => r.slug));
  assertUnique("continent slug", races.map((r) => r.continent.slug));
  assertUnique("kingdom slug", kingdoms.map((k) => k.slug));
  assertUnique("capital", kingdoms.map((k) => k.capital));
  assertUnique("dialect", kingdoms.map((k) => k.dialect));
  assertUnique("subrace", kingdoms.map((k) => k.subrace));
  assertUnique("identity", kingdoms.map((k) => k.identity));
  assertUnique("heraldry", kingdoms.map((k) => JSON.stringify(k.heraldry)));
  assertUnique("language slug", languages.map((l) => l.slug));

  const raceSlugs = new Set(races.map((r) => r.slug));
  for (const l of languages) {
    if (l.race !== null && !raceSlugs.has(l.race)) {
      throw new ContentError(`language ${l.slug} references unknown race ${l.race}`);
    }
  }
  for (const r of races) {
    if (!languages.some((l) => l.name === r.language)) {
      throw new ContentError(`race ${r.slug} speaks undefined language ${r.language}`);
    }
  }
  const kingdomSlugs = new Set(kingdoms.map((k) => k.slug));
  for (const k of kingdoms) {
    for (const rel of k.culture?.relations ?? []) {
      if (!kingdomSlugs.has(rel.kingdom)) {
        throw new ContentError(`${k.slug} has relation to unknown kingdom ${rel.kingdom}`);
      }
    }
  }

  // Public world data only carries public records.
  const isPublic = (v: string) => v === "public";
  return {
    races: races.filter((r) => isPublic(r.visibility)).map((r) => ({
      ...r,
      kingdoms: r.kingdoms.filter((k) => isPublic(k.visibility)),
    })),
    languages: languages.filter((l) => isPublic(l.visibility)),
  };
}

export const world = loadWorld({ races: rawRaces, languages: languagesJson });

export type WorldRace = (typeof world.races)[number];
export type KingdomWithRace = Kingdom & { race: WorldRace };

export const races = world.races;
export const languages = world.languages;
export const continents = races.map((r) => ({ ...r.continent, race: r.slug }));
export const kingdoms: KingdomWithRace[] = races.flatMap((race) =>
  race.kingdoms.map((k) => ({ ...k, race })),
);

export const getRace = (s: string) => races.find((r) => r.slug === s);
export const getRaceByContinent = (s: string) => races.find((r) => r.continent.slug === s);
export const getKingdom = (s: string) => kingdoms.find((k) => k.slug === s);
export { sovereign } from "./sovereign";
export { heavens, suns, moons, planets, constellations, type Sun, type Moon, type Planet, type Constellation } from "./heavens";
