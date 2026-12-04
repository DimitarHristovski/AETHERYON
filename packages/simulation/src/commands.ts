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
  | { type: "demolish"; player: number; building: Entity };

export type CommandResult = { ok: true; entity?: Entity } | { ok: false; reason: string };

export type GameEvent =
  | { type: "construction-started"; tick: number; player: number; entity: Entity; name: string }
  | { type: "construction-complete"; tick: number; player: number; entity: Entity; name: string }
  | { type: "upgrade-complete"; tick: number; player: number; entity: Entity; name: string; tier: number }
  | { type: "cancelled"; tick: number; player: number; name: string; refund: Record<string, number> }
  | { type: "demolished"; tick: number; player: number; name: string; refund: Record<string, number> }
  | { type: "repair-stalled"; tick: number; player: number; entity: Entity; name: string; missing: string }
  | { type: "repair-complete"; tick: number; player: number; entity: Entity; name: string }
  | { type: "unreachable"; tick: number; player: number; unit: Entity };

export type LoggedCommand = { tick: number; command: Command };
