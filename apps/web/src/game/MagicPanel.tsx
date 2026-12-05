"use client";

import { useGameUi } from "./store";
import { actionButton, Panel } from "./ui";

/** Stable empty list: a selector must not return a new array on every call. */
const NO_SPELLS: never[] = [];

/** Kingdom spells: mana cost, cooldown, availability and click-to-target casting. */
export function MagicPanel({ onCast }: { onCast: (spell: string | null) => void }) {
  const spells = useGameUi((s) => s.economy?.spells ?? NO_SPELLS);
  const mode = useGameUi((s) => s.commandMode);
  const mana = useGameUi((s) => s.economy?.resources.mana ?? 0);
  if (spells.length === 0) return null;
  return (
    <Panel title={`Magic · ${mana} mana`}>
      <ul className="space-y-1.5">
        {spells.map((sp) => {
          const active = mode === `cast:${sp.id}`;
          return (
            <li key={sp.id}>
              <button
                type="button"
                disabled={!sp.available && !active}
                aria-pressed={active}
                title={`${sp.description} ${sp.limits}`}
                onClick={() => onCast(active ? null : sp.id)}
                className={`${actionButton} block w-full text-left normal-case ${active ? "border-gold text-gold-bright" : ""}`}
              >
                <span className="flex justify-between gap-2 font-display text-[11px] tracking-widest uppercase">
                  <span>{sp.name}</span>
                  <span className="text-parchment-dim">{sp.mana}</span>
                </span>
                <span className="block text-[11px] tracking-normal text-parchment-dim">
                  {active
                    ? "Click the map to cast · Esc cancels"
                    : (sp.reason ?? `${sp.school} · ${sp.radius > 0 ? `radius ${sp.radius}` : "one target"} · ${sp.cooldownSeconds}s cooldown`)}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}
