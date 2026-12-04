"use client";

import { useState } from "react";
import { Ownership, Position, Worker } from "@aetheryon/game-engine";
import type { Command, GameSession } from "@aetheryon/simulation";
import { useGameUi, type SelectionInfo } from "./store";
import { actionButton, Cost, Panel } from "./ui";

/** Idle workers of player 0, nearest to the given entity first. */
function idleWorkersNear(session: GameSession, target: number): number[] {
  const w = session.world;
  const t = w.get(target, Position)!;
  return w
    .query(Worker, Ownership, Position)
    .filter((e) => w.get(e, Ownership)!.player === 0 && w.get(e, Worker)!.tasks.length === 0)
    .sort((a, b) => {
      const pa = w.get(a, Position)!;
      const pb = w.get(b, Position)!;
      return Math.hypot(pa.x - t.x, pa.y - t.y) - Math.hypot(pb.x - t.x, pb.y - t.y) || a - b;
    });
}

const STATE_LABEL: Record<string, string> = {
  idle: "Idle",
  moving: "Walking",
  building: "Building",
  repairing: "Repairing",
  waiting: "Waiting",
};

export function SelectionPanel({ session, run }: { session: GameSession; run: (c: Command, success: string) => void }) {
  const selection = useGameUi((s) => s.selection);
  const economy = useGameUi((s) => s.economy);
  const [confirmDemolish, setConfirmDemolish] = useState<number | null>(null);

  if (selection.length === 0) {
    return (
      <Panel title="Selection" className="max-w-xl flex-1">
        <p className="text-sm text-parchment-dim">
          Click a building or unit. Shift-click adds workers to the selection; right-click a site or a damaged building to assign
          them, or open ground to move.
        </p>
      </Panel>
    );
  }

  if (selection.length > 1) {
    const counts = new Map<string, number>();
    for (const s of selection) counts.set(s.name, (counts.get(s.name) ?? 0) + 1);
    const units = selection.filter((s) => s.category === "unit" && s.player === 0).map((s) => s.entity);
    return (
      <Panel title={`Selection · ${selection.length}`} className="max-w-xl flex-1">
        <p className="text-sm">{[...counts.entries()].map(([n, c]) => `${c}× ${n}`).join(", ")}</p>
        <p className="mt-1 text-xs text-parchment-dim">
          {selection.filter((s) => s.worker).map((s) => STATE_LABEL[s.worker!.state]).join(" · ")}
        </p>
        <div className="mt-2 flex gap-2">
          <button type="button" className={actionButton} disabled={units.length === 0} onClick={() => run({ type: "stop", player: 0, units }, "Stopped")}>
            STOP
          </button>
        </div>
      </Panel>
    );
  }

  const s: SelectionInfo = selection[0]!;
  const mine = s.player === 0;
  const isBuilding = s.category === "building";
  const upgrade = isBuilding ? session.upgradeInfo(s.entity) : null;
  const demolish = isBuilding ? session.demolishInfo(s.entity) : null;
  const damaged = !!s.health && s.health.current < s.health.max && !s.construction;
  const idle = mine && isBuilding ? idleWorkersNear(session, s.entity) : [];

  return (
    <Panel title="Selection" className="max-w-xl flex-1">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-display text-lg text-gold-bright">{s.name}</p>
        <p className="text-xs text-parchment-dim">
          {mine ? "Yours" : `Rival kingdom ${s.player}`}
          {s.tier && ` · Tier ${s.tier.level} — ${s.tier.name}`}
          {s.health && ` · ${s.health.current}/${s.health.max} HP`}
        </p>
      </div>
      <p className="text-sm text-parchment-dim">{s.tier?.visual ?? s.description}</p>

      {s.construction && (
        <div className="mt-2" aria-label="Construction progress">
          <div className="h-2 w-full bg-stone-950">
            <div className="h-2 bg-gold" style={{ width: `${Math.round(s.construction.progress * 100)}%` }} />
          </div>
          <p className="mt-1 text-xs">
            {s.construction.kind === "build" ? "Under construction" : "Upgrading"} · {Math.round(s.construction.progress * 100)}% ·{" "}
            {s.construction.builders}/{s.construction.maxBuilders} builders ·{" "}
            {s.construction.builders > 0 ? `${s.construction.secondsLeft}s left` : "waiting for builders"}
          </p>
        </div>
      )}

      {s.worker && (
        <p className="mt-1 text-sm">
          {STATE_LABEL[s.worker.state]}
          {s.worker.queued > 1 && ` · ${s.worker.queued - 1} more task${s.worker.queued > 2 ? "s" : ""} queued`}
        </p>
      )}

      {mine && (
        <div className="mt-2 flex flex-wrap gap-2">
          {s.construction && (
            <>
              <button
                type="button"
                className={actionButton}
                disabled={idle.length === 0 || s.construction.builders >= s.construction.maxBuilders}
                title={idle.length === 0 ? "No idle workers" : undefined}
                onClick={() => run({ type: "assign", player: 0, units: idle.slice(0, 1), target: s.entity }, "Builder sent")}
              >
                + BUILDER
              </button>
              <button type="button" className={actionButton} onClick={() => run({ type: "cancel", player: 0, building: s.entity }, "Cancelled — unspent resources refunded")}>
                CANCEL
              </button>
            </>
          )}
          {upgrade && upgrade.tier && !s.construction && (
            <button
              type="button"
              className={actionButton}
              disabled={!upgrade.available}
              title={upgrade.reason ?? upgrade.visual}
              onClick={() => run({ type: "upgrade", player: 0, building: s.entity }, `Upgrading to ${upgrade.name}`)}
            >
              UPGRADE → {upgrade.name?.toUpperCase()} <span className="normal-case">(<Cost cost={upgrade.cost!} have={economy?.resources} />)</span>
            </button>
          )}
          {damaged && (
            <button
              type="button"
              className={actionButton}
              disabled={idle.length === 0}
              title={idle.length === 0 ? "No idle workers" : "Costs up to half the building's tier I cost for a full repair"}
              onClick={() => run({ type: "assign", player: 0, units: idle.slice(0, 1), target: s.entity }, "Repair started")}
            >
              REPAIR
            </button>
          )}
          {demolish?.available && (
            <button
              type="button"
              className={`${actionButton} ${confirmDemolish === s.entity ? "border-ember text-ember" : ""}`}
              onClick={() => {
                if (confirmDemolish !== s.entity) return setConfirmDemolish(s.entity);
                setConfirmDemolish(null);
                run({ type: "demolish", player: 0, building: s.entity }, "Demolished");
              }}
            >
              {confirmDemolish === s.entity ? "CONFIRM DEMOLISH" : "DEMOLISH"}
              {Object.keys(demolish.refund).length > 0 && (
                <span className="normal-case">
                  {" "}
                  (refund <Cost cost={demolish.refund} />)
                </span>
              )}
            </button>
          )}
          {s.isWorker && (
            <button type="button" className={actionButton} onClick={() => run({ type: "stop", player: 0, units: [s.entity] }, "Stopped")}>
              STOP
            </button>
          )}
        </div>
      )}
      {mine && s.isWorker && (
        <p className="mt-2 text-xs text-parchment-dim">Pick a building in Construct to have this worker build it, or right-click a site.</p>
      )}
    </Panel>
  );
}
