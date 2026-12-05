"use client";

import { useState } from "react";
import { Health, Occupation, Position } from "@aetheryon/game-engine";
import {
  hasMarket,
  incomeSummary,
  quotes,
  rulerLabel,
  seatsOf,
  strength,
  tradeIncome,
  type Command,
  type GameSession,
} from "@aetheryon/simulation";
import { useGameUi, type KingdomView, type PoliticsSnapshot } from "./store";
import { KingdomTraits, kingdomLabel } from "./KingdomPicker";
import { actionButton, resName } from "./ui";

/** Everything the diplomacy and kingdom screens show, read from the simulation. */
export function politicsSnapshot(s: GameSession, mine: number, names: Record<number, string> = {}): PoliticsSnapshot {
  const label = (i: number) => names[i] ?? rulerLabel(s.players[i]!);
  const d = s.diplomacy;
  const me = s.players[mine]!;
  const sec = (ticks: number) => Math.max(0, Math.ceil(ticks / s.ticksPerSecond));
  return {
    me: {
      label: label(mine),
      reputation: me.reputation,
      strength: strength(s, mine),
      overlord: d.overlord[mine]!,
      taxLevel: me.taxLevel,
      hasMarket: hasMarket(s, mine),
    },
    kingdoms: s.players
      .filter((p) => p.index !== mine)
      .map((p) => {
        const r = d.rel(mine, p.index);
        return {
          index: p.index,
          label: label(p.index),
          house: p.ruler.house,
          traits: { ...p.ruler.traits },
          stance: r.stance,
          truceSeconds: sec(r.truceUntil - s.tick),
          nonAggression: r.nonAggression,
          trade: r.trade,
          embargoSeconds: sec(r.embargoUntil - s.tick),
          theirOpinion: d.opinion[p.index]![mine]!,
          myOpinion: d.opinion[mine]![p.index]!,
          reputation: p.reputation,
          strength: strength(s, p.index),
          overlord: d.overlord[p.index]!,
          overlordLabel: d.overlord[p.index]! >= 0 ? label(d.overlord[p.index]!) : null,
          defeated: p.defeated,
          isMyVassal: d.overlord[p.index] === mine,
          tradeIncome: tradeIncome(s, mine, p.index),
        };
      }),
    proposals: d.proposals
      .filter((p) => p.to === mine)
      .map((p) => ({ id: p.id, from: p.from, fromLabel: label(p.from), type: p.type, amount: p.amount, seconds: sec(p.expires - s.tick) })),
    income: incomeSummary(s, mine),
    quotes: quotes(s),
    seats: seatsOf(s, mine).map((e) => {
      const occ = s.world.get(e, Occupation);
      const hp = s.world.get(e, Health)!;
      const p = s.world.get(e, Position)!;
      return {
        entity: e,
        name: `${s.defOf(e)?.name ?? "Seat"} at ${Math.floor(p.x / 1000)}, ${Math.floor(p.y / 1000)}`,
        occupied: occ ? occ.originalOwner : null,
        loyalty: occ ? occ.loyalty : null,
        health: Math.round((hp.current / hp.max) * 100),
      };
    }),
  };
}

const PROPOSAL_TEXT: Record<string, string> = {
  peace: "offers peace",
  alliance: "proposes an alliance",
  "non-aggression": "proposes a non-aggression pact",
  trade: "proposes a trade agreement",
  "offer-vassalage": "offers to become your vassal",
  "demand-vassalage": "demands that you become their vassal",
  "demand-tribute": "demands tribute",
};

const TRAIT_ORDER = ["aggression", "expansionism", "honor", "greed", "diplomacy", "caution", "loyalty"];

