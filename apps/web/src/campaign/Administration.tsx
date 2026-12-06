"use client";

import { useState } from "react";
import { AUTO_APPOINT_POPULATION, DEPOT_COST, HARBOUR_COST, HARBOUR_UPKEEP, NAVAL_RANGE, DEPOT_UPKEEP, FOCUS, governorCandidates, seasonForecast, supplyMap, type EmpireState, type Focus, type Governor, type World } from "@aetheryon/world-engine";
import type { Act, CampaignAction } from "./Conquest";
import { count } from "./format";
import type { CampaignWorld } from "./world.worker";

const H = "font-display text-[11px] tracking-widest text-bronze uppercase";
const action = "frame bg-stone-800 px-2 py-1 font-display text-[11px] tracking-widest hover:bg-stone-700 disabled:cursor-not-allowed disabled:opacity-50";
const asWorld = (w: CampaignWorld) => w as unknown as World;

function useAct(act: Act) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (a: CampaignAction) => {
    setBusy(true);
    const r = await act(a);
    setError(r.ok ? null : (r.reason ?? "refused"));
    setBusy(false);
  };
  return { busy, error, run };
}

function Skills({ g }: { g: Governor }) {
  return (
    <span className="block text-xs tabular-nums text-parchment-dim">
      administration {g.administration} · martial {g.martial} · stewardship {g.stewardship} · loyalty <span className={g.loyalty < 25 ? "text-ember" : ""}>{g.loyalty}</span> · {g.salary} gold a season
    </span>
  );
}

