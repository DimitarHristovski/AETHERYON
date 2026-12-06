/**
 * Opening a territory for detailed play: the settlement map is generated from the territory's
 * persistent data (seeded by its id, so it is the same every time), the empire's peoples become the
 * cultures it may build with, and the town that already stands there is raised again rather than
 * replaced by an empty map. People are represented at settlement scale: each worker on the map
 * stands for a work gang of the territory's real inhabitants.
 */
import type { GameSetup, Invasion } from "@aetheryon/simulation";
import { CAMPAIGN_SEED, type Territory, type World } from "./types";
import { assessFounding, type EmpireState } from "./founding";

/** Shares below this are too small a community to raise their own buildings yet. */
const CULTURE_SHARE = 0.03;

/** Who will march on the capital, and how often. */
export type Threat = {
  /** Kingdom slug of the invaders. */
  kingdom: string;
  name: string;
  /** A crown's army, or outlaws from the surrounding lands. */
  kind: "crown" | "outlaws";
  reason: string;
  from: Invasion["from"];
  waves: number;
  firstSeconds: number;
  intervalSeconds: number;
};

export type SettlementPlan = {
  threat: Threat | null;
  setup: GameSetup;
  /** Real inhabitants each worker on the map stands for. */
  peoplePerWorker: number;
  /** Kingdom slugs of the peoples who build here (the first is the majority). */
  cultures: string[];
};

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(v)));

/** The settlement setup of the empire's territory `territoryId`. */
export function settlementPlan(world: World, empire: EmpireState, territoryId: number): SettlementPlan {
  const t: Territory = world.territories[territoryId]!;
  const total = empire.peoples.reduce((s, g) => s + g.count, 0) || 1;
  const peoples = [...empire.peoples].sort((a, b) => b.count - a.count);
  const majority = peoples[0]?.kingdom ?? world.kingdoms[t.kingdom]!.slug;
  const cultures = [majority, ...peoples.slice(1).filter((g) => g.count / total >= CULTURE_SHARE).map((g) => g.kingdom)];

  const workers = clamp(empire.workers / 40, 5, 25);
  const peoplePerWorker = Math.max(1, Math.round(empire.workers / workers));
  const b = empire.buildings;
  // Standing buildings, shared out among the peoples who live here.
  const buildings: { building: string; civ?: string; count: number }[] = [];
  const share = (building: string, count: number) => {
    if (count <= 0) return;
    cultures.forEach((civ, i) => {
      const n = Math.round(count / cultures.length) + (i < count % cultures.length ? 1 : 0);
      if (n > 0) buildings.push({ building, civ: i === 0 ? undefined : civ, count: Math.min(n, count) });
    });
  };
  share("house", clamp((b.residences ?? 0) / 40, (b.residences ?? 0) > 0 ? 2 : 0, 10));
  buildings.push({ building: "farm", count: clamp((b.farms ?? 0) / 6, (b.farms ?? 0) > 0 ? 1 : 0, 4) });
  if ((b.warehouses ?? 0) > 0) buildings.push({ building: "warehouse", count: 1 });
  if ((b.markets ?? 0) > 0) buildings.push({ building: "marketplace", count: 1 });
  if ((b.workshops ?? 0) >= 3) buildings.push({ building: "blacksmith", count: 1 });
  if ((b.barracks ?? 0) > 0) buildings.push({ building: "barracks", count: 1 });
  if ((b.mines ?? 0) > 0) buildings.push({ building: "mine", count: 1 });
  if ((b["lumber camps"] ?? 0) > 0) buildings.push({ building: "lumber-camp", count: 1 });
  buildings.push({ building: "well", count: 1 });

  const units = [
    ...cultures.map((civ, i) => ({ unit: "worker", civ: i === 0 ? undefined : civ, count: i === 0 ? Math.max(3, workers - (cultures.length - 1) * 2) : 2 })),
    { unit: "scout", count: 2 },
  ];
  const militia = clamp(empire.recruits / 20, 0, 6);
  if (militia > 0) units.push({ unit: "militia", count: militia });

  const threat = threatFor(world, empire, t);
  const invasions: Invasion[] = threat
    ? Array.from({ length: threat.waves }, (_, i) => ({
        by: 1,
        atSeconds: threat.firstSeconds + i * threat.intervalSeconds,
        warnSeconds: 60,
        from: threat.from,
        units: waveUnits(i + 1, threat.kind),
      }))
    : [];

  const rich = t.resources.length >= 6 || t.fertility >= 60;
  const poor = t.resources.length <= 3 && t.fertility < 30;
  return {
    threat,
    peoplePerWorker,
    cultures,
    setup: {
      map: {
        seed: `${CAMPAIGN_SEED}/territory/${t.id}`,
        size: t.tier >= 4 || t.population > 50_000 ? 192 : 128,
        climate: t.climate,
        abundance: rich ? "rich" : poor ? "scarce" : "normal",
      },
      players: [
        {
          kingdom: majority,
          controller: "human",
          cultures: cultures.slice(1),
          start: {
            resources: {
              gold: clamp(empire.treasury, 100, 3_000),
              food: clamp(empire.food, 200, 2_500),
              wood: 300,
              stone: 200,
              iron: t.resources.includes("iron") ? 80 : 20,
              mana: t.magic >= 45 ? 50 : 0,
            },
            buildings,
            units,
          },
        },
        ...(threat ? [{ kingdom: threat.kingdom, controller: "ai" as const, external: true }] : []),
      ],
      ...(threat ? { invasions } : {}),
      ai: { enabled: false },
      diplomacy: { startAtWar: false },
    },
  };
}

