"use client";

import { useState } from "react";
import { assessInvasion, frontier, seaTargets, seasonForecast, SOLDIER_COST, type EmpireState, type Focus, type HoldingPolicy, type World, type WorldState } from "@aetheryon/world-engine";
import { count, pct } from "./format";
import type { CampaignWorld } from "./world.worker";

/** A campaign action sent to the game server, which applies the rules and rolls the dice. */
export type CampaignAction =
  | { type: "invade"; territory: number; policy: HoldingPolicy }
  | { type: "policy"; territory: number; policy: HoldingPolicy }
  | { type: "troops"; count: number }
  | { type: "season" }
  | { type: "appoint"; territory: number; candidate: number }
  | { type: "dismiss"; territory: number }
  | { type: "orders"; territory?: number; province?: number; focus: Focus }
  | { type: "auto-appoint"; on: boolean }
  | { type: "depot"; territory: number }
  | { type: "harbour"; territory: number };
export type Act = (action: CampaignAction) => Promise<{ ok: boolean; reason?: string; text?: string }>;

const H = "font-display text-[11px] tracking-widest text-bronze uppercase";
const action = "frame bg-stone-800 px-2 py-1 font-display text-[11px] tracking-widest hover:bg-stone-700 disabled:cursor-not-allowed disabled:opacity-50";
const asWorld = (w: CampaignWorld) => w as unknown as World;

const POLICY_TEXT: Record<HoldingPolicy, { name: string; detail: string }> = {
  integrate: { name: "Integrate", detail: "Win its people over at a cost in gold; when integration completes they join the empire and their buildings and units become yours." },
  garrison: { name: "Garrison", detail: "Military rule: more tribute and less unrest, but it never becomes part of the empire." },
};

/** Odds and stakes of invading a territory on the empire's frontier. */
export function InvasionCard({ world, empire, politics, territory, act }: { world: CampaignWorld; empire: EmpireState; politics?: WorldState; territory: number; act: Act }) {
  const [policy, setPolicy] = useState<HoldingPolicy>("integrate");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  if (!empire.realm || !(frontier(asWorld(world), empire).includes(territory) || seaTargets(asWorld(world), empire).has(territory))) return null;
  const a = assessInvasion(asWorld(world), empire, territory, politics);
  const tone = a.odds >= 0.75 ? "text-[#9fd49a]" : a.odds >= 0.45 ? "text-gold-bright" : "text-ember";
  return (
    <section className="frame space-y-2 bg-stone-950/60 p-3" aria-label="Invasion">
      <h3 className={H}>{a.landing ? "Across the sea" : <>On the empire&apos;s frontier</>}</h3>
      <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-0.5 text-sm">
        <dt className="text-parchment-dim">Held by</dt>
        <dd>{a.defender.name}</dd>
        <dt className="text-parchment-dim">Defenders</dt>
        <dd className="tabular-nums">{count(a.defenders)}</dd>
        <dt className="text-parchment-dim">Your army</dt>
        <dd className="tabular-nums">{count(a.attackers)}</dd>
        <dt className="text-parchment-dim">Chance of victory</dt>
        <dd className={`tabular-nums ${tone}`}>{pct(a.odds)}</dd>
        <dt className="text-parchment-dim">Expected losses</dt>
        <dd className="tabular-nums">
          {count(a.losses.victory)} if it falls · {count(a.losses.defeat)} if repulsed
        </dd>
      </dl>
      {a.landing && (
        <p className="text-xs text-[#f2b38c]">
          A landing from the sea: the fleet sails {a.landing.distance} steps from the harbour of {world.territories[a.landing.harbour]!.name}. Passage costs {count(a.landing.cost)} gold, and the army lands {Math.round(a.supply.penalty * 100)}% weaker. Beyond the beach it will have no supply until the land is integrated or given a depot.
        </p>
      )}
      {!a.landing && a.supply.penalty > 0 && (
        <p className="text-xs text-[#f2b38c]">
          {Number.isFinite(a.supply.distance) ? `${a.supply.distance} steps from the nearest depot or integrated land` : "No supply line reaches it"}: the army fights {Math.round(a.supply.penalty * 100)}% weaker. Build a supply depot nearer the front.
        </p>
      )}
      {a.siege && (
        <p className="text-xs text-[#f2b38c]">
          A siege: the city falls ring by ring. This assault is on {a.siege.ring} ({a.siege.districts} districts{a.siege.walls ? ", behind walls" : ""}), stage {a.siege.stage + 1} of {a.siege.stages}.
          {a.siege.stage > 0 ? " The rings already taken are held as long as the army presses the siege every other season." : ""}
        </p>
      )}
      <p className="text-xs text-parchment-dim">
        If it falls, its {count(a.preserved.population)} people{a.preserved.peoples.length ? ` (${a.preserved.peoples.join(", ")})` : ""} and {count(a.preserved.buildings)} buildings are kept under occupation.
      </p>
      {a.war && <p className="text-xs text-ember">This means war with {a.defender.name}: it will try to take its land back.</p>}
      <fieldset className="space-y-1 text-xs">
        <legend className="text-parchment-dim">Once taken</legend>
        {(Object.keys(POLICY_TEXT) as HoldingPolicy[]).map((p) => (
          <label key={p} className="flex gap-2">
            <input type="radio" name={`policy-${territory}`} checked={policy === p} onChange={() => setPolicy(p)} />
            <span>
              <span className="text-gold-bright">{POLICY_TEXT[p].name}</span>: {POLICY_TEXT[p].detail}
            </span>
          </label>
        ))}
      </fieldset>
      {!a.ok && <p className="text-xs text-ember">{a.reasons.join("; ")}.</p>}
      {result && <p className="text-sm">{result}</p>}
      <button
        type="button"
        disabled={!a.ok || busy}
        className={`${action} w-full text-gold-bright`}
        onClick={async () => {
          setBusy(true);
          const r = await act({ type: "invade", territory, policy });
          setResult(r.ok ? (r.text ?? null) : `Not possible: ${r.reason}`);
          setBusy(false);
        }}
      >
        {busy ? "THE ARMY MARCHES…" : a.siege ? (a.siege.stage === 0 ? "BESIEGE" : "ASSAULT") : a.landing ? "SAIL AND LAND" : "INVADE"}
      </button>
    </section>
  );
}

