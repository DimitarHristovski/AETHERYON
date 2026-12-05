"use client";

import { useState } from "react";
import { Ownership, Position, Worker } from "@aetheryon/game-engine";
import type { Command, GameSession } from "@aetheryon/simulation";
import { useGameUi, type SelectionInfo } from "./store";
import { CommandPanel, UnitStats, type CommandActions } from "./CommandPanel";
import { actionButton, Cost, Panel, resName } from "./ui";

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
  gathering: "Gathering",
  delivering: "Carrying goods home",
  farming: "Tending the fields",
};

const STAGE_LABEL: Record<string, string> = { fallow: "Fallow — waiting to be planted", growing: "Growing", ripe: "Ripe — ready to harvest" };

export function SelectionPanel({
  session,
  run,
  actions,
}: {
  session: GameSession;
  run: (c: Command, success: string) => void;
  actions: CommandActions;
}) {
  const selection = useGameUi((s) => s.selection);
  const economy = useGameUi((s) => s.economy);
  const [confirmDemolish, setConfirmDemolish] = useState<number | null>(null);

  if (selection.length === 0) {
    return (
      <Panel title="Selection" className="max-w-xl flex-1">
        <p className="text-sm text-parchment-dim">
          Click a building or unit. Shift-click adds workers to the selection; right-click a deposit to gather, a farm or site to
          work it, or open ground to move.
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
        {selection.some((x) => x.unit?.military) ? (
          <CommandPanel selection={selection} actions={actions} />
        ) : (
          <div className="mt-2 flex gap-2">
            <button type="button" className={actionButton} disabled={units.length === 0} onClick={() => run({ type: "stop", player: 0, units }, "Stopped")}>
              STOP
            </button>
          </div>
        )}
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
      {s.raider && <p className="text-xs text-ember">Raider</p>}
      {s.civ !== session.players[s.player]?.kingdom && <p className="text-xs text-parchment-dim">Built by the people of {s.civ}</p>}
      {s.occupation && (
        <div className="mt-2 text-sm" aria-label="Occupation">
          <p>
            Occupied · loyalty {s.occupation.loyalty}/100{" "}
            <span className="text-xs text-parchment-dim">
              (3+ soldiers within 8 tiles raise it; with none it falls and the town rebels at 0)
            </span>
          </p>
          <div className="mt-1 h-2 w-full bg-stone-950">
            <div className={`h-2 ${s.occupation.loyalty < 20 ? "bg-ember" : "bg-gold"}`} style={{ width: `${s.occupation.loyalty}%` }} />
          </div>
        </div>
      )}
      {s.tower && (
        <p className="mt-1 text-xs">
          Tower · {s.tower.attack} damage every {s.tower.cooldown}s at range {s.tower.range}
          {s.tower.ammo && ` · 1 ${resName(s.tower.ammo.resource).toLowerCase()} per ${s.tower.ammo.shotsPerUnit} arrows`}
          {s.tower.firing && <span className="text-gold-bright"> · firing</span>}
        </p>
      )}
      {s.unit?.military && <UnitStats s={s} />}
      {mine && s.unit?.military && <CommandPanel selection={selection} actions={actions} />}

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
          <span className="text-gold-bright">{s.worker.job}</span> · {STATE_LABEL[s.worker.state]}
          {s.worker.carrying && ` · carrying ${s.worker.carrying.amount}/${s.worker.carrying.capacity} ${resName(s.worker.carrying.resource).toLowerCase()}`}
          {s.worker.queued > 1 && ` · ${s.worker.queued - 1} more task${s.worker.queued > 2 ? "s" : ""} queued`}
        </p>
      )}

      {s.farm && (
        <div className="mt-2 text-sm" aria-label="Farm">
          <p>
            <span className="text-gold-bright">{s.farm.crop}</span> · {STAGE_LABEL[s.farm.stage]}
            {s.farm.blighted && <span className="text-ember"> · blighted</span>}
          </p>
          {s.farm.stage === "growing" && (
            <div className="mt-1 h-2 w-full bg-stone-950" aria-label="Crop growth">
              <div className="h-2 bg-[#5f9a3a]" style={{ width: `${Math.round(s.farm.growth * 100)}%` }} />
            </div>
          )}
          <p className="mt-1 text-xs text-parchment-dim">
            {s.farm.growthPerMinute > 0
              ? `Growing ${Math.round(s.farm.growthPerMinute * 100)}% per minute`
              : "Dormant this season"}{" "}
            · fertility {s.farm.fertility} · water {s.farm.water} · stored {s.farm.stock} food · farmers {s.farm.farmers}/{s.farm.maxFarmers}
          </p>
          {mine && (
            <label className="mt-1 flex items-center gap-2 text-xs">
              Next crop
              <select
                value={s.farm.nextCrop}
                onChange={(e) => run({ type: "set-crop", player: 0, farm: s.entity, crop: e.target.value }, "Crop chosen for the next planting")}
                className="frame bg-stone-900 px-2 py-1 text-xs"
              >
                {session.players[0]!.civ.crops.map((c) => (
                  <option key={c.id} value={c.id} title={c.description}>
                    {c.name} ({c.yield} food, {c.growSeconds}s)
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      )}

      {mine && s.training && (
        <div className="mt-2 text-sm" aria-label="Training">
          <div className="flex flex-wrap gap-2">
            {s.training.options.map((o) => (
              <button
                key={o.id}
                type="button"
                className={actionButton}
                disabled={!o.available}
                title={o.reason ?? `${o.seconds}s`}
                onClick={() => run({ type: "train", player: 0, building: s.entity, unit: o.id }, `${o.name} queued`)}
              >
                {o.name.toUpperCase()} <span className="normal-case">(<Cost cost={o.cost} have={economy?.resources} />)</span>
              </button>
            ))}
          </div>
          {s.training.queue.length > 0 && (
            <ol className="mt-1 flex flex-wrap gap-1 text-xs">
              {s.training.queue.map((name, i) => (
                <li key={i}>
                  <button
                    type="button"
                    className="frame px-2 py-0.5 hover:border-ember"
                    title="Cancel and refund"
                    onClick={() => run({ type: "cancel-training", player: 0, building: s.entity, index: i }, "Training cancelled — refunded")}
                  >
                    {i === 0 ? `${name} ${Math.round(s.training!.progress * 100)}%` : name} ✕
                  </button>
                </li>
              ))}
            </ol>
          )}
          {s.training.blocked === "population" && <p className="mt-1 text-xs text-ember">Paused: build more houses.</p>}
          <div className="mt-1.5 flex items-center gap-2 text-xs">
            <button type="button" className={actionButton} onClick={() => actions.setMode("rally")}>
              SET RALLY POINT
            </button>
            <span className="text-parchment-dim">
              {s.rally ? `Rally at ${s.rally.x}, ${s.rally.y}` : "No rally point"} · or right-click the map
            </span>
          </div>
        </div>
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
          {s.farm && (
            <button
              type="button"
              className={actionButton}
              disabled={idle.length === 0 || s.farm.farmers >= s.farm.maxFarmers}
              title={idle.length === 0 ? "No idle workers" : undefined}
              onClick={() => run({ type: "assign", player: 0, units: idle.slice(0, 1), target: s.entity }, "Farmer assigned")}
            >
              + FARMER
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
          {s.gate && (
            <button
              type="button"
              className={actionButton}
              onClick={() => run({ type: "set-gate", player: 0, building: s.entity, locked: !s.gate!.locked }, s.gate!.locked ? "Gate opened for your people" : "Gate locked")}
            >
              {s.gate.locked ? "UNLOCK GATE" : "LOCK GATE"}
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
        <p className="mt-2 text-xs text-parchment-dim">
          Right-click trees, stone or ore to gather, a farm to tend it, or a site to build. Pick a building in Construct to have this worker build it.
        </p>
      )}
    </Panel>
  );
}
