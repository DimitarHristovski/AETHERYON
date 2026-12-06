import { create } from "zustand";
import type { CameraState } from "@aetheryon/camera-engine";
import type { Chronicle } from "@aetheryon/networking";
import type { GameSession, nextAgeStatus, spellStatus, workforce } from "@aetheryon/simulation";

export type TileInfo = {
  x: number;
  y: number;
  terrain: string;
  moveCost: number | null;
  buildable: boolean;
  elevation: number;
  fertility: number;
  water: number;
  magic: number;
  deposit: { name: string; amount: number } | null;
  defenseBonus: number;
  visionModifier: number;
  hazard: string;
  owner: number;
};

export type SelectionInfo = NonNullable<ReturnType<GameSession["describe"]>>;

export type PlacementState = {
  building: string;
  rotated: boolean;
  civ?: string;
  ok: boolean | null;
  reasons: string[];
};

export type Notice = { id: number; text: string; tone: "info" | "good" | "bad"; at: number };

export type EconomySnapshot = {
  resources: Record<string, number>;
  population: { used: number; capacity: number };
  /** Per-resource storage limit (Infinity in sandbox games). */
  storage: number;
  season: string;
  secondsToNextSeason: number;
  workforce: ReturnType<typeof workforce>;
  foodPerMinute: number;
  starving: boolean;
  autoAssign: boolean;
  priorities: Record<"food" | "wood" | "stone" | "iron" | "gold", number>;
  mapVersion: number;
  /** Set once the war is decided for the local player. */
  outcome: "victory" | "defeat" | null;
  age: { level: number; name: string };
  nextAge: ReturnType<typeof nextAgeStatus>;
  spells: ReturnType<typeof spellStatus>;
  politics: PoliticsSnapshot;
};

export type KingdomView = {
  index: number;
  label: string;
  house: string;
  traits: Record<string, number>;
  stance: "war" | "peace" | "alliance";
  truceSeconds: number;
  nonAggression: boolean;
  trade: boolean;
  embargoSeconds: number;
  theirOpinion: number;
  myOpinion: number;
  reputation: number;
  strength: number;
  overlord: number;
  overlordLabel: string | null;
  defeated: boolean;
  isMyVassal: boolean;
  tradeIncome: number;
};

export type PoliticsSnapshot = {
  me: { label: string; reputation: number; strength: number; overlord: number; taxLevel: "low" | "normal" | "high"; hasMarket: boolean };
  kingdoms: KingdomView[];
  proposals: { id: number; from: number; fromLabel: string; type: string; amount?: Record<string, number>; seconds: number }[];
  income: { trade: number; tax: number };
  quotes: { resource: string; buy: number; sell: number }[];
  seats: { entity: number; name: string; occupied: number | null; loyalty: number | null; health: number }[];
};

/**
 * HUD state only. The renderer and a 5 Hz poll update it when something changes (hover tile,
 * selection, placement, economy), never once per unit per frame.
 */
type GameUiState = {
  hover: TileInfo | null;
  inspected: TileInfo | null;
  selection: SelectionInfo[];
  placement: PlacementState | null;
  notices: Notice[];
  economy: EconomySnapshot | null;
  camera: CameraState | null;
  /** Targeted command waiting for a map click (attack-move, patrol, guard, rally…). */
  commandMode: string | null;
  formation: "line" | "column" | "square" | "wedge" | "loose";
  cameraSpeed: number;
  edgeScroll: boolean;
  /** Draw the ground in 3D (the default) or in the 2D top-down view. */
  view3d: boolean;
  /** The local player's index (seat) in the session. */
  me: number;
  /** Display names of human players in a multiplayer game, by player index. */
  names: Record<number, string>;
  /** Narrated discoveries (from the game server), and the one being read. */
  chronicle: Chronicle[];
  chronicleOpen: number | null;
  set: (partial: Partial<Omit<GameUiState, "set" | "notify">>) => void;
  notify: (text: string, tone?: Notice["tone"]) => void;
};

let noticeId = 0;

export const useGameUi = create<GameUiState>((set) => ({
  hover: null,
  inspected: null,
  selection: [],
  placement: null,
  notices: [],
  economy: null,
  camera: null,
  commandMode: null,
  formation: "line",
  cameraSpeed: 900,
  edgeScroll: true,
  view3d: typeof window === "undefined" || window.localStorage?.getItem("aetheryon.view") !== "2d",
  me: 0,
  names: {},
  chronicle: [],
  chronicleOpen: null,
  set: (partial) => set(partial),
  notify: (text, tone = "info") =>
    set((s) => ({ notices: [...s.notices.slice(-4), { id: ++noticeId, text, tone, at: Date.now() }] })),
}));

/** Adds a narrated discovery (once per site and kind) and opens it. */
export function addChronicle(c: Chronicle) {
  const ui = useGameUi.getState();
  const i = ui.chronicle.findIndex((x) => x.site === c.site && x.kind === c.kind);
  if (i >= 0) return ui.set({ chronicleOpen: i });
  ui.set({ chronicle: [...ui.chronicle, c], chronicleOpen: ui.chronicle.length });
}