/** A conquered territory: occupation, integration and unrest. */
export function HoldingCard({ empire, territory, act }: { empire: EmpireState; territory: number; act: Act }) {
  const h = empire.realm?.holdings[territory];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!h) return null;
  return (
    <section className="frame space-y-2 bg-stone-950/60 p-3" aria-label="Conquered territory">
      <h3 className={H}>{h.status === "integrated" ? "Part of the empire" : "Under occupation"}</h3>
      <p className="text-sm">
        Taken in season {h.since + 1}
        {h.from ? ` from its crown` : ""} · {count(h.population)} people
      </p>
      {h.status === "occupied" && (
        <>
          <Meter label="Integration" value={h.progress} tone="bg-gold" />
          <Meter label="Unrest" value={h.unrest} tone={h.unrest >= 60 ? "bg-ember" : "bg-[#b08a5a]"} />
          {h.unrest >= 60 && <p className="text-xs text-ember">Its people may rise in revolt at the end of the season.</p>}
          <div className="flex gap-1.5">
            {(Object.keys(POLICY_TEXT) as HoldingPolicy[]).map((p) => (
              <button
                key={p}
                type="button"
                disabled={busy || h.policy === p}
                aria-pressed={h.policy === p}
                className={`${action} flex-1 ${h.policy === p ? "text-gold-bright" : ""}`}
                title={POLICY_TEXT[p].detail}
                onClick={async () => {
                  setBusy(true);
                  const r = await act({ type: "policy", territory, policy: p });
                  setError(r.ok ? null : (r.reason ?? "refused"));
                  setBusy(false);
                }}
              >
                {POLICY_TEXT[p].name.toUpperCase()}
              </button>
            ))}
          </div>
          <p className="text-xs text-parchment-dim">{POLICY_TEXT[h.policy].detail}</p>
          {error && <p className="text-xs text-ember">{error}</p>}
        </>
      )}
    </section>
  );
}

function Meter({ label, value, tone }: { label: string; value: number; tone: string }) {
  return (
    <div className="text-xs">
      <div className="flex justify-between">
        <span className="text-parchment-dim">{label}</span>
        <span className="tabular-nums">{Math.round(value)}/100</span>
      </div>
      <div className="h-1.5 bg-stone-800">
        <div className={`h-1.5 ${tone}`} style={{ width: `${Math.round(value)}%` }} />
      </div>
    </div>
  );
}

