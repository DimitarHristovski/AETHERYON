"use client";

import { useState } from "react";
import type { Command } from "@aetheryon/simulation";
import { useGameUi } from "./store";
import { Panel } from "./ui";

const PRIORITIES = [
  ["food", "Food"],
  ["wood", "Wood"],
  ["stone", "Stone"],
  ["iron", "Iron"],
  ["gold", "Gold"],
] as const;

export function EconomyPanel({ run }: { run: (c: Command, success: string) => void }) {
  const eco = useGameUi((s) => s.economy);
  const [open, setOpen] = useState(true);
  if (!eco) return null;
  const wf = eco.workforce;
  const jobs: [string, number][] = [
    ["Idle", wf.idle],
    ["Building", wf.building + wf.repairing],
    ["Farming", wf.farming],
    ["Wood", wf.wood],
    ["Stone", wf.stone],
    ["Iron", wf.iron],
    ["Gold", wf.gold],
    ["Other", wf.other + wf.moving],
  ];
  return (
    <Panel title="Economy" className="relative">
      <button type="button" onClick={() => setOpen(!open)} className="absolute top-2 right-3 text-xs text-parchment-dim" aria-expanded={open}>
        {open ? "hide" : "show"}
      </button>
      <p className="text-xs">
        <span className="capitalize">{eco.season}</span> · next season in {Math.ceil(eco.secondsToNextSeason / 60)} min
      </p>
      <p className={`text-xs ${eco.starving ? "text-ember" : "text-parchment-dim"}`}>
        {eco.starving ? "Starving — inhabitants will leave" : `Upkeep ${eco.foodPerMinute} food/min`}
      </p>
      {open && (
        <>
          <dl className="mt-2 grid grid-cols-4 gap-x-2 gap-y-0.5 text-xs">
            {jobs.map(([k, v]) => (
              <div key={k} className={k === "Idle" && v > 0 ? "text-gold-bright" : undefined}>
                <dt className="text-[10px] text-parchment-dim">{k}</dt>
                <dd className="tabular-nums">{v}</dd>
              </div>
            ))}
          </dl>
          <label className="mt-2 flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={eco.autoAssign}
              onChange={(e) => run({ type: "set-economy", player: 0, autoAssign: e.target.checked }, e.target.checked ? "Idle workers will be assigned automatically" : "Automatic assignment off")}
              className="accent-[#c9a227]"
            />
            Assign idle workers automatically
          </label>
          <fieldset className="mt-1" disabled={!eco.autoAssign}>
            <legend className="text-[10px] text-parchment-dim">Priorities (0–5)</legend>
            {PRIORITIES.map(([key, label]) => (
              <label key={key} className="flex items-center gap-2 text-xs">
                <span className="w-10">{label}</span>
                <input
                  type="range"
                  min={0}
                  max={5}
                  step={1}
                  value={eco.priorities[key]}
                  onChange={(e) => run({ type: "set-economy", player: 0, priorities: { [key]: Number(e.target.value) } }, "")}
                  className="flex-1 accent-[#c9a227] disabled:opacity-40"
                  aria-label={`${label} priority`}
                />
                <span className="w-3 tabular-nums">{eco.priorities[key]}</span>
              </label>
            ))}
          </fieldset>
        </>
      )}
    </Panel>
  );
}
