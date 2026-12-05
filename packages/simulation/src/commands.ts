import type { Entity } from "@aetheryon/game-engine";

/**
 * Everything a player (human, AI or remote client) can ask the simulation to do. Commands are
 * validated by the session; clients never mutate state directly. The same type will be sent over
 * the network in multiplayer.
 */
export type Command =
  | {
      type: "place";
      player: number;
      building: string;
      /** Top-left tile of the footprint. */
      x: number;
      y: number;
      rotated?: boolean;
      /** Workers to send; when omitted, the nearest idle worker is assigned automatically. */
      builders?: Entity[];
      /** Append to the builders' task queues instead of replacing them. */
      queue?: boolean;
    }
  | { type: "assign"; player: number; units: Entity[]; target: Entity; queue?: boolean }
  | { type: "move"; player: number; units: Entity[]; x: number; y: number; queue?: boolean }
  | { type: "stop"; player: number; units: Entity[] }
  | { type: "cancel"; player: number; building: Entity }
  | { type: "upgrade"; player: number; building: Entity; builders?: Entity[] }
  | { type: "demolish"; player: number; building: Entity }
  /** Gather from the deposit at (x, y). */
  | { type: "gather"; player: number; units: Entity[]; x: number; y: number; queue?: boolean }
  | { type: "train"; player: number; building: Entity; unit: string }
  | { type: "cancel-training"; player: number; building: Entity; index: number }
  | { type: "set-crop"; player: number; farm: Entity; crop: string }
  | { type: "set-economy"; player: number; autoAssign?: boolean; priorities?: Partial<Record<"food" | "wood" | "stone" | "iron" | "gold", number>> }
  /** Military orders; movement orders spread the group into `formation`. */
  | {
      type: "order";
      player: number;
      units: Entity[];
      order: "move" | "attack" | "attack-move" | "patrol" | "hold" | "guard" | "follow" | "retreat" | "stop";
      x?: number;
      y?: number;
      target?: Entity;
      formation?: "line" | "column" | "square" | "wedge" | "loose";
    }
  | { type: "set-rally"; player: number; building: Entity; x: number; y: number };

export type CommandResult = { ok: true; entity?: Entity } | { ok: false; reason: string };

export type GameEvent =
  | { type: "construction-started"; tick: number; player: number; entity: Entity; name: string }
  | { type: "construction-complete"; tick: number; player: number; entity: Entity; name: string }
  | { type: "upgrade-complete"; tick: number; player: number; entity: Entity; name: string; tier: number }
  | { type: "cancelled"; tick: number; player: number; name: string; refund: Record<string, number> }
  | { type: "demolished"; tick: number; player: number; name: string; refund: Record<string, number> }
  | { type: "repair-stalled"; tick: number; player: number; entity: Entity; name: string; missing: string }
  | { type: "repair-complete"; tick: number; player: number; entity: Entity; name: string }
  | { type: "unreachable"; tick: number; player: number; unit: Entity }
  | { type: "storage-full"; tick: number; player: number; resource: string }
  | { type: "no-drop-off"; tick: number; player: number; unit: Entity; resource: string }
  | { type: "harvest"; tick: number; player: number; entity: Entity; crop: string; amount: number }
  | { type: "blight"; tick: number; player: number; entity: Entity; crop: string }
  | { type: "unit-trained"; tick: number; player: number; unit: Entity; name: string }
  | { type: "housing-needed"; tick: number; player: number }
  | { type: "newcomer"; tick: number; player: number; unit: Entity }
  | { type: "inhabitant-left"; tick: number; player: number }
  | { type: "unit-killed"; tick: number; player: number; name: string }
  | { type: "building-destroyed"; tick: number; player: number; name: string }
  | { type: "capital-under-siege"; tick: number; player: number; attacker: number }
  | { type: "healed"; tick: number; player: number; unit: Entity; amount: number }
  | { type: "raid"; tick: number; player: number; raider: number; wave: number; size: number };

export type LoggedCommand = { tick: number; command: Command };
