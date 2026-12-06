/**
 * Rare encounters on the planet (campaign Phase 10). When the empire first holds a territory with
 * something old or strange in it, something happens, once:
 *
 * - ruins and abandoned civilizations yield relics and archives; sacred lands and religious
 *   centres draw pilgrims; ancient battlefields give up old arms; legendary creature habitats are
 *   guarded by one of the primordial creatures; magical anomalies and forbidden regions are
 *   dangerous to rule;
 * - an ancient sanctuary grants one of the twelve boons. What a sanctuary *reveals* is told only by
 *   the game server, from restricted lore, and only once the empire truly holds it: this module
 *   knows the boon and nothing else.
 *
 * Divine reactions to the empire's rise are likewise narrated only by the server; here they are
 * just the narrative triggers (titles earned, once a sanctuary has been found).
 */
import { primordial as primordialContent } from "@aetheryon/game-config";
import { hashString } from "@aetheryon/game-engine";
import type { Roll } from "./conquest";
import type { EmpireState } from "./founding";
import type { World } from "./types";

export type EncounterKind = "sanctuary" | "relics" | "archives" | "pilgrims" | "battlefield" | "guardian" | "anomaly" | "forbidden";

const BY_SPECIAL: Record<string, EncounterKind> = {
  "Ancient sanctuary": "sanctuary",
  "Ancient ruins": "relics",
  "Abandoned civilization": "archives",
  "Sacred lands": "pilgrims",
  "Religious center": "pilgrims",
  "Ancient battlefield": "battlefield",
  "Legendary creature habitat": "guardian",
  "Magical anomaly": "anomaly",
  "Forbidden region": "forbidden",
};

export type Encounter = { kind: EncounterKind; territory: number; season: number; text: string; boon?: number };

/** The twelve boons (public), as the campaign applies them across the empire. */
export const CAMPAIGN_BOONS: string[] = [
  "Occupied lands integrate faster (+3 a season).",
  "The army fights a tenth harder.",
  "A quarter more recruits each season.",
  "Supply lines reach a step further, and landings are less costly (15% weaker instead of 25%).",
  "Better health in every territory (+4).",
  "A tenth more taxes.",
  "Unrest in occupied lands falls faster (−2 a season).",
  "Counter-attacks against the empire succeed less often (−30%).",
  "City walls count half against the empire's assaults.",
  "Governors serve for a third less pay.",
  "Granaries hold half as much again, and harvests are a tenth greater.",
  "The army eats a quarter less.",
];

export function boonName(index: number): string {
  return primordialContent.boons[index]?.name ?? `Boon ${index + 1}`;
}

export const hasBoon = (empire: EmpireState, index: number) => !!empire.realm?.boons?.includes(index);

/** Which of the twelve boons a sanctuary holds (each sanctuary always the same one). */
export const sanctuaryBoon = (territory: number) => hashString(`sanctuary/${territory}`) % 12;

/** Encounters waiting in the empire's lands (held, with something there, not yet met). */
export function pendingEncounters(world: World, empire: EmpireState): { territory: number; kind: EncounterKind }[] {
  const met = empire.realm?.encounters ?? {};
  return empire.territories
    .map((id) => ({ territory: id, kind: BY_SPECIAL[world.territories[id]!.classes.special ?? ""] }))
    .filter((e): e is { territory: number; kind: EncounterKind } => !!e.kind && !(e.territory in met));
}

const clamp = (v: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, v));

/**
 * Meets every waiting encounter. Mutates `empire` (the caller passes its own copy) and returns
 * what happened; a sanctuary's text here only records the boon, and its revelation is the server's.
 */
