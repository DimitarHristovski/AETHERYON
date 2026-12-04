import { create } from "zustand";
import type { CameraState } from "@aetheryon/camera-engine";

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

export type SelectionInfo = {
  entity: number;
  category: "building" | "unit";
  name: string;
  description: string;
  player: number;
  kingdom: string;
  health: { current: number; max: number } | null;
  vision: number;
  tile: { x: number; y: number };
};

/**
 * HUD state only. The renderer updates it when something changes (hover tile, selection,
 * throttled camera), never once per unit per frame.
 */
type GameUiState = {
  hover: TileInfo | null;
  inspected: TileInfo | null;
  selection: SelectionInfo | null;
  camera: CameraState | null;
  cameraSpeed: number;
  edgeScroll: boolean;
  set: (partial: Partial<Omit<GameUiState, "set">>) => void;
};

export const useGameUi = create<GameUiState>((set) => ({
  hover: null,
  inspected: null,
  selection: null,
  camera: null,
  cameraSpeed: 900,
  edgeScroll: true,
  set: (partial) => set(partial),
}));
