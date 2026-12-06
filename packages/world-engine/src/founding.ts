/**
 * Founding the Anomaly's empire: where Vael'Unar may begin, who is willing to follow him, and what
 * the new empire starts with. Pure and deterministic, so the browser can preview a founding and the
 * game server can verify it with the same rules.
 *
 * Support is decided by circumstance (who rules the land, how firmly, how far away, how large the
 * place is, whether the realm is at war with itself) and by each community's own temper, never by
 * ancestry: no race or subrace is inclined for or against him.
 */
import { Heraldry } from "@aetheryon/lore";
import { z } from "zod";
import { hashString } from "@aetheryon/game-engine";
import { cellDistance } from "./grow";
import { initialRealm, type Realm } from "./conquest";
import type { Territory, World } from "./types";

export type FoundingPath =
  /** Empty land: supporters arrive with him. */
  | "settlement"
  /** A community outside any crown that recognises him. */
  | "independent"
  /** Rebels who invite him to lead them. */
  | "rebellion"
  /** A borderland two powers dispute, whose people choose him instead. */
  | "contested"
  /** A frontier the ruling crown agrees to cede. */
  | "negotiated";

export type RiskLevel = "low" | "moderate" | "high" | "severe";

export type FoundingAssessment = {
  territory: number;
  eligible: boolean;
  path: FoundingPath | null;
  /** Why it is or is not possible. */
  reasons: string[];
  /** Share (0–1) of the inhabitants willing to follow him. */
  support: number;
  supporters: number;
  /** Supporters by people (same shares as the territory, varied by each community's temper). */
  supporterGroups: { kingdom: string; subrace: string; race: string; count: number }[];
  workers: number;
  recruits: number;
  risk: RiskLevel;
  risks: string[];
  defences: string[];
  connections: string[];
  /** 0–100 */
  economicPotential: number;
};

/** Settlers who come with him to empty land. */
const ARRIVING_SUPPORTERS = 600;

function temper(world: World, t: Territory): number {
  // Each community's own inclination, stable for a given world: −0.12 … +0.12.
  return ((hashString(`${world.config.seed}/temper/${t.id}`) % 1000) / 1000 - 0.5) * 0.24;
}

/** Willingness of a territory's people to follow Vael'Unar (0–1). */
export function supportFor(world: World, t: Territory): number {
  const k = world.kingdoms[t.kingdom]!;
  const capital = world.territories[k.capital.territory]!;
  const distance = Math.hypot(Math.min(Math.abs(t.cx - capital.cx), world.width - Math.abs(t.cx - capital.cx)), t.cy - capital.cy);
  const base = { independent: 0.55, abandoned: 0.6, rebellious: 0.45, contested: 0.4, integrated: 0.06, occupied: 0.3, vassalized: 0.1, allied: 0.08 }[t.ownership.state];
  let s = base;
  s += (60 - k.stability) / 250; // unrest in the realm
  s += Math.min(0.12, distance / 900); // far from the throne
  s -= [0, 0, 0.02, 0.06, 0.12, 0.2, 0.3][t.tier]!; // great cities are bound to their crowns
  if (k.identity.includes("Civil war")) s += 0.1;
  if (k.identity.includes("Famine")) s += 0.06;
  if (k.identity.includes("Ancient superpower")) s -= 0.05;
  if (t.id === k.capital.territory) s -= 0.5;
  s += temper(world, t);
  return Math.max(0, Math.min(0.95, s));
}