function Bar({ value, min = 0, max = 100, tone = "bg-gold" }: { value: number; min?: number; max?: number; tone?: string }) {
  const pct = Math.round(((value - min) / (max - min)) * 100);
  return (
    <div className="h-1.5 w-full bg-stone-950" role="meter" aria-valuenow={value} aria-valuemin={min} aria-valuemax={max}>
      <div className={`h-1.5 ${tone}`} style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
    </div>
  );
}

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div role="dialog" aria-modal="true" aria-label={title} className="pointer-events-auto absolute inset-0 z-30 flex items-start justify-center overflow-y-auto bg-stone-950/70 p-4 pt-20">
      <div className="frame w-full max-w-4xl bg-stone-900 p-5">
        <div className="flex items-center justify-between">
          <h2 className="title-gilded font-display text-2xl font-bold">{title}</h2>
          <button type="button" onClick={onClose} className={actionButton}>
            CLOSE
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function DiplomacyScreen({ run, onClose }: { run: (c: Command, success: string) => void; onClose: () => void }) {
  const politics = useGameUi((s) => s.economy?.politics);
  const [confirmWar, setConfirmWar] = useState<number | null>(null);
  if (!politics) return null;
  const vassal = politics.me.overlord >= 0;
  return (
    <Modal title="Diplomacy" onClose={onClose}>
      <p className="mt-1 text-sm text-parchment-dim">
        {politics.me.label} · reputation {politics.me.reputation}/100 · strength {politics.me.strength}
        {vassal && <span className="text-ember"> · you are a vassal: only your overlord may make war or treaties for you</span>}
      </p>

      {politics.proposals.length > 0 && (
        <section className="mt-4" aria-label="Proposals">
          <h3 className="font-display text-xs tracking-widest text-bronze uppercase">Envoys waiting</h3>
          <ul className="mt-1 space-y-1.5">
            {politics.proposals.map((p) => (
              <li key={p.id} className="frame flex flex-wrap items-center justify-between gap-2 p-2 text-sm">
                <span>
                  <span className="text-gold-bright">{p.fromLabel}</span> {PROPOSAL_TEXT[p.type] ?? p.type}
                  {p.amount && ` (${Object.entries(p.amount).map(([k, v]) => `${v} ${resName(k).toLowerCase()}`).join(", ")})`} ·{" "}
                  <span className="text-parchment-dim">{p.seconds}s</span>
                </span>
                <span className="flex gap-1.5">
                  <button type="button" className={actionButton} onClick={() => run({ type: "respond", player: 0, proposal: p.id, accept: true }, "Accepted")}>
                    ACCEPT
                  </button>
                  <button type="button" className={actionButton} onClick={() => run({ type: "respond", player: 0, proposal: p.id, accept: false }, "Declined")}>
                    DECLINE
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <ul className="mt-4 space-y-3">
        {politics.kingdoms.map((k) => (
          <KingdomCard key={k.index} k={k} me={politics.me} run={run} confirmWar={confirmWar} setConfirmWar={setConfirmWar} />
        ))}
      </ul>
    </Modal>
  );
}

function KingdomCard({
  k,
  me,
  run,
  confirmWar,
  setConfirmWar,
}: {
  k: KingdomView;
  me: PoliticsSnapshot["me"];
  run: (c: Command, success: string) => void;
  confirmWar: number | null;
  setConfirmWar: (i: number | null) => void;
}) {
  const propose = (proposal: Extract<Command, { type: "propose" }>["proposal"], amount?: Record<string, number>) =>
    run({ type: "propose", player: 0, target: k.index, proposal, amount }, "");
  const stanceTone = k.stance === "war" ? "text-ember" : k.stance === "alliance" ? "text-[#9fe07a]" : "text-parchment";
  const vassal = me.overlord >= 0;
  return (
    <li className="frame p-3" aria-label={k.label}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-display text-lg text-gold-bright">{k.label}</p>
        <p className={`font-display text-xs tracking-widest uppercase ${stanceTone}`}>
          {k.defeated ? "fallen" : k.stance}
          {k.truceSeconds > 0 && ` · truce ${k.truceSeconds}s`}
          {k.nonAggression && " · non-aggression"}
          {k.trade && ` · trade +${k.tradeIncome} gold/min`}
          {k.embargoSeconds > 0 && ` · embargo ${k.embargoSeconds}s`}
          {k.isMyVassal && " · your vassal"}
          {!k.isMyVassal && k.overlordLabel && ` · vassal of ${k.overlordLabel}`}
        </p>
      </div>
      <div className="mt-2 grid gap-4 md:grid-cols-[1fr_1fr]">
        <dl className="grid grid-cols-[6rem_1fr] items-center gap-x-2 gap-y-1 text-xs">
          {TRAIT_ORDER.map((t) => (
            <div key={t} className="contents">
              <dt className="capitalize text-parchment-dim">{t}</dt>
              <dd>
                <Bar value={k.traits[t] ?? 0} />
              </dd>
            </div>
          ))}
        </dl>
        <dl className="grid grid-cols-[8rem_1fr] items-center gap-x-2 gap-y-1 text-xs">
          <dt className="text-parchment-dim">Their opinion of you</dt>
          <dd>
            <Bar value={k.theirOpinion} min={-100} max={100} tone={k.theirOpinion < 0 ? "bg-ember" : "bg-[#5f9a3a]"} /> {k.theirOpinion}
          </dd>
          <dt className="text-parchment-dim">Their reputation</dt>
          <dd>
            <Bar value={k.reputation} /> {k.reputation}
          </dd>
          <dt className="text-parchment-dim">Strength vs yours</dt>
          <dd>
            {k.strength} vs {me.strength}
          </dd>
        </dl>
      </div>
      {!k.defeated && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {k.stance === "war" ? (
            <>
              <button type="button" className={actionButton} onClick={() => propose("peace")}>PROPOSE PEACE</button>
              <button type="button" className={actionButton} onClick={() => propose("demand-vassalage")}>DEMAND SURRENDER</button>
              <button type="button" className={actionButton} onClick={() => propose("offer-vassalage")}>SURRENDER AS VASSAL</button>
            </>
          ) : (
            <>
              {!vassal && (
                <button
                  type="button"
                  className={`${actionButton} ${confirmWar === k.index ? "border-ember text-ember" : ""}`}
                  title={k.truceSeconds > 0 || k.stance === "alliance" || k.nonAggression ? "Breaking a treaty costs 30 reputation" : undefined}
                  onClick={() => {
                    if (confirmWar !== k.index) return setConfirmWar(k.index);
                    setConfirmWar(null);
                    run({ type: "declare-war", player: 0, target: k.index }, `War declared on ${k.label}`);
                  }}
                >
                  {confirmWar === k.index ? "CONFIRM WAR" : "DECLARE WAR"}
                </button>
              )}
              {k.stance === "peace" && <button type="button" className={actionButton} onClick={() => propose("alliance")}>PROPOSE ALLIANCE</button>}
              {!k.nonAggression && <button type="button" className={actionButton} onClick={() => propose("non-aggression")}>NON-AGGRESSION PACT</button>}
              {!k.trade && (
                <button type="button" className={actionButton} disabled={!me.hasMarket} title={me.hasMarket ? undefined : "Build a Crown Market first"} onClick={() => propose("trade")}>
                  PROPOSE TRADE
                </button>
              )}
              <button type="button" className={actionButton} onClick={() => propose("demand-tribute", { gold: 100 })}>DEMAND 100 GOLD</button>
              {k.stance === "alliance" && !k.isMyVassal && (
                <button type="button" className={actionButton} onClick={() => run({ type: "cancel-treaty", player: 0, target: k.index, treaty: "alliance" }, "Alliance dissolved")}>
                  END ALLIANCE
                </button>
              )}
              {k.trade && (
                <button type="button" className={actionButton} onClick={() => run({ type: "cancel-treaty", player: 0, target: k.index, treaty: "trade" }, "Trade agreement ended")}>
                  END TRADE
                </button>
              )}
              {k.nonAggression && (
                <button type="button" className={actionButton} onClick={() => run({ type: "cancel-treaty", player: 0, target: k.index, treaty: "non-aggression" }, "Pact ended")}>
                  END PACT
                </button>
              )}
            </>
          )}
          <button type="button" className={actionButton} onClick={() => run({ type: "tribute", player: 0, target: k.index, amount: { gold: 100 } }, "100 gold sent as a gift")}>
            GIFT 100 GOLD
          </button>
          <button
            type="button"
            className={actionButton}
            onClick={() => run({ type: "embargo", player: 0, target: k.index, on: k.embargoSeconds === 0 }, k.embargoSeconds === 0 ? "Embargo imposed" : "Embargo lifted")}
          >
            {k.embargoSeconds === 0 ? "EMBARGO" : "LIFT EMBARGO"}
          </button>
          {k.isMyVassal && (
            <button type="button" className={actionButton} onClick={() => run({ type: "release-vassal", player: 0, target: k.index }, "Vassal released")}>
              RELEASE VASSAL
            </button>
          )}
        </div>
      )}
    </li>
  );
}

export function KingdomScreen({ run, onClose, kingdom }: { run: (c: Command, success: string) => void; onClose: () => void; kingdom: string }) {
  const politics = useGameUi((s) => s.economy?.politics);
  if (!politics) return null;
  return (
    <Modal title="Kingdom" onClose={onClose}>
      <p className="mt-1 text-sm text-parchment-dim">
        {kingdomLabel(kingdom)} · {politics.me.label} · reputation {politics.me.reputation}/100
      </p>
      <section className="frame mt-3 p-3" aria-label="Traits">
        <h3 className="font-display text-xs tracking-widest text-bronze uppercase">Traits</h3>
        <KingdomTraits slug={kingdom} />
      </section>
      <section className="mt-4 grid gap-4 md:grid-cols-2">
        <div className="frame p-3">
          <h3 className="font-display text-xs tracking-widest text-bronze uppercase">Treasury per minute</h3>
          <p className="mt-1 text-sm">
            Taxes +{politics.income.tax} gold · trade +{politics.income.trade} gold
          </p>
          <label className="mt-2 flex items-center gap-2 text-sm">
            Tax rate
            <select
              value={politics.me.taxLevel}
              onChange={(e) => run({ type: "set-tax", player: 0, level: e.target.value as "low" | "normal" | "high" }, `Taxes set to ${e.target.value}`)}
              className="frame bg-stone-900 px-2 py-1 text-sm"
            >
              <option value="low">Low</option>
              <option value="normal">Normal</option>
              <option value="high">High — no new families settle</option>
            </select>
          </label>
        </div>
        <div className="frame p-3">
          <h3 className="font-display text-xs tracking-widest text-bronze uppercase">Settlements</h3>
          <ul className="mt-1 space-y-1 text-sm">
            {politics.seats.map((s) => (
              <li key={s.entity}>
                {s.name} · {s.health}% sound
                {s.occupied !== null && <span className="text-ember"> · occupied, loyalty {s.loyalty}/100</span>}
              </li>
            ))}
            {politics.seats.length === 0 && <li className="text-ember">No settlements remain.</li>}
          </ul>
        </div>
      </section>
    </Modal>
  );
}

/** Market prices and buy/sell buttons, shown on a selected marketplace. */
export function MarketControls({ run }: { run: (c: Command, success: string) => void }) {
  const politics = useGameUi((s) => s.economy?.politics);
  if (!politics) return null;
  return (
    <div className="mt-2 text-sm" aria-label="Market">
      <p className="text-xs text-parchment-dim">Lots of 100 · prices move as kingdoms trade and drift back over time</p>
      <ul className="mt-1 grid grid-cols-2 gap-1.5">
        {politics.quotes.map((q) => (
          <li key={q.resource} className="frame flex items-center justify-between gap-2 px-2 py-1">
            <span className="capitalize">{resName(q.resource)}</span>
            <span className="flex gap-1">
              <button type="button" className={actionButton} onClick={() => run({ type: "market", player: 0, action: "buy", resource: q.resource }, `Bought 100 ${q.resource}`)}>
                BUY {q.buy}
              </button>
              <button type="button" className={actionButton} onClick={() => run({ type: "market", player: 0, action: "sell", resource: q.resource }, `Sold 100 ${q.resource}`)}>
                SELL {q.sell}
              </button>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