/** Soldiers in invasion wave `n` (1-based): larger, better armed and finally with siege engines. */
function waveUnits(n: number, kind: Threat["kind"]): Invasion["units"] {
  const outlaws = kind === "outlaws";
  const units: Invasion["units"] = [
    { unit: "militia", count: 2 + n * (outlaws ? 1 : 2) },
    { unit: "pikeman", count: outlaws ? 0 : n },
    { unit: "longbowman", count: Math.ceil(n / (outlaws ? 2 : 1)) },
    { unit: "man-at-arms", count: outlaws ? 0 : Math.floor(n / 2) },
    { unit: "knight", count: outlaws ? 0 : Math.floor(n / 3) },
    { unit: "battering-ram", count: !outlaws && n >= 3 ? 1 : 0 },
    { unit: "catapult", count: !outlaws && n >= 5 ? 1 : 0 },
  ];
  return units.filter((u) => u.count > 0);
}

/**
 * The capital's enemies follow from how the empire was founded: the crown it rebelled against or
 * took a borderland from; otherwise the most dangerous neighbour when the risk was high, or outlaws
 * of the surrounding lands when it was low. Negotiated foundings are at peace with the ceding crown.
 */
export function threatFor(world: World, empire: EmpireState, t: Territory): Threat | null {
  const risk = assessFounding(world, t.id).risk;
  const waves = { low: 2, moderate: 3, high: 4, severe: 5 }[risk];
  let k = world.kingdoms[t.kingdom]!;
  let kind: Threat["kind"] = "crown";
  let reason: string;
  if (empire.path === "rebellion") reason = `${k.name} will not let its rebels go.`;
  else if (empire.path === "contested") {
    k = t.ownership.controller >= 0 ? world.kingdoms[t.ownership.controller]! : k;
    reason = `${k.name} still claims this borderland.`;
  } else {
    const foreign = [...new Set(t.neighbors.map((n) => world.territories[n]!.kingdom))].filter((kk) => kk !== t.kingdom).map((kk) => world.kingdoms[kk]!);
    const dangerous = foreign.filter((x) => x.identity.includes("Ancient superpower") || x.identity.includes("Great army")).sort((a, b) => b.army.standing - a.army.standing)[0];
    if (dangerous && risk !== "low") {
      k = dangerous;
      reason = `${k.name} will not suffer a new power on its border.`;
    } else {
      kind = "outlaws";
      if (empire.path === "negotiated") reason = `${k.name} keeps the peace for its tribute, but outlaws roam its marches.`;
      else reason = "Outlaws of the surrounding lands covet the new settlement.";
    }
  }
  // Invaders come from the direction of their homeland.
  const home = world.territories[k.capital.territory]!;
  let dx = home.cx - t.cx;
  if (dx > world.width / 2) dx -= world.width;
  if (dx < -world.width / 2) dx += world.width;
  const dy = home.cy - t.cy;
  const from: Invasion["from"] = home.id === t.id || (Math.abs(dx) < 1 && Math.abs(dy) < 1) ? "north" : Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "east" : "west") : dy > 0 ? "south" : "north";
  return {
    kingdom: k.slug,
    name: kind === "outlaws" ? `Outlaws of ${k.name}` : `The host of ${k.name}`,
    kind,
    reason,
    from,
    waves: kind === "outlaws" ? Math.max(2, waves - 1) : waves,
    firstSeconds: kind === "outlaws" ? 420 : 360,
    intervalSeconds: 300,
  };
}