export function assessFounding(world: World, territoryId: number): FoundingAssessment {
  const t = world.territories[territoryId]!;
  const k = world.kingdoms[t.kingdom]!;
  const support = supportFor(world, t);
  const empty = t.population < 100;
  const reasons: string[] = [];
  let path: FoundingPath | null = null;
  const capital = t.id === k.capital.territory;
  const seat = world.provinces[t.province]!.seat === t.id;

  if (capital) reasons.push(`The royal capital of ${k.name} will never be given up.`);
  else if (empty) {
    path = "settlement";
    reasons.push("Empty land: supporters from the surrounding lands will come to settle it with him.");
  } else if (t.ownership.state === "independent") {
    if (support >= 0.35) ((path = "independent"), reasons.push("A free community outside any crown, and most of its people will follow him."));
    else reasons.push(`A free community, but too few would follow him (${Math.round(support * 100)}%; at least 35% needed).`);
  } else if (t.ownership.state === "rebellious") {
    if (support >= 0.4) ((path = "rebellion"), reasons.push(`The rebels of this land would rather follow him than ${k.name}.`));
    else reasons.push(`In rebellion, but the rebels will not follow an outsider (${Math.round(support * 100)}%; at least 40% needed).`);
  } else if (t.ownership.state === "contested") {
    if (support >= 0.45) ((path = "contested"), reasons.push("Tired of being fought over, its people would choose a third ruler."));
    else reasons.push(`Fought over by two crowns; too few would choose him (${Math.round(support * 100)}%; at least 45% needed).`);
  } else if (t.ownership.state === "integrated") {
    const frontier = t.neighbors.some((n) => world.territories[n]!.kingdom !== t.kingdom) || t.coastal;
    if (seat) reasons.push("A province seat: its crown will not cede it.");
    else if (t.tier > 2) reasons.push("Too large a place for a crown to cede: only villages and smaller may be negotiated.");
    else if (t.classes.military) reasons.push(`A ${t.classes.military.toLowerCase()}: no crown cedes its defences.`);
    else if (!frontier) reasons.push("Too deep inside its kingdom: only frontier land can be negotiated.");
    else if (k.stability < 40) reasons.push(`${k.name} is too unsettled to negotiate (stability ${k.stability}).`);
    else if (support < 0.2) reasons.push(`Its people are content under ${k.name} (${Math.round(support * 100)}% would follow him; at least 20% needed).`);
    else ((path = "negotiated"), reasons.push(`${k.name} would cede this frontier, for a yearly tribute and its goodwill.`));
  } else reasons.push("This land cannot be chosen.");

  const followers = empty ? ARRIVING_SUPPORTERS : Math.round(t.population * support);
  const supporterGroups = empty
    ? [{ kingdom: k.slug, subrace: k.subrace, race: k.race, count: followers }]
    : distribute(world, t, followers);
  const workers = Math.round(followers * 0.55);
  const recruits = Math.round(followers * 0.06);

  // Political risks.
  const risks: string[] = [];
  let danger = 0;
  const neighbourKingdoms = new Set(t.neighbors.map((n) => world.territories[n]!.kingdom));
  const foreignGarrison = t.neighbors.reduce((s, n) => s + world.territories[n]!.garrison, 0);
  if (path === "rebellion") ((danger += 3), risks.push(`${k.name} will treat the new empire as rebels in its own land.`));
  if (path === "contested") {
    const rival = t.ownership.controller >= 0 ? world.kingdoms[t.ownership.controller]!.name : "a rival crown";
    danger += 3;
    risks.push(`Both ${k.name} and ${rival} claim this land.`);
  }
  if (path === "negotiated") ((danger += 1), risks.push(`A yearly tribute is owed to ${k.name}; breaking the agreement means war.`));
  for (const n of neighbourKingdoms) {
    const nk = world.kingdoms[n]!;
    if (nk.identity.includes("Ancient superpower")) ((danger += 2), risks.push(`${nk.name}, an ancient superpower, is a neighbour.`));
    if (nk.identity.includes("Great army")) ((danger += 1), risks.push(`${nk.name} keeps a great army nearby.`));
  }
  if (k.identity.includes("Civil war")) ((danger += 1), risks.push(`${k.name} is torn by civil war; its fighting may spill over.`));
  if (foreignGarrison > Math.max(500, followers * 0.2)) ((danger += 1), risks.push(`About ${Math.round(foreignGarrison).toLocaleString("en-GB")} soldiers garrison the neighbouring lands.`));
  if (support < 0.6 && !empty) ((danger += 1), risks.push(`${Math.round((1 - support) * 100)}% of the people here do not support him.`));
  const risk: RiskLevel = danger <= 1 ? "low" : danger <= 3 ? "moderate" : danger <= 5 ? "high" : "severe";

  const defences: string[] = [];
  if (t.biome === "mountains" || t.biome === "hills" || t.biome === "peaks") defences.push("High ground");
  if (t.coastal) defences.push("Sea on one side");
  if (t.river) defences.push("River crossings to hold");
  if (t.biome === "swamp" || t.biome === "jungle" || t.biome === "forest") defences.push("Difficult ground for attackers");
  if (t.buildings.walls) defences.push("Existing walls");
  if (t.neighbors.length <= 3) defences.push(`Few approaches (${t.neighbors.length} neighbours)`);
  if (defences.length === 0) defences.push("Open land: walls will be needed");

  const connections: string[] = [];
  connections.push(`Roads to ${t.neighbors.length} neighbouring territor${t.neighbors.length === 1 ? "y" : "ies"}`);
  if (t.river) connections.push("River route");
  if (t.coastal) connections.push("Sea access and harbour sites");
  const seatNear = t.neighbors.find((n) => world.provinces[world.territories[n]!.province]!.seat === n);
  if (seatNear !== undefined) connections.push(`Near the province seat of ${world.territories[seatNear]!.settlements[0]?.name ?? world.territories[seatNear]!.name}`);

  const economicPotential = Math.round(
    Math.min(100, t.fertility * 0.4 + t.resources.length * 4 + (t.river ? 8 : 0) + (t.coastal ? 8 : 0) + t.magic * 0.1 + Math.log10(followers + 10) * 4),
  );

  return { territory: t.id, eligible: path !== null, path, reasons, support, supporters: followers, supporterGroups, workers, recruits, risk, risks, defences, connections, economicPotential };
}

