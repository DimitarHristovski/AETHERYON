/**
 * Divine systems of the campaign (Phase 10), narrated only by the game server.
 *
 * - A sanctuary the empire truly holds is told as in single play (`sanctuaryChronicle`): the people
 *   who raised it, their writing and tongue, the order, the land beyond every map.
 * - As the empire rises, the heavens take notice. These reactions are narrative triggers (titles
 *   earned, once a sanctuary has been found) and tell only of the watchers: never who or what the
 *   sovereign is, where he comes from or where he dwells. Those facts stay sealed.
 *
 * Every revelation is audited.
 */
import { aevaryn, vaelUnar } from "@aetheryon/lore/restricted";
import { TITLES } from "@aetheryon/world-engine";
import { sanctuaryChronicle } from "./chronicle";

// The rules this module relies on; a change to them must be a deliberate code change here.
if (!vaelUnar.gameplay.encounterPolicy.requiresNarrativeTrigger || vaelUnar.origin.revealed || vaelUnar.power.revealed) {
  throw new Error("divine: sealed rules changed; review the campaign's revelations");
}

export type Revelation = { season: number; kind: "sanctuary" | "reaction"; territory?: number; title: string; paragraphs: string[] };

/** What a sanctuary in the empire's land reveals (its order follows its boon, as in single play). */
export function sanctuaryRevelation(season: number, territory: number, boon: number, place: string): Revelation {
  const c = sanctuaryChronicle(boon, territory);
  return { season, kind: "sanctuary", territory, title: `${c.title}, in ${place}`, paragraphs: c.paragraphs };
}

/** The heavens answer a title the empire has earned. */
export function reactionRevelation(season: number, title: number, capital: string, empire: string): Revelation {
  const name = TITLES[title]!.name;
  const a = aevaryn;
  const text: Record<number, string[]> = {
    3: [
      `On the morning after a royal capital fell to ${empire}, the gate-wardens of ${capital} found a single line of ${a.writingSystem} cut into the gatestone. No mason will admit to it, and no chisel in the city could have made such marks.`,
      `The few scholars who can read a word of the glyphs say it records only a date: the day the crown fell. Someone, somewhere, is keeping count.`,
    ],
    4: [
      `Merchants from the far coasts tell of tall strangers seen on the empire's roads. They ask for nothing and buy nothing; they watch the markets, the musters and the courts, and speak among themselves in a tongue no interpreter knows.`,
      `The oldest of the empire's sages has heard it once before. It is ${a.language.name}, ${a.language.epithet}, the speech of the ${a.race.plural}.`,
    ],
    5: [
      `Sailors of the imperial fleets swear that beyond the farthest charted sea, where every map ends, a light burned on the water for three nights in the shape of the ${a.sacredSymbol}.`,
      `When the boldest captain sailed for it, the sea was empty. The ${a.race.plural} were said to keep to ${a.homeland.name}, which lies on no chart; the light suggests they look outward now.`,
    ],
    6: [
      `On the night the empire's dominion was proclaimed across the planet, every sanctuary it holds shone at once, and for an hour the ${a.writingSystem} on their stones could be read by anyone who looked.`,
      `Across Aetheryon the ${a.race.plural} have taken notice of what has been built. What they mean to do with what they saw, no chronicler can say.`,
    ],
  };
  return { season, kind: "reaction", title: `The watchers: ${name}`, paragraphs: text[title] ?? [] };
}
