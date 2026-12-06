"use client";

import { useState } from "react";
import { Charge, Division, sovereign, Tincture, type Heraldry as Arms } from "@aetheryon/lore";
import {
  assessFounding,
  CAMPAIGN_SEED,
  foundEmpire,
  GOVERNMENTS,
  POLICIES,
  suggestIdentity,
  WORLD_VERSION,
  threatFor,
  type EmpireIdentity,
  type EmpireState,
  type World,
  type WorldState,
} from "@aetheryon/world-engine";
import type { SettlementSummary } from "@aetheryon/simulation";
import { Heraldry } from "@/components/Heraldry";
import { tinctureName } from "@/lib/heraldry";
import { serverUrl } from "@/game/server";
import { count, FOUNDING_PATHS, PATH_LABEL, pct, tierName } from "./format";
import { RealmPanel, type Act } from "./Conquest";
import { EmpirePeople } from "./People";
import { AdministrationPanel } from "./Administration";
import { DominionPanel } from "./Dominion";
import { MysteriesPanel, type Revelation } from "./Revelations";
import type { CampaignWorld } from "./world.worker";

/** `origin` is the empire as founded: the capital's settlement is always raised from it. */
export type Campaign = { id: string; token: string; createdAt: string; empire: EmpireState; origin?: EmpireState; capital?: SettlementSummary; politics?: WorldState; revelations?: Revelation[]; grounds?: Record<string, SettlementSummary> };

const H = "font-display text-[11px] tracking-widest text-bronze uppercase";
const field = "frame w-full rounded-none bg-stone-900 px-2 py-1.5 text-sm text-parchment focus-visible:outline focus-visible:outline-gold";
const action = "frame px-3 py-2 font-display text-xs tracking-widest hover:text-gold-bright disabled:opacity-40";
const RISK_TONE = { low: "text-[#9fe07a]", moderate: "text-gold-bright", high: "text-[#f28c38]", severe: "text-ember" } as const;

/** The campaign world lacks only the planet cell arrays, which the founding rules never read. */
const asWorld = (w: CampaignWorld) => w as unknown as World;

/** What founding the empire here would mean: supporters, path, risks and prospects. */
export function FoundingCard({ world, territory, onFound }: { world: CampaignWorld; territory: number; onFound: () => void }) {
  const a = assessFounding(asWorld(world), territory);
  return (
    <section className="frame space-y-2 bg-stone-950/60 p-3" aria-label="Founding">
      <h3 className={H}>Founding {sovereign.name}&apos;s empire</h3>
      <p className={`text-sm ${a.eligible ? "text-[#9fe07a]" : "text-ember"}`}>
        {a.eligible ? `Eligible · ${PATH_LABEL[a.path!].name}` : "Not possible here"}
      </p>
      <ul className="text-xs text-parchment-dim">
        {a.reasons.map((r) => (
          <li key={r}>{r}</li>
        ))}
      </ul>
      <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-0.5 text-sm">
        <dt className="text-parchment-dim">Willing supporters</dt>
        <dd>
          {count(a.supporters)} {world.territories[territory]!.population >= 100 && <span className="text-xs text-parchment-dim">({pct(a.support)})</span>}
        </dd>
        <dt className="text-parchment-dim">Available workers</dt>
        <dd>{count(a.workers)}</dd>
        <dt className="text-parchment-dim">Possible recruits</dt>
        <dd>{count(a.recruits)}</dd>
        <dt className="text-parchment-dim">Economic potential</dt>
        <dd>{a.economicPotential}/100</dd>
        <dt className="text-parchment-dim">Political risk</dt>
        <dd className={`capitalize ${RISK_TONE[a.risk]}`}>{a.risk}</dd>
      </dl>
      {a.supporterGroups.length > 0 && (
        <p className="text-xs">
          <span className="text-parchment-dim">Supporters: </span>
          {a.supporterGroups.map((g) => `${count(g.count)} ${g.subrace}`).join(", ")}
        </p>
      )}
      {a.risks.length > 0 && (
        <ul className="text-xs text-[#f2b38c]">
          {a.risks.map((r) => (
            <li key={r}>⚠ {r}</li>
          ))}
        </ul>
      )}
      <p className="text-xs">
        <span className="text-parchment-dim">Defences: </span>
        {a.defences.join(" · ")}
      </p>
      <p className="text-xs">
        <span className="text-parchment-dim">Connections: </span>
        {a.connections.join(" · ")}
      </p>
      {a.eligible && (
        <button type="button" onClick={onFound} className={`${action} w-full text-gold-bright`}>
          FOUND THE EMPIRE HERE
        </button>
      )}
    </section>
  );
}

