"use client";

import { useState } from "react";
import { getCivilization, type BuildingDef } from "@aetheryon/game-config";
import type { GameSession } from "@aetheryon/simulation";
import { useGameUi } from "./store";
import { Cost, Panel } from "./ui";

const CATEGORY_LABEL: Record<string, string> = {
  residential: "Housing",
  agricultural: "Farming",
  resource: "Resources",
  infrastructure: "Infrastructure",
  military: "Military",
  defensive: "Defence (walls: drag)",
  government: "Government",
};

export function BuildMenu({ session, onPick }: { session: GameSession; onPick: (building: string | null, civ?: string) => void }) {
  const placement = useGameUi((s) => s.placement);
  const economy = useGameUi((s) => s.economy);
  const me = useGameUi((s) => s.me);
  const player = session.players[me]!;
  // A multiracial realm builds in the styles of each of its peoples.
  const [culture, setCulture] = useState(player.kingdom);
  const civ = session.cultureCiv(me, culture) ?? player.civ;
  const civArg = culture === player.kingdom ? undefined : culture;
  const defs = civ.buildings.filter((b) => b.buildable);
  const groups = new Map<string, BuildingDef[]>();
  for (const d of defs) groups.set(d.category, [...(groups.get(d.category) ?? []), d]);
  const have = economy?.resources ?? player.resources;

  return (
    <Panel title="Construct" className="max-h-[calc(100vh-22rem)] overflow-y-auto">
      {player.cultures.length > 1 && (
        <div role="tablist" aria-label="Builders" className="mb-2 flex flex-wrap gap-1">
          {player.cultures.map((k) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={culture === k}
              onClick={() => {
                setCulture(k);
                onPick(null);
              }}
              className={`frame px-1.5 py-0.5 font-display text-[10px] tracking-wider ${culture === k ? "bg-stone-800 text-gold-bright" : "text-parchment-dim"}`}
            >
              {(getCivilization(k)?.subrace ?? k).toUpperCase()}
            </button>
          ))}
        </div>
      )}
      {placement && (
        <div className="mb-3 border-b border-bronze/40 pb-3 text-sm" role="status">
          <p className={placement.ok ? "text-[#9fe07a]" : "text-ember"}>
            {placement.ok === null ? "Move over the map to place" : (placement.reasons[0] ?? (placement.ok ? "Click to place" : ""))}
          </p>
          <p className="mt-1 text-xs text-parchment-dim">
            {defs.find((d) => d.id === placement.building)?.wall
              ? "Press, drag and release to build a wall line · Shift keeps building · Esc or right-click cancel"
              : "R rotate · Shift+click place several · Esc or right-click cancel"}
          </p>
          <button type="button" onClick={() => onPick(null)} className="mt-2 text-xs text-gold-bright underline underline-offset-2">
            Cancel placement
          </button>
        </div>
      )}
      {[...groups.entries()].map(([cat, items]) => (
        <div key={cat} className="mb-2">
          <h3 className="font-display text-[10px] tracking-widest text-parchment-dim uppercase">{CATEGORY_LABEL[cat] ?? cat}</h3>
          <ul className="mt-1 space-y-1">
            {items.map((d) => {
              const cost = d.tiers[0]!.cost;
              const missing = session.missingResources(0, cost);
              const capped = d.unique && session.countBuildings(0, d.id) > 0;
              const active = placement?.building === d.id && (placement.civ ?? undefined) === civArg;
              const disabled = !!missing || capped || d.age > player.age;
              return (
                <li key={d.id}>
                  <button
                    type="button"
                    disabled={disabled}
                    aria-pressed={active}
                    title={missing ? `Not enough ${missing}` : d.description}
                    onClick={() => onPick(active ? null : d.id, civArg)}
                    className={`frame frame-link block w-full px-2 py-1.5 text-left disabled:cursor-not-allowed disabled:opacity-45 ${active ? "border-gold" : ""}`}
                  >
                    <span className="flex items-baseline justify-between gap-2">
                      <span className="font-display text-sm text-gold-bright">{d.name}</span>
                      <span className="text-[10px] text-parchment-dim">
                        {d.footprint.w}×{d.footprint.h}
                        {d.rotatable ? " ↻" : ""}
                      </span>
                    </span>
                    <span className="block text-xs">
                      <Cost cost={cost} have={have} /> · {d.tiers[0]!.buildSeconds}s
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </Panel>
  );
}
