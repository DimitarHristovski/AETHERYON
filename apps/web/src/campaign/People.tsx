"use client";

import { demographicsOf, districtsOf, PROFESSIONS, SIEGE_RINGS, type Demography, type EmpireState, type Profession, type World } from "@aetheryon/world-engine";
import { count, pct } from "./format";
import type { CampaignWorld } from "./world.worker";

const H = "font-display text-[11px] tracking-widest text-bronze uppercase";
const asWorld = (w: CampaignWorld) => w as unknown as World;

function Bar({ label, value, total, tone = "bg-gold", right }: { label: string; value: number; total: number; tone?: string; right?: string }) {
  const share = total > 0 ? value / total : 0;
  return (
    <div className="text-xs">
      <div className="flex justify-between gap-2">
        <span className="text-parchment-dim">{label}</span>
        <span className="tabular-nums">{right ?? `${count(value)} · ${pct(share)}`}</span>
      </div>
      <div className="h-1 bg-stone-800">
        <div className={`h-1 ${tone}`} style={{ width: `${Math.round(share * 100)}%` }} />
      </div>
    </div>
  );
}

/** Ages, livelihoods, health and (in the empire) loyalty of a territory's people. */
export function PeoplePanel({ world, territory, empire }: { world: CampaignWorld; territory: number; empire: EmpireState | null }) {
  const t = world.territories[territory]!;
  if (t.population < 1) return null;
  const live = empire?.realm?.demography?.[territory];
  const d: Demography = live ?? demographicsOf(asWorld(world), t);
  const professions = (Object.entries(d.professions) as [Profession, number][]).sort((a, b) => b[1] - a[1]).slice(0, 6);
  return (
    <section className="space-y-1.5" aria-label="The people">
      <h3 className={H}>The people{live ? " · under the empire" : ""}</h3>
      <div className="grid grid-cols-3 gap-2">
        <Bar label="Children" value={d.ages.children} total={d.population} tone="bg-[#9fd49a]" right={pct(d.ages.children / Math.max(1, d.population))} />
        <Bar label="Adults" value={d.ages.adults} total={d.population} right={pct(d.ages.adults / Math.max(1, d.population))} />
        <Bar label="Elders" value={d.ages.elders} total={d.population} tone="bg-[#b08a5a]" right={pct(d.ages.elders / Math.max(1, d.population))} />
      </div>
      <Bar label="Health" value={d.health} total={100} tone={d.health < 40 ? "bg-ember" : "bg-[#7fc4a6]"} right={`${d.health}/100`} />
      <div className="grid grid-cols-2 gap-x-3 gap-y-1">
        {professions.map(([p, share]) => (
          <Bar key={p} label={PROFESSIONS[p]} value={Math.round(share * d.population)} total={d.population} tone="bg-bronze" right={pct(share)} />
        ))}
      </div>
      {live && (
        <ul className="text-xs">
          {live.groups.map((g) => (
            <li key={`${g.kingdom}-${g.subrace}`} className="flex justify-between gap-2">
              <span>{g.subrace}</span>
              <span className={`tabular-nums ${g.loyalty < 30 ? "text-ember" : ""}`}>
                {count(g.count)} · loyalty {g.loyalty}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** The districts of a territory's chief town, ring by ring, with any siege the empire presses. */
export function DistrictsPanel({ world, territory, empire }: { world: CampaignWorld; territory: number; empire: EmpireState | null }) {
  const t = world.territories[territory]!;
  const districts = districtsOf(t);
  if (districts.length === 0) return null;
  const siege = empire?.realm?.sieges?.[territory];
  return (
    <section className="space-y-1" aria-label="Districts">
      <h3 className={H}>
        Districts of {t.settlements[0]!.name} ({districts.length})
      </h3>
      {siege && (
        <p className="text-xs text-ember">
          Under siege since season {siege.since + 1}: {SIEGE_RINGS.slice(0, siege.stage).map((r) => r.name).join(" and ")} {siege.stage === 1 ? "has" : "have"} fallen.
        </p>
      )}
      {SIEGE_RINGS.map((r, i) => {
        const ring = districts.filter((d) => d.ring === r.ring);
        if (ring.length === 0) return null;
        const fallen = !!siege && i < siege.stage;
        return (
          <div key={r.ring} className="text-xs">
            <p className={`uppercase tracking-widest ${fallen ? "text-ember" : "text-parchment-dim"}`}>
              {r.name}
              {r.walls ? " · walled" : ""}
              {fallen ? " · taken" : ""}
            </p>
            <p>
              {ring
                .slice(0, 14)
                .map((d) => `${d.name}${d.population ? ` (${count(d.population)})` : ""}`)
                .join(" · ")}
              {ring.length > 14 ? ` · and ${ring.length - 14} more` : ""}
            </p>
          </div>
        );
      })}
    </section>
  );
}

/** The empire's people as a whole, and what last season did to them. */
export function EmpirePeople({ empire }: { empire: EmpireState }) {
  const realm = empire.realm;
  const all = Object.values(realm?.demography ?? {});
  if (!realm || all.length === 0) return null;
  const pop = all.reduce((s, d) => s + d.population, 0);
  const ages = all.reduce((a, d) => ({ children: a.children + d.ages.children, adults: a.adults + d.ages.adults, elders: a.elders + d.ages.elders }), { children: 0, adults: 0, elders: 0 });
  const health = Math.round(all.reduce((s, d) => s + d.health * d.population, 0) / Math.max(1, pop));
  const r = realm.people;
  return (
    <section className="space-y-1" aria-label="The empire's people">
      <h3 className={H}>The empire&apos;s people</h3>
      <div className="grid grid-cols-3 gap-2">
        <Bar label="Children" value={ages.children} total={pop} tone="bg-[#9fd49a]" right={count(ages.children)} />
        <Bar label="Adults" value={ages.adults} total={pop} right={count(ages.adults)} />
        <Bar label="Elders" value={ages.elders} total={pop} tone="bg-[#b08a5a]" right={count(ages.elders)} />
      </div>
      <Bar label="Health" value={health} total={100} tone={health < 40 ? "bg-ember" : "bg-[#7fc4a6]"} right={`${health}/100`} />
      {r && (
        <p className="text-xs text-parchment-dim">
          Last season: {count(r.births)} born, {count(r.deaths)} died, {count(r.immigrants)} arrived from neighbouring lands, {count(r.emigrants)} left
          {r.plague.length ? `; plague struck ${r.plague.length} territories` : ""}.
        </p>
      )}
    </section>
  );
}