function Choice<T extends string>({
  legend,
  value,
  options,
  onChange,
}: {
  legend: string;
  value: T;
  options: Record<T, { name: string; description: string } & Record<string, unknown>>;
  onChange: (v: T) => void;
}) {
  return (
    <fieldset>
      <legend className={H}>{legend}</legend>
      <div className="mt-1 grid gap-1 sm:grid-cols-2">
        {(Object.keys(options) as T[]).map((k) => {
          const o = options[k];
          const effects = (["stability", "loyalty", "treasury", "recruits", "appeal", "food"] as const)
            .map((e) => [e, o[e] as number | undefined] as const)
            .filter(([, v]) => v)
            .map(([e, v]) => `${v! > 0 ? "+" : ""}${v}${e === "stability" || e === "loyalty" || e === "appeal" ? "" : "%"} ${e}`);
          return (
            <label key={k} className={`frame block cursor-pointer p-2 text-xs ${value === k ? "bg-stone-800 text-gold-bright" : "hover:bg-stone-850"}`}>
              <input type="radio" className="sr-only" checked={value === k} onChange={() => onChange(k)} />
              <span className="font-display tracking-wider">{o.name}</span>
              <span className="block text-parchment-dim">{o.description}</span>
              <span className="block text-parchment">{effects.join(" · ")}</span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

/** Choose the empire's name, arms, colours, government and policies, then found it on the server. */
export function FoundingDialog({ world, territory, onClose, onFounded }: { world: CampaignWorld; territory: number; onClose: () => void; onFounded: (c: Campaign) => void }) {
  const [id, setId] = useState<EmpireIdentity>(() => suggestIdentity(asWorld(world), territory));
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const preview = foundEmpire(asWorld(world), territory, id);
  const t = world.territories[territory]!;
  const set = (patch: Partial<EmpireIdentity>) => setId({ ...id, ...patch });
  const setArms = (patch: Partial<Arms>) => {
    const arms = { ...id.arms, ...patch } as Arms;
    if (patch.division) arms.field = patch.division === "plain" ? [arms.field[0]] : [arms.field[0], arms.field[1] ?? (arms.field[0] === "sable" ? "purpure" : "sable")];
    set({ arms });
  };

  const submit = async () => {
    setBusy(true);
    setProblems([]);
    try {
      const res = await fetch(`${serverUrl()}/campaign`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ seed: CAMPAIGN_SEED, worldVersion: WORLD_VERSION, territory, identity: id }),
      });
      const body = (await res.json()) as { ok: boolean; reasons?: string[]; token?: string; campaign?: { id: string; createdAt: string; empire: EmpireState; origin?: EmpireState; politics?: WorldState } };
      if (body.ok && body.token && body.campaign) onFounded({ id: body.campaign.id, token: body.token, createdAt: body.campaign.createdAt, empire: body.campaign.empire, origin: body.campaign.origin, politics: body.campaign.politics });
      else setProblems(body.reasons ?? ["the server refused the founding"]);
    } catch {
      setProblems(["The game server is not reachable, and the world's campaigns are kept there. Start it with pnpm dev."]);
    } finally {
      setBusy(false);
    }
  };

  const tinctures = Tincture.options;
  return (
    <div role="dialog" aria-modal="true" aria-label="Found the empire" className="absolute inset-0 z-30 flex items-start justify-center overflow-y-auto bg-stone-950/75 p-4 pt-10">
      <div className="frame w-full max-w-4xl space-y-4 bg-stone-900 p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className={H}>
              {sovereign.name}, {sovereign.epithet}
            </p>
            <h2 className="title-gilded font-display text-2xl font-bold">Found the empire in {t.name}</h2>
            <p className="text-sm text-parchment-dim">{sovereign.description}</p>
          </div>
          <button type="button" onClick={onClose} className={action}>
            CLOSE
          </button>
        </div>

        <div className="grid gap-4 md:grid-cols-[1fr_16rem]">
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block">
                <span className={H}>Name of the empire</span>
                <input className={field} value={id.name} maxLength={48} onChange={(e) => set({ name: e.target.value })} />
              </label>
              <label className="block">
                <span className={H}>Capital</span>
                <input className={field} value={id.capitalName} maxLength={40} onChange={(e) => set({ capitalName: e.target.value })} />
              </label>
            </div>
            <fieldset className="grid gap-2 sm:grid-cols-4">
              <legend className={H}>Imperial arms and colours</legend>
              <label className="block text-xs">
                Division
                <select className={field} value={id.arms.division} onChange={(e) => setArms({ division: e.target.value as Arms["division"] })}>
                  {Division.options.map((d) => (
                    <option key={d} value={d}>
                      {d.replace("-", " ")}
                    </option>
                  ))}
                </select>
              </label>
              {id.arms.field.map((f, i) => (
                <label key={i} className="block text-xs">
                  Field {id.arms.field.length > 1 ? i + 1 : ""}
                  <select
                    className={field}
                    value={f}
                    onChange={(e) => {
                      const next = [...id.arms.field] as Arms["field"];
                      next[i] = e.target.value as Arms["chargeTincture"];
                      setArms({ field: next });
                    }}
                  >
                    {tinctures.map((x) => (
                      <option key={x} value={x}>
                        {tinctureName[x]}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
              <label className="block text-xs">
                Charge
                <select className={field} value={id.arms.charge} onChange={(e) => setArms({ charge: e.target.value as Arms["charge"] })}>
                  {Charge.options.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-xs">
                Charge colour
                <select className={field} value={id.arms.chargeTincture} onChange={(e) => setArms({ chargeTincture: e.target.value as Arms["chargeTincture"] })}>
                  {tinctures.map((x) => (
                    <option key={x} value={x}>
                      {tinctureName[x]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-xs">
                Banner colour
                <input type="color" className="block h-8 w-full" value={id.colors.primary} onChange={(e) => set({ colors: { ...id.colors, primary: e.target.value } })} />
              </label>
              <label className="block text-xs">
                Trim colour
                <input type="color" className="block h-8 w-full" value={id.colors.secondary} onChange={(e) => set({ colors: { ...id.colors, secondary: e.target.value } })} />
              </label>
            </fieldset>
            <Choice legend="Government" value={id.government} options={GOVERNMENTS} onChange={(government) => set({ government })} />
            <Choice legend="Administration" value={id.policies.administrative} options={POLICIES.administrative} onChange={(administrative) => set({ policies: { ...id.policies, administrative } })} />
            <Choice legend="Economy" value={id.policies.economic} options={POLICIES.economic} onChange={(economic) => set({ policies: { ...id.policies, economic } })} />
            <Choice legend="Military doctrine" value={id.policies.military} options={POLICIES.military} onChange={(military) => set({ policies: { ...id.policies, military } })} />
            <Choice legend="Culture" value={id.policies.cultural} options={POLICIES.cultural} onChange={(cultural) => set({ policies: { ...id.policies, cultural } })} />
          </div>

          <aside className="space-y-3">
            <div className="frame flex flex-col items-center gap-2 p-3" style={{ background: `linear-gradient(${id.colors.primary}, #15120f)` }}>
              <Heraldry id="founding-arms" heraldry={id.arms} size={96} title={`Arms of ${id.name}`} />
              <p className="text-center font-display text-sm tracking-widest" style={{ color: id.colors.secondary }}>
                {id.name.toUpperCase() || "—"}
              </p>
            </div>
            {preview.ok ? (
              <EmpireStats empire={preview.empire} compact />
            ) : (
              <ul className="text-sm text-ember">
                {preview.reasons.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            )}
            {problems.length > 0 && (
              <ul role="alert" className="text-sm text-ember">
                {problems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            )}
            <button type="button" disabled={busy || !preview.ok} onClick={submit} className={`${action} w-full text-gold-bright`}>
              {busy ? "FOUNDING…" : "FOUND THE EMPIRE"}
            </button>
          </aside>
        </div>
      </div>
    </div>
  );
}

function EmpireStats({ empire, compact = false }: { empire: EmpireState; compact?: boolean }) {
  const rows: [string, string][] = [
    ["Population", count(empire.population)],
    ["Supporters", count(empire.supporters)],
    ["Workers", count(empire.workers)],
    ["Recruits", count(empire.recruits)],
    ["Stability", `${empire.stability}/100`],
    ["Loyalty", `${empire.loyalty}/100`],
    ["Draws newcomers", `${empire.appeal}/100`],
    ["Treasury", `${count(empire.treasury)} gold`],
    ["Food", count(empire.food)],
  ];
  if (empire.tribute > 0) rows.push(["Tribute owed", `${count(empire.tribute)} gold a year`]);
  return (
    <dl className={`grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 ${compact ? "text-xs" : "text-sm"}`}>
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-parchment-dim">{k}</dt>
          <dd className="text-right tabular-nums">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The player's empire. */
export function EmpirePanel({
  world,
  campaign,
  go,
  onAbandon,
  onEnter,
  onRaiseAnew,
  act,
  onRead,
}: {
  world: CampaignWorld;
  campaign: Campaign;
  onRead: (r: Revelation) => void;
  go: (territory: number) => void;
  onAbandon: () => void;
  onEnter: () => void;
  onRaiseAnew: () => void;
  act: Act;
}) {
  const [confirm, setConfirm] = useState(false);
  const e = campaign.empire;
  const t = world.territories[e.founding]!;
  const k = world.kingdoms[t.kingdom]!;
  const i = e.identity;
  return (
    <div className="space-y-3">
      <div className="flex items-start gap-3">
        <Heraldry id="empire-arms" heraldry={i.arms} size={64} title={`Arms of ${i.name}`} />
        <div>
          <p className={H}>The empire of {sovereign.name}</p>
          <h2 className="title-gilded font-display text-2xl font-bold">{i.name}</h2>
          <p className="text-sm text-parchment-dim">
            Founded {new Date(campaign.createdAt).toLocaleDateString("en-GB")} · {PATH_LABEL[e.path].name.toLowerCase()}
          </p>
        </div>
      </div>
      <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-1 text-sm">
        <dt className="text-parchment-dim">Sovereign</dt>
        <dd>
          {sovereign.name}, {sovereign.epithet}
        </dd>
        <dt className="text-parchment-dim">Capital</dt>
        <dd>
          <button type="button" className="text-gold-bright underline decoration-bronze/50 underline-offset-2" onClick={() => go(e.founding)}>
            {i.capitalName}
          </button>{" "}
          <span className="text-xs text-parchment-dim">
            in {t.name}, formerly of {k.name} · {tierName(t.tier)}
          </span>
        </dd>
        <dt className="text-parchment-dim">Government</dt>
        <dd>{GOVERNMENTS[i.government].name}</dd>
        <dt className="text-parchment-dim">Policies</dt>
        <dd>
          {[POLICIES.administrative[i.policies.administrative].name, POLICIES.economic[i.policies.economic].name, POLICIES.military[i.policies.military].name, POLICIES.cultural[i.policies.cultural].name].join(" · ")}
        </dd>
        <dt className="text-parchment-dim">Territories</dt>
        <dd>{e.territories.length}</dd>
      </dl>
      <DominionPanel world={world} empire={e} />
      <MysteriesPanel world={world} empire={e} revelations={campaign.revelations ?? []} onRead={onRead} go={go} />
      <CapitalStatus world={world} campaign={campaign} onEnter={onEnter} onRaiseAnew={onRaiseAnew} />
      <RealmPanel world={world} empire={e} politics={campaign.politics} act={act} go={go} />
      <AdministrationPanel world={world} empire={e} act={act} go={go} />
      <EmpirePeople empire={e} />
      <EmpireStats empire={e} />
      <div>
        <h3 className={H}>Peoples of the empire</h3>
        <ul className="text-sm">
          {e.peoples.map((g) => (
            <li key={g.kingdom} className="flex justify-between gap-2">
              <span>
                {g.subrace} <span className="text-xs text-parchment-dim">of {world.kingdoms.find((x) => x.slug === g.kingdom)?.name}</span>
              </span>
              <span className="tabular-nums">{count(g.count)}</span>
            </li>
          ))}
        </ul>
      </div>
      <div>
        <h3 className={H}>Buildings of the empire</h3>
        <p className="text-sm">
          {Object.entries(e.buildings)
            .filter(([, n]) => n > 0)
            .map(([b, n]) => `${n.toLocaleString("en-GB")} ${b}`)
            .join(" · ") || "None: the land is empty."}
        </p>
        <p className="mt-1 text-xs text-parchment-dim capitalize">Resources: {e.resources.join(", ")}</p>
      </div>
      <p className="text-xs text-parchment-dim">
        Build, farm and recruit in the capital itself: its peoples raise buildings in their own styles, and peoples who join the empire through integration build there too. The campaign and the capital are kept on the game server.
      </p>
      {confirm ? (
        <div className="frame space-y-2 p-2 text-sm">
          <p>Abandon {i.name}? The campaign is deleted from the server and cannot be recovered.</p>
          <div className="flex gap-2">
            <button type="button" className={`${action} text-ember`} onClick={onAbandon}>
              ABANDON
            </button>
            <button type="button" className={action} onClick={() => setConfirm(false)}>
              KEEP IT
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className={action} onClick={() => setConfirm(true)}>
          ABANDON CAMPAIGN
        </button>
      )}
    </div>
  );
}

export { FOUNDING_PATHS };

/** The capital's state from its last verified save, and the threat hanging over it. */
function CapitalStatus({ world, campaign, onEnter, onRaiseAnew }: { world: CampaignWorld; campaign: Campaign; onEnter: () => void; onRaiseAnew: () => void }) {
  const [confirm, setConfirm] = useState(false);
  const e = campaign.empire;
  const t = world.territories[e.founding]!;
  const threat = threatFor(asWorld(world), e, t);
  const c = campaign.capital;
  const name = e.identity.capitalName;
  return (
    <section className="frame space-y-2 bg-stone-950/60 p-3" aria-label="The capital">
      <h3 className={H}>{name}</h3>
      {c ? (
        <p className={`text-sm ${c.fallen ? "text-ember" : ""}`}>
          {c.fallen
            ? `${name} has fallen to its enemies.`
            : `${c.buildings} buildings · ${c.units} people at work and arms (${c.soldiers} soldiers) · ${c.repelled} of ${c.invasions} assaults repelled · ${Math.floor(c.seconds / 60)} min of history`}
        </p>
      ) : (
        <p className="text-sm text-parchment-dim">Not yet entered: the town still stands as it was when the empire was founded.</p>
      )}
      {threat && (
        <p className="text-xs text-[#f2b38c]">
          ⚔ {threat.name}: {threat.reason} {threat.waves} assaults expected from the {threat.from}
          {c && !c.fallen && c.nextInvasionIn !== null ? `; the next in about ${Math.ceil(c.nextInvasionIn / 60)} min of play.` : `, the first ${Math.round(threat.firstSeconds / 60)} min after you take charge.`}
        </p>
      )}
      {c?.fallen ? (
        confirm ? (
          <div className="flex gap-2">
            <button type="button" className={`${action} text-gold-bright`} onClick={onRaiseAnew}>
              RAISE IT ANEW
            </button>
            <button type="button" className={action} onClick={() => setConfirm(false)}>
              NOT YET
            </button>
          </div>
        ) : (
          <button type="button" className={`${action} w-full`} onClick={() => setConfirm(true)}>
            RAISE THE CAPITAL ANEW (its history is lost)
          </button>
        )
      ) : (
        <button type="button" onClick={onEnter} className={`${action} w-full text-gold-bright`}>
          ENTER {name.toUpperCase()}
        </button>
      )}
    </section>
  );
}
