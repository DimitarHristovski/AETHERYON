/** Public visual identity profiles for the 144 subraces (no divine content). */
import { ContentError, races } from "./index";
import { RaceVisualFile, type VisualProfile } from "./visual";

import humans from "../content/visual/humans.json";
import elves from "../content/visual/elves.json";
import dwarves from "../content/visual/dwarves.json";
import orcs from "../content/visual/orcs.json";
import beastfolk from "../content/visual/beastfolk.json";
import dragonkin from "../content/visual/dragonkin.json";
import undead from "../content/visual/undead.json";
import demons from "../content/visual/demons.json";
import celestials from "../content/visual/celestials.json";
import goblins from "../content/visual/goblins.json";
import trolls from "../content/visual/trolls.json";
import abyssals from "../content/visual/abyssals.json";

export * from "./visual";

const raw = [humans, elves, dwarves, orcs, beastfolk, dragonkin, undead, demons, celestials, goblins, trolls, abyssals];

export function loadVisuals(input: unknown[]) {
  const files = input.map((f, i) => {
    const parsed = RaceVisualFile.safeParse(f);
    if (!parsed.success) {
      throw new ContentError(`visual file #${i}: ${parsed.error.issues.map((x) => `${x.path.join(".")}: ${x.message}`).join("; ")}`);
    }
    return parsed.data;
  });

  const seenPalette = new Map<string, string>();
  const seenMaterials = new Map<string, string>();
  for (const race of races) {
    const file = files.find((f) => f.foundation.race === race.slug);
    if (!file) throw new ContentError(`no visual identity file for race ${race.slug}`);
    const expected = race.kingdoms.map((k) => k.slug).sort();
    const actual = Object.keys(file.subraces).sort();
    if (expected.join() !== actual.join()) {
      throw new ContentError(`visual profiles for ${race.slug} do not match its kingdoms: ${actual.filter((a) => !expected.includes(a)).concat(expected.filter((e) => !actual.includes(e))).join(", ")}`);
    }
    for (const [kingdom, p] of Object.entries(file.subraces)) {
      // "No recolours": palettes and material sets must both be unique across the world.
      const pal = `${p.palette.primary}${p.palette.secondary}${p.palette.accent}`;
      const mat = [...p.materials].map((m) => m.toLowerCase()).sort().join("|");
      if (seenPalette.has(pal)) throw new ContentError(`${kingdom} reuses the palette of ${seenPalette.get(pal)}`);
      if (seenMaterials.has(mat)) throw new ContentError(`${kingdom} reuses the materials of ${seenMaterials.get(mat)}`);
      seenPalette.set(pal, kingdom);
      seenMaterials.set(mat, kingdom);
    }
  }
  return files;
}

export const visualFiles = loadVisuals(raw);

export const raceFoundations = Object.fromEntries(visualFiles.map((f) => [f.foundation.race, f.foundation]));

export const visualProfiles: Record<string, VisualProfile> = Object.assign(
  {},
  ...visualFiles.map((f) => f.subraces),
);

export const getVisualProfile = (kingdomSlug: string) => visualProfiles[kingdomSlug];