/** Governor, standing orders and supply for one of the empire's territories. */
export function GovernanceCard({ world, empire, territory, act }: { world: CampaignWorld; empire: EmpireState; territory: number; act: Act }) {
  const { busy, error, run } = useAct(act);
  const realm = empire.realm;
  if (!realm || !empire.territories.includes(territory)) return null;
  const t = world.territories[territory]!;
  const g = realm.governors?.[territory];
  const focus: Focus = realm.orders?.[territory] ?? "balanced";
  const supplied = supplyMap(asWorld(world), empire).get(territory);
  const depot = realm.depots?.includes(territory);
  const inProvince = empire.territories.filter((id) => world.territories[id]!.province === t.province).length;
  return (
    <section className="frame space-y-2 bg-stone-950/60 p-3" aria-label="Governance">
      <h3 className={H}>Governance</h3>
      {g ? (
        <div className="space-y-1">
          <p className="text-sm">
            Governed by <span className="text-gold-bright">{g.name}</span> <span className="text-xs text-parchment-dim">({g.subrace}, since season {g.since + 1})</span>
          </p>
          <Skills g={g} />
          {g.loyalty < 25 && <p className="text-xs text-ember">Disloyal: skimming a tenth of the taxes{g.loyalty < 10 ? ", and may defect" : ""}.</p>}
          <button type="button" disabled={busy} className={action} onClick={() => run({ type: "dismiss", territory })}>
            DISMISS
          </button>
        </div>
      ) : (
        <div className="space-y-1">
          <p className="text-xs text-parchment-dim">No governor. Candidates from its people this season:</p>
          <ul className="space-y-1">
            {governorCandidates(asWorld(world), empire, territory).map((c, i) => (
              <li key={i} className="flex items-start justify-between gap-2">
                <span className="text-sm">
                  {c.name} <span className="text-xs text-parchment-dim">({c.subrace})</span>
                  <br />
                  <Skills g={c} />
                </span>
                <button type="button" disabled={busy} className={action} onClick={() => run({ type: "appoint", territory, candidate: i })}>
                  APPOINT
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div>
        <p className="text-xs text-parchment-dim">Standing orders</p>
        <div className="mt-0.5 flex flex-wrap gap-1">
          {(Object.keys(FOCUS) as Focus[]).map((f) => (
            <button key={f} type="button" disabled={busy || f === focus} aria-pressed={f === focus} title={FOCUS[f].detail} className={`${action} ${f === focus ? "text-gold-bright" : ""}`} onClick={() => run({ type: "orders", territory, focus: f })}>
              {FOCUS[f].name.toUpperCase()}
            </button>
          ))}
        </div>
        <p className="mt-0.5 text-xs text-parchment-dim">{FOCUS[focus].detail}</p>
        {inProvince > 1 && (
          <button type="button" disabled={busy} className={`${action} mt-1`} onClick={() => run({ type: "orders", province: t.province, focus })}>
            GIVE THESE ORDERS TO ALL {inProvince} OF THE EMPIRE&apos;S TERRITORIES IN {world.provinces[t.province]!.name.toUpperCase()}
          </button>
        )}
      </div>
      <p className="text-xs">
        <span className="text-parchment-dim">Supply: </span>
        {depot ? "a depot stands here" : supplied === 0 ? "fed from its own granaries" : supplied !== undefined ? `${supplied} steps from the nearest depot or integrated land` : "cut off"}
      </p>
      {!depot && (
        <button type="button" disabled={busy || empire.treasury < DEPOT_COST} className={action} title={`Extends supply lines; ${DEPOT_UPKEEP} gold a season to keep`} onClick={() => run({ type: "depot", territory })}>
          BUILD A SUPPLY DEPOT ({DEPOT_COST} GOLD)
        </button>
      )}
      {t.coastal &&
        (realm.harbours?.includes(territory) ? (
          <p className="text-xs">A harbour stands here: fleets sail to any coast within {NAVAL_RANGE} steps.</p>
        ) : (
          <button type="button" disabled={busy || empire.treasury < HARBOUR_COST} className={action} title={`Fleets reach any coast within ${NAVAL_RANGE} steps; ${HARBOUR_UPKEEP} gold a season to keep`} onClick={() => run({ type: "harbour", territory })}>
            BUILD A HARBOUR ({HARBOUR_COST} GOLD)
          </button>
        ))}
      {error && <p className="text-xs text-ember">{error}</p>}
    </section>
  );
}

/** The empire's administration as a whole: governors, depots, granaries and standing orders. */
export function AdministrationPanel({ world, empire, act, go }: { world: CampaignWorld; empire: EmpireState; act: Act; go: (territory: number) => void }) {
  const { busy, error, run } = useAct(act);
  const realm = empire.realm;
  if (!realm) return null;
  const f = seasonForecast(empire);
  const governed = Object.keys(realm.governors ?? {}).length;
  const report = realm.admin;
  return (
    <section className="frame space-y-2 bg-stone-950/60 p-3" aria-label="Administration">
      <h3 className={H}>Administration</h3>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-sm">
        <dt className="text-parchment-dim">Governors</dt>
        <dd className="text-right tabular-nums">
          {governed} of {empire.territories.length} territories · {count(f.salaries)} gold a season
        </dd>
        <dt className="text-parchment-dim">Depots and harbours</dt>
        <dd className="text-right tabular-nums">
          {realm.depots?.length ?? 0} depots · {realm.harbours?.length ?? 0} harbours · {count(f.depots)} gold a season
        </dd>
        <dt className="text-parchment-dim">Granaries</dt>
        <dd className={`text-right tabular-nums ${f.food < f.foodNeeded ? "text-ember" : ""}`}>
          {count(empire.food)} · +{count(f.food)} harvest −{count(f.foodNeeded)} the army eats
        </dd>
      </dl>
      {realm.depots && realm.depots.length > 0 && (
        <p className="text-xs">
          Depots:{" "}
          {realm.depots.map((d, i) => (
            <span key={d}>
              {i > 0 && ", "}
              <button type="button" className="text-gold-bright underline decoration-bronze/50 underline-offset-2" onClick={() => go(d)}>
                {world.territories[d]!.name}
              </button>
            </span>
          ))}
        </p>
      )}
      <label className="flex items-center gap-2 text-xs">
        <input type="checkbox" checked={!!realm.autoAppoint} disabled={busy} onChange={(e) => run({ type: "auto-appoint", on: e.target.checked })} />
        Appoint the ablest candidate wherever a territory of {count(AUTO_APPOINT_POPULATION)} or more people has no governor
      </label>
      {report && (
        <p className="text-xs text-parchment-dim">
          Last season: {count(report.salaries)} gold in salaries
          {report.embezzled ? `, ${count(report.embezzled)} skimmed by disloyal governors` : ""}
          {report.appointed.length ? `, ${report.appointed.length} governors appointed` : ""}
          {report.defected.length ? `, ${report.defected.length} defected` : ""}
          {report.starving ? `, ${report.starving} soldiers lost to hunger` : ""}
          {report.attrition ? `, ${report.attrition} lost on a distant siege` : ""}.
        </p>
      )}
      <p className="text-xs text-parchment-dim">Open a territory of the empire to appoint its governor, give standing orders (for it or its whole province) or build a supply depot.</p>
      {error && <p className="text-xs text-ember">{error}</p>}
    </section>
  );
}
