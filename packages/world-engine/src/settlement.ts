/**
 * Opening a territory for detailed play: the settlement map is generated from the territory's
 * persistent data (seeded by its id, so it is the same every time), the empire's peoples become the
 * cultures it may build with, and the town that already stands there is raised again rather than
 * replaced by an empty map. People are represented at settlement scale: each worker on the map
 * stands for a work gang of the territory's real inhabitants.
 */
import type { GameSetup } from "@aetheryon/simulation";
import { CAMPAIGN_SEED, type Territory, type World } from "./types";
import type { EmpireState } from "./founding";

/** Shares below this are too small a community to raise their own buildings yet. */
const CULTURE_SHARE = 0.03;

export type SettlementPlan = {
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

  const rich = t.resources.length >= 6 || t.fertility >= 60;
  const poor = t.resources.length <= 3 && t.fertility < 30;
  return {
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
      ],
      ai: { enabled: false },
      diplomacy: { startAtWar: false },
    },
  };
}
