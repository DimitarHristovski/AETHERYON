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
  | { type: "set-rally"; player: number; building: Entity; x: number; y: number }
  /** Build a wall line (drag-to-build). */
  | { type: "place-line"; player: number; building: string; x1: number; y1: number; x2: number; y2: number; builders?: Entity[]; queue?: boolean }
  | { type: "set-gate"; player: number; building: Entity; locked: boolean }
  | { type: "advance-age"; player: number }
  | { type: "cancel-age"; player: number }
  | { type: "research"; player: number; building: Entity; research: string }
  | { type: "cancel-research"; player: number; building: Entity }
  | { type: "cast"; player: number; spell: string; x: number; y: number }
  | { type: "hunt"; player: number; units: Entity[]; target: Entity; queue?: boolean };

export type CommandResult = { ok: true; entity?: Entity; count?: number } | { ok: false; reason: string };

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
  | { type: "raid"; tick: number; player: number; raider: number; wave: number; size: number }
  | { type: "tower-no-ammo"; tick: number; player: number; entity: Entity; resource: string }
  | { type: "settlement-captured"; tick: number; player: number; from: number; name: string; cause: "conquest" | "rebellion" }
  | { type: "settlement-integrated"; tick: number; player: number; name: string }
  | { type: "rebellion"; tick: number; player: number; to: number; name: string }
  | { type: "player-defeated"; tick: number; player: number }
  | { type: "player-restored"; tick: number; player: number }
  | { type: "victory"; tick: number; player: number }
  | { type: "ai-attack"; tick: number; player: number; attacker: number; size: number }
  | { type: "age-started"; tick: number; player: number; age: number; name: string }
  | { type: "age-reached"; tick: number; player: number; age: number; name: string }
  | { type: "research-complete"; tick: number; player: number; id: string; name: string }
  | { type: "spell-cast"; tick: number; player: number; spell: string; name: string }
  | { type: "creature-slain"; tick: number; player: number; name: string }
  | { type: "creature-born"; tick: number; player: number; name: string }
  | { type: "sacred-slain"; tick: number; player: number; name: string; lost: number; resource: string };

export type LoggedCommand = { tick: number; command: Command };