function distribute(world: World, t: Territory, total: number) {
  // Communities differ in temper, so supporters do not mirror the population exactly.
  const weights = t.groups.map((g) => g.share * (0.8 + ((hashString(`${world.config.seed}/${t.id}/${g.kingdom}`) % 1000) / 1000) * 0.4));
  const sum = weights.reduce((a, b) => a + b, 0);
  return t.groups.map((g, i) => ({ kingdom: g.kingdom, subrace: g.subrace, race: g.race, count: Math.round((total * weights[i]!) / sum) }));
}

/** Every territory where the empire may be founded. */
export function eligibleTerritories(world: World): number[] {
  return world.territories.filter((t) => assessFounding(world, t.id).eligible).map((t) => t.id);
}

// ───────────────────────── The empire's identity ─────────────────────────

export const GOVERNMENTS = {
  "divine-autocracy": { name: "Divine autocracy", description: "Every decision is his. Firm and swift; some resent it.", stability: 12, loyalty: -4, treasury: 0, recruits: 0, appeal: -4 },
  "council-of-peoples": { name: "Council of peoples", description: "Every people of the empire sits in his council.", stability: -4, loyalty: 10, treasury: 0, recruits: 0, appeal: 10 },
  "imperial-bureaucracy": { name: "Imperial bureaucracy", description: "Ministries, ledgers and clerks.", stability: 6, loyalty: 0, treasury: 15, recruits: 0, appeal: 0 },
  "warlords-court": { name: "Warlords' court", description: "Captains govern in his name.", stability: 0, loyalty: -4, treasury: -5, recruits: 30, appeal: -5 },
} as const;

export const POLICIES = {
  administrative: {
    centralised: { name: "Centralised rule", description: "Governors answer directly to the throne.", stability: 8, loyalty: -3, treasury: 0, recruits: 0, appeal: 0 },
    "local-autonomy": { name: "Local autonomy", description: "Communities keep their own councils and customs.", stability: -3, loyalty: 8, treasury: -5, recruits: 0, appeal: 6 },
  },
  economic: {
    mercantile: { name: "Mercantile", description: "Trade first: markets and caravans.", stability: 0, loyalty: 0, treasury: 25, recruits: 0, appeal: 4, food: -10 },
    agrarian: { name: "Agrarian", description: "Fields first: granaries before markets.", stability: 3, loyalty: 3, treasury: -5, recruits: 0, appeal: 0, food: 35 },
    artisan: { name: "Artisan guilds", description: "Workshops and crafts in every quarter.", stability: 0, loyalty: 2, treasury: 10, recruits: 0, appeal: 6, food: 0 },
  },
  military: {
    defensive: { name: "Defensive doctrine", description: "Walls, towers and garrisons before conquest.", stability: 4, loyalty: 0, treasury: -5, recruits: 10, appeal: 2 },
    "standing-army": { name: "Standing army", description: "Paid professionals, always ready.", stability: 0, loyalty: 0, treasury: -15, recruits: 40, appeal: -2 },
    levy: { name: "Levies", description: "Every household provides a fighter when called.", stability: -2, loyalty: -3, treasury: 5, recruits: 60, appeal: -4 },
  },
  cultural: {
    pluralism: { name: "Pluralism", description: "Every people keeps its language, faith and quarter.", stability: -2, loyalty: 8, treasury: 0, recruits: 0, appeal: 15 },
    "imperial-unity": { name: "Imperial unity", description: "One empire, one law, one tongue at court.", stability: 6, loyalty: -6, treasury: 0, recruits: 0, appeal: -8 },
    tolerance: { name: "Tolerance", description: "Customs respected, the empire's law above them.", stability: 2, loyalty: 4, treasury: 0, recruits: 0, appeal: 8 },
  },
} as const;

