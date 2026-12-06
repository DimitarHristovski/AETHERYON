/**
 * Events on the scale of the planet (campaign Phase 9): harvests and plagues that sweep a whole
 * continent, omens in the heavens of the twin suns, gold rushes, raids from the sea, succession
 * crises in the kingdoms, and the great coalition the kingdoms raise when the empire grows too
 * strong. Rolled once a season by the server; pure given the rolls.
 */
import { heavens } from "@aetheryon/lore/heavens";
import type { EmpireState } from "./founding";
import type { Roll } from "./conquest";
import { controllerOf, type WorldState } from "./politics";
import { dominionOf } from "./victory";
import type { World } from "./types";

export type CampaignEvent = { kind: "harvest" | "plague" | "omen" | "gold" | "raid" | "succession" | "coalition"; text: string; territory?: number; continent?: number; kingdom?: number };

const clamp = (v: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, v));

/** The empire's size that makes the kingdoms band together against it. */
export const COALITION_AT = { planet: 0.03, humbled: 2 };

/**
 * One season's events. Mutates `empire` and `politics` (called on copies by the season) and
 * returns what happened, which is also written to the chronicles.
 */
export function campaignEvents(world: World, empire: EmpireState, politics: WorldState, roll: Roll): CampaignEvent[] {
  const realm = empire.realm!;
  const season = realm.season;
  const out: CampaignEvent[] = [];
  const pick = <T,>(xs: T[], key: string) => xs[Math.floor(roll(key) * xs.length)]!;
  const mine = (c: number) => empire.territories.filter((id) => world.territories[id]!.continent === c);
  const kingdomsOn = (c: number) => world.kingdoms.filter((k) => k.continent === c).map((k) => k.index);

  // A bountiful harvest or a great plague sweeps a continent.
  const r = roll(`event/${season}/continent`);
  if (r < 0.12) {
    const c = Math.floor(roll(`event/${season}/which`) * world.continents.length);
    const name = world.continents[c]!.name;
    if (r < 0.08) {
      for (const k of kingdomsOn(c)) politics.kingdoms[k]!.treasury = Math.round(politics.kingdoms[k]!.treasury * 1.05);
      if (mine(c).length) empire.food += Math.round(mine(c).reduce((s, id) => s + (realm.demography?.[id]?.population ?? 0), 0) * 0.02);
      out.push({ kind: "harvest", continent: c, text: `A bountiful harvest across ${name}: granaries overflow.` });
    } else {
      for (const k of kingdomsOn(c)) {
        const ks = politics.kingdoms[k]!;
        ks.stability = clamp(ks.stability - 5);
        ks.army = Math.round(ks.army * 0.95);
      }
      for (const id of mine(c)) {
        const d = realm.demography?.[id];
        if (!d) continue;
        d.health = clamp(d.health - 15);
        for (const g of d.groups) g.count = Math.round(g.count * 0.97);
        d.population = d.groups.reduce((s, g) => s + g.count, 0);
      }
      out.push({ kind: "plague", continent: c, text: `A great plague sweeps ${name}, sparing neither crown nor commoner.` });
    }
  }

  // Omens in the sky of the twin suns, read by each people as their faith allows.
  if (roll(`event/${season}/omen`) < 0.08) {
    const moon = pick(heavens.moons, `event/${season}/moon`);
    const welcome = empire.identity.policies.cultural !== "imperial-unity";
    empire.stability = clamp(empire.stability + (welcome ? 4 : -4));
    out.push({
      kind: "omen",
      text: welcome
        ? `${moon.name} crossed the face of Solenne at noon; the empire's peoples, each in their own faith, read it as a blessing on ${empire.identity.name}.`
        : `${moon.name} crossed the face of Solenne at noon; with one creed imposed, the omen was read as a curse, and the provinces stirred.`,
    });
  }

  // A gold rush in one of the empire's lands.
  if (roll(`event/${season}/gold`) < 0.06) {
    const id = pick(empire.territories, `event/${season}/gold-where`);
    const gold = 100 + Math.round((realm.demography?.[id]?.population ?? 0) * 0.05);
    empire.treasury += gold;
    out.push({ kind: "gold", territory: id, text: `Gold was struck in ${world.territories[id]!.name}: ${gold} gold to the treasury.` });
  }

  // Raiders from the sea fall on a coast of the empire.
  const coasts = empire.territories.filter((id) => world.territories[id]!.coastal);
  if (coasts.length && roll(`event/${season}/raid`) < 0.07) {
    const id = pick(coasts, `event/${season}/raid-where`);
    const h = realm.holdings[id];
    if (h && h.status === "occupied") h.unrest = clamp(h.unrest + 15);
    const lost = Math.ceil(realm.army * 0.03);
    realm.army -= lost;
    out.push({ kind: "raid", territory: id, text: `Sea raiders burned the shores of ${world.territories[id]!.name}; ${lost} soldiers fell driving them off.` });
  }

  // A succession crisis shakes a kingdom.
  if (roll(`event/${season}/succession`) < 0.1) {
    const k = Math.floor(roll(`event/${season}/succession-who`) * world.kingdoms.length);
    const ks = politics.kingdoms[k]!;
    ks.stability = clamp(ks.stability - 20);
    ks.exhaustion = clamp(ks.exhaustion + 15);
    out.push({ kind: "succession", kingdom: k, text: `${world.kingdoms[k]!.ruler.title} ${world.kingdoms[k]!.ruler.name} of ${world.kingdoms[k]!.name} died without a clear heir; rival claimants divide the realm.` });
  }

  // The great coalition: when the empire grows strong, its strongest neighbours band together.
  const dominion = dominionOf(world, empire);
  if (!realm.coalition && (dominion.planet >= COALITION_AT.planet || dominion.humbled >= COALITION_AT.humbled)) {
    const held = new Set(empire.territories);
    const neighbours = new Set<number>();
    for (const id of empire.territories)
      for (const n of world.territories[id]!.neighbors) {
        if (held.has(n)) continue;
        const k = controllerOf(world, politics, n);
        if (k >= 0) neighbours.add(k);
      }
    const members = [...neighbours].sort((a, b) => politics.kingdoms[b]!.army - politics.kingdoms[a]!.army || a - b).slice(0, 3);
    if (members.length) {
      realm.coalition = members.map((k) => world.kingdoms[k]!.slug);
      for (const k of members) {
        const slug = world.kingdoms[k]!.slug;
        if (!realm.wars.includes(slug)) realm.wars.push(slug);
        politics.kingdoms[k]!.stability = clamp(politics.kingdoms[k]!.stability + 5);
      }
      out.push({ kind: "coalition", text: `Alarmed by ${empire.identity.name}, ${members.map((k) => world.kingdoms[k]!.name).join(", ")} swore a great coalition against it.` });
    }
  }

  for (const e of out) {
    realm.chronicle = [{ season, kind: "event" as const, text: e.text, territory: e.territory }, ...realm.chronicle].slice(0, 40);
    politics.events = [{ season: politics.season, kind: "event" as const, text: e.text, kingdoms: e.kingdom !== undefined ? [e.kingdom] : [], territory: e.territory }, ...politics.events].slice(0, 80);
  }
  return out;
}
