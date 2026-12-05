"use client";

import { useGameUi, type SelectionInfo } from "./store";
import { actionButton } from "./ui";

export type CommandActions = {
  setMode: (mode: "attack-move" | "patrol" | "guard" | "follow" | "rally" | null) => void;
  order: (order: "hold" | "stop" | "retreat") => void;
  setFormation: (f: "line" | "column" | "square" | "wedge" | "loose") => void;
};

const FORMATIONS = ["line", "column", "square", "wedge", "loose"] as const;

/** Orders for the selected soldiers, with their hotkeys. */
export function CommandPanel({ selection, actions }: { selection: SelectionInfo[]; actions: CommandActions }) {
  const mode = useGameUi((s) => s.commandMode);
  const formation = useGameUi((s) => s.formation);
  const me = useGameUi((s) => s.me);
  const soldiers = selection.filter((s) => s.player === me && s.unit?.military);
  if (soldiers.length === 0) return null;
  const targeted: [string, "attack-move" | "patrol" | "guard", string][] = [
    ["Attack-move", "attack-move", "Q"],
    ["Patrol", "patrol", "E"],
    ["Guard", "guard", "G"],
  ];
  const instant: [string, "hold" | "stop" | "retreat", string][] = [
    ["Hold", "hold", "H"],
    ["Stop", "stop", "X"],
    ["Retreat", "retreat", "Z"],
  ];
  return (
    <div className="mt-2" aria-label="Commands">
      <div className="flex flex-wrap gap-1.5">
        {targeted.map(([label, m, key]) => (
          <button
            key={m}
            type="button"
            aria-pressed={mode === m}
            className={`${actionButton} ${mode === m ? "border-gold text-gold-bright" : ""}`}
            onClick={() => actions.setMode(mode === m ? null : m)}
          >
            {label.toUpperCase()} ({key})
          </button>
        ))}
        {instant.map(([label, o, key]) => (
          <button key={o} type="button" className={actionButton} onClick={() => actions.order(o)}>
            {label.toUpperCase()} ({key})
          </button>
        ))}
      </div>
      <label className="mt-1.5 flex items-center gap-2 text-xs">
        Formation
        <select
          value={formation}
          onChange={(e) => actions.setFormation(e.target.value as (typeof FORMATIONS)[number])}
          className="frame bg-stone-900 px-2 py-1 text-xs capitalize"
        >
          {FORMATIONS.map((f) => (
            <option key={f} value={f}>
              {f}
            </option>
          ))}
        </select>
        {mode && <span className="text-gold-bright">Click the map to {mode.replace("-", " ")} · right-click or Esc cancels</span>}
      </label>
    </div>
  );
}

const DAMAGE: Record<string, string> = { slash: "slashing", pierce: "piercing", crush: "crushing", magic: "magic" };

/** Combat stats of a single unit. */
export function UnitStats({ s }: { s: SelectionInfo }) {
  const u = s.unit;
  if (!u) return null;
  return (
    <dl className="mt-1 grid grid-cols-3 gap-x-3 gap-y-0.5 text-xs sm:grid-cols-6">
      {u.attack > 0 && (
        <div>
          <dt className="text-parchment-dim">Attack</dt>
          <dd>
            {u.attack} {DAMAGE[u.damageType]}
            {u.splash > 0 && ", splash"}
          </dd>
        </div>
      )}
      {u.heal && (
        <div>
          <dt className="text-parchment-dim">Heals</dt>
          <dd>
            {u.heal.amount} / {u.heal.cooldownSeconds}s
          </dd>
        </div>
      )}
      <div>
        <dt className="text-parchment-dim">Range</dt>
        <dd>{u.range}</dd>
      </div>
      <div>
        <dt className="text-parchment-dim">Armour</dt>
        <dd>
          {u.armor} · MR {u.magicResist}%
        </dd>
      </div>
      <div>
        <dt className="text-parchment-dim">Speed</dt>
        <dd>
          {u.speed.toFixed(1)}
          {u.flying ? " (flies)" : ""}
        </dd>
      </div>
      {u.strongAgainst.length > 0 && (
        <div className="col-span-2">
          <dt className="text-parchment-dim">Strong vs</dt>
          <dd>{u.strongAgainst.join(", ")}</dd>
        </div>
      )}
      {Object.keys(u.resist).length > 0 && (
        <div>
          <dt className="text-parchment-dim">Resists</dt>
          <dd>{Object.entries(u.resist).map(([k, v]) => `${k} ${v}%`).join(", ")}</dd>
        </div>
      )}
      {u.order && (
        <div>
          <dt className="text-parchment-dim">Order</dt>
          <dd className="capitalize">{u.order.replace("-", " ")}</dd>
        </div>
      )}
    </dl>
  );
}