const keys = <T extends object>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];
const color = z.string().regex(/^#[0-9a-f]{6}$/i);

export const EmpireIdentity = z.object({
  name: z.string().trim().min(3, "the empire needs a name").max(48),
  capitalName: z.string().trim().min(2, "the capital needs a name").max(40),
  arms: Heraldry,
  colors: z.object({ primary: color, secondary: color }),
  government: z.enum(keys(GOVERNMENTS)),
  policies: z.object({
    administrative: z.enum(keys(POLICIES.administrative)),
    economic: z.enum(keys(POLICIES.economic)),
    military: z.enum(keys(POLICIES.military)),
    cultural: z.enum(keys(POLICIES.cultural)),
  }),
});
export type EmpireIdentity = z.infer<typeof EmpireIdentity>;

export type EmpireState = {
  identity: EmpireIdentity;
  /** The founding territory and every territory under the empire. */
  founding: number;
  territories: number[];
  path: FoundingPath;
  population: number;
  supporters: number;
  peoples: FoundingAssessment["supporterGroups"];
  workers: number;
  recruits: number;
  /** 0–100 */
  stability: number;
  /** 0–100: how firmly the people stand with him. */
  loyalty: number;
  /** 0–100: how strongly the empire draws newcomers (immigration, Phase 3+). */
  appeal: number;
  treasury: number;
  food: number;
  buildings: Record<string, number>;
  resources: string[];
  /** Yearly tribute owed for a negotiated founding. */
  tribute: number;
  /** Army, conquests, wars and seasons on the planet (Phase 5). */
  realm?: Realm;
};

/** The empire as founded in a territory with an identity, or the reasons it cannot be. */
export function foundEmpire(world: World, territoryId: number, input: unknown): { ok: true; empire: EmpireState } | { ok: false; reasons: string[] } {
  if (!Number.isInteger(territoryId) || !world.territories[territoryId]) return { ok: false, reasons: ["unknown territory"] };
  const parsed = EmpireIdentity.safeParse(input);
  if (!parsed.success) return { ok: false, reasons: parsed.error.issues.map((i) => `${i.path.join(".") || "identity"}: ${i.message}`) };
  const a = assessFounding(world, territoryId);
  if (!a.eligible || !a.path) return { ok: false, reasons: a.reasons };
  const t = world.territories[territoryId]!;
  const id = parsed.data;
  const parts = [GOVERNMENTS[id.government], POLICIES.administrative[id.policies.administrative], POLICIES.economic[id.policies.economic], POLICIES.military[id.policies.military], POLICIES.cultural[id.policies.cultural]];
  const sum = (f: (p: (typeof parts)[number]) => number) => parts.reduce((s, p) => s + f(p), 0);
  const population = Math.max(t.population, 0) + (t.population < 100 ? a.supporters : 0);
  const pathStability = { settlement: 60, independent: 55, rebellion: 40, contested: 35, negotiated: 50 }[a.path];
  const clamp = (v: number) => Math.round(Math.max(0, Math.min(100, v)));
  const foodPct = sum((p) => ("food" in p ? p.food : 0));
  const empire: EmpireState = {
    identity: id,
    founding: territoryId,
    territories: [territoryId],
    path: a.path,
    population,
    supporters: a.supporters,
    peoples: a.supporterGroups,
    workers: Math.round(a.workers * (1 + sum((p) => p.recruits) / -400)),
    recruits: Math.round(a.recruits * (1 + sum((p) => p.recruits) / 100)),
    stability: clamp(pathStability + sum((p) => p.stability)),
    loyalty: clamp(a.support * 100 + sum((p) => p.loyalty)),
    appeal: clamp(40 + sum((p) => p.appeal) + (a.risk === "low" ? 5 : 0)),
    treasury: Math.round((200 + population * 0.4) * (1 + sum((p) => p.treasury) / 100)),
    food: Math.round((500 + population * 0.3) * (1 + foodPct / 100)),
    buildings: { ...t.buildings },
    resources: [...t.resources],
    tribute: a.path === "negotiated" ? Math.round(80 + population * 0.05) : 0,
  };
  empire.realm = initialRealm(world, empire);
  return { ok: true, empire };
}

/** A default identity for a territory (the founding dialog starts from it). */
export function suggestIdentity(world: World, territoryId: number): EmpireIdentity {
  const t = world.territories[territoryId]!;
  const settlement = t.settlements[0]?.name;
  return {
    name: "The Anomaly's Empire",
    capitalName: settlement ?? `${t.name.split(" ")[0]} Hold`,
    arms: { division: "per-bend", field: ["sable", "purpure"], charge: "eye", chargeTincture: "argent" },
    colors: { primary: "#4b2a6e", secondary: "#d9c27a" },
    government: "divine-autocracy",
    policies: { administrative: "centralised", economic: "agrarian", military: "defensive", cultural: "pluralism" },
  };
}

/** Distance (in cells) from one territory to another, for neighbourhood queries. */
export function territoryDistance(world: World, a: number, b: number): number {
  const ta = world.territories[a]!;
  const tb = world.territories[b]!;
  return cellDistance(world, Math.round(ta.cy) * world.width + Math.round(ta.cx), Math.round(tb.cy) * world.width + Math.round(tb.cx));
}