export function resolveEncounters(world: World, empire: EmpireState, roll: Roll): Encounter[] {
  const realm = empire.realm;
  if (!realm) return [];
  const season = realm.season;
  const out: Encounter[] = [];
  for (const { territory, kind } of pendingEncounters(world, empire)) {
    const t = world.territories[territory]!;
    const r = roll(`encounter/${territory}`);
    const h = realm.holdings[territory];
    const d = realm.demography?.[territory];
    let text: string;
    let boon: number | undefined;
    switch (kind) {
      case "sanctuary": {
        boon = sanctuaryBoon(territory);
        if (!(realm.boons ?? []).includes(boon)) realm.boons = [...(realm.boons ?? []), boon];
        text = `An ancient sanctuary stands in ${t.name}. Its ${boonName(boon)} has passed to the empire: ${CAMPAIGN_BOONS[boon]!.toLowerCase()}`;
        break;
      }
      case "relics": {
        const gold = 150 + Math.round(r * 250);
        empire.treasury += gold;
        text = `Diggers in the ruins of ${t.name} brought up relics of a forgotten age: ${gold} gold to the treasury.`;
        break;
      }
      case "archives": {
        empire.appeal = clamp(empire.appeal + 3);
        if (h && h.status === "occupied") h.progress = clamp(h.progress + 20);
        text = `In the empty halls of ${t.name} the empire's scholars found the archives of a vanished people; their wisdom is taught across the empire.`;
        break;
      }
      case "pilgrims": {
        empire.stability = clamp(empire.stability + 3);
        empire.loyalty = clamp(empire.loyalty + 2);
        text = `Pilgrims still come to the holy places of ${t.name}; the empire keeps their roads safe, and is blessed for it.`;
        break;
      }
      case "battlefield": {
        const veterans = 5 + Math.round((d?.population ?? t.population) * 0.002);
        realm.army += veterans;
        text = `Old arms lie thick on the battlefield of ${t.name}; ${veterans} volunteers took them up for the empire.`;
        break;
      }
      case "guardian": {
        const guardian = primordialContent.guardians[Math.floor(r * primordialContent.guardians.length)]!;
        const lost = Math.ceil(realm.army * (0.03 + r * 0.05));
        realm.army = Math.max(0, realm.army - lost);
        empire.appeal = clamp(empire.appeal + 4);
        text = `${guardian.name} rose from its lair in ${t.name}; ${lost} soldiers fell before it withdrew into the wilds. The tale of the empire that faced it spreads far.`;
        break;
      }
      case "anomaly": {
        if (r < 0.5 && d) {
          d.health = clamp(d.health + 10);
          text = `The wild magic of ${t.name} turned gentle under the empire's rule: its people grow strong and hale.`;
        } else {
          if (d) for (const g of d.groups) g.count = Math.round(g.count * 0.95);
          if (d) d.population = d.groups.reduce((s, g) => s + g.count, 0);
          text = `The wild magic of ${t.name} lashed out at its new masters; a twentieth of its people were lost.`;
        }
        break;
      }
      case "forbidden": {
        if (h && h.status === "occupied") h.unrest = clamp(h.unrest + 20);
        const lost = Math.ceil(realm.army * 0.03);
        realm.army = Math.max(0, realm.army - lost);
        text = `Something stirs in the forbidden land of ${t.name}. Patrols vanish (${lost} soldiers), and its people whisper that the empire should never have come.`;
        break;
      }
    }
    realm.encounters = { ...(realm.encounters ?? {}), [territory]: { kind, season } };
    realm.chronicle = [{ season, kind: "event" as const, text, territory }, ...realm.chronicle].slice(0, 40);
    out.push({ kind, territory, season, text, boon });
  }
  return out;
}

/** Titles whose earning the heavens answer (once a sanctuary has been found), not yet answered. */
export const REACTION_TITLES = [3, 4, 5, 6];
export function pendingReactions(empire: EmpireState): number[] {
  const realm = empire.realm;
  if (!realm) return [];
  const sanctuaries = Object.values(realm.encounters ?? {}).filter((e) => e.kind === "sanctuary").length;
  if (sanctuaries === 0) return [];
  return REACTION_TITLES.filter((t) => (realm.title ?? 0) >= t && !(realm.reactions ?? []).includes(t));
}