/** The empire's army, seasons, wars, conquests and chronicle. */
export function RealmPanel({ world, empire, politics, act, go }: { world: CampaignWorld; empire: EmpireState; politics?: WorldState; act: Act; go: (territory: number) => void }) {
  const [busy, setBusy] = useState(false);
  const [hire, setHire] = useState(10);
  const [note, setNote] = useState<string | null>(null);
  const realm = empire.realm;
  if (!realm) return null;
  const f = seasonForecast(empire);
  const run = async (a: CampaignAction) => {
    setBusy(true);
    const r = await act(a);
    setNote(r.ok ? null : `Not possible: ${r.reason}`);
    setBusy(false);
  };
  const holdings = Object.entries(realm.holdings).map(([id, h]) => ({ id: Number(id), h }));
  const room = Math.max(0, f.armyCap - realm.army);
  const kingdomName = (slug: string) => world.kingdoms.find((k) => k.slug === slug)?.name ?? slug;
  return (
    <section className="frame space-y-2 bg-stone-950/60 p-3" aria-label="The realm">
      <h3 className={H}>Season {realm.season + 1} · the army</h3>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-sm">
        <dt className="text-parchment-dim">Field army</dt>
        <dd className="text-right tabular-nums">
          {count(realm.army)} <span className="text-xs text-parchment-dim">of {count(f.armyCap)} the people can field</span>
        </dd>
        <dt className="text-parchment-dim">Marches left</dt>
        <dd className="text-right tabular-nums">{realm.marches}</dd>
        <dt className="text-parchment-dim">Next season</dt>
        <dd className="text-right text-xs tabular-nums">
          +{count(f.taxes)} taxes −{count(f.upkeep)} army{f.integration ? ` −${count(f.integration)} integration` : ""}
          {f.tribute ? ` −${count(f.tribute)} tribute` : ""}
          {f.salaries ? ` −${count(f.salaries)} governors` : ""}
          {f.depots ? ` −${count(f.depots)} depots` : ""} · +{count(f.recruits)} recruits
        </dd>
      </dl>
      <div className="flex items-center gap-1.5 text-xs">
        <label className="flex items-center gap-1">
          Hire
          <input type="number" min={1} max={Math.max(1, room)} value={hire} onChange={(e) => setHire(Math.max(1, Math.floor(Number(e.target.value) || 1)))} className="w-16 bg-stone-800 px-1 py-0.5 tabular-nums" aria-label="Soldiers to hire" />
          soldiers ({count(hire * SOLDIER_COST)} gold)
        </label>
        <button type="button" disabled={busy || room < 1 || hire > room || hire * SOLDIER_COST > empire.treasury} className={action} onClick={() => run({ type: "troops", count: hire })}>
          HIRE
        </button>
      </div>
      <p className="text-xs text-parchment-dim">Choose a territory on the frontier to invade it. Ending the season collects taxes, raises recruits, advances integration and lets your enemies answer.</p>
      <button type="button" disabled={busy} className={`${action} w-full text-gold-bright`} onClick={() => run({ type: "season" })}>
        {busy ? "…" : `END SEASON ${realm.season + 1}`}
      </button>
      {note && <p className="text-xs text-ember">{note}</p>}
      {politics && <p className="text-xs text-parchment-dim">The world has lived {politics.season} seasons{politics.wars.length ? `; ${politics.wars.length} wars rage between the kingdoms` : ""}.</p>}
      {realm.wars.length > 0 && (
        <p className="text-xs">
          <span className="text-ember">At war with</span> {realm.wars.map(kingdomName).join(", ")}
        </p>
      )}
      <p className="text-xs">
        <span className="text-parchment-dim">Peoples who build and train for the empire:</span> {realm.cultures.map((k) => world.kingdoms.find((x) => x.slug === k)?.subrace ?? k).join(", ")}
      </p>
      {holdings.length > 0 && (
        <div>
          <h4 className={H}>Conquests</h4>
          <ul className="text-xs">
            {holdings.map(({ id, h }) => (
              <li key={id} className="flex justify-between gap-2">
                <button type="button" className="text-left text-gold-bright underline decoration-bronze/50 underline-offset-2" onClick={() => go(id)}>
                  {world.territories[id]!.name}
                </button>
                <span className={h.status === "integrated" ? "" : h.unrest >= 60 ? "text-ember" : "text-parchment-dim"}>
                  {h.status === "integrated" ? "integrated" : `${h.policy === "integrate" ? `integrating ${Math.round(h.progress)}%` : "garrisoned"} · unrest ${Math.round(h.unrest)}`}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div>
        <h4 className={H}>Chronicle</h4>
        <ul className="max-h-40 space-y-0.5 overflow-y-auto text-xs">
          {realm.chronicle.map((c, i) => (
            <li key={`${c.season}-${i}`} className={c.kind === "revolt" || c.kind === "counterattack" || c.kind === "repulse" || c.kind === "plague" ? "text-[#f2b38c]" : c.kind === "title" ? "text-gold-bright" : ""}>
              <span className="text-parchment-dim">S{c.season + 1}</span> {c.text}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
