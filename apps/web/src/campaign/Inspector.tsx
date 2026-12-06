"use client";

import { ecosystemFor } from "@aetheryon/game-config";
import { heavens } from "@aetheryon/lore/heavens";
import { SETTLEMENT_TIERS, type EmpireState, type Territory, type WorldState } from "@aetheryon/world-engine";
import { KingdomAffairs, TerritoryHolder, WorldAffairs } from "./Politics";
import { DistrictsPanel, PeoplePanel } from "./People";
import { GovernanceCard } from "./Administration";
import { PlaceOfPower } from "./Revelations";
import { HoldingCard, InvasionCard, type Act } from "./Conquest";
import type { CampaignWorld } from "./world.worker";
import { biomeName, count, pct, STATE_LABEL, tierName } from "./format";
import { FoundingCard } from "./Founding";

export type Selection = { level: "planet" } | { level: "empire" } | { level: "continent" | "kingdom" | "province" | "territory"; id: number };

/** Founding context for territory panels. */
export type FoundingContext = { empireTerritories: number[] | null; empireName: string | null; onFound: (territory: number) => void; empire: EmpireState | null; act: Act; politics: WorldState | null; descend: (territory: number) => void };

type Nav = (s: Selection) => void;

const H = "font-display text-[11px] tracking-widest text-bronze uppercase";

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="contents">
      <dt className="text-parchment-dim">{k}</dt>
      <dd>{v}</dd>
    </div>
  );
}

function Link({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="text-left text-gold-bright underline decoration-bronze/50 underline-offset-2 hover:decoration-gold">
      {children}
    </button>
  );
}

export function Inspector({ world, sel, go, founding }: { world: CampaignWorld; sel: Selection; go: Nav; founding: FoundingContext }) {
  if (sel.level === "planet" || sel.level === "empire") return <PlanetPanel world={world} go={go} politics={founding.politics} />;
  if (sel.level === "continent") return <ContinentPanel world={world} id={sel.id} go={go} />;
  if (sel.level === "kingdom") return <KingdomPanel world={world} id={sel.id} go={go} politics={founding.politics} />;
  if (sel.level === "province") return <ProvincePanel world={world} id={sel.id} go={go} />;
  return <TerritoryPanel world={world} id={sel.id} go={go} founding={founding} />;
}

/** The suns, moons, sister worlds and constellations of Aetheryon's sky. */
function Heavens() {
  const groups = [
    { title: "Twin suns", items: heavens.suns },
    { title: "Moons", items: heavens.moons },
    { title: "Sister worlds", items: heavens.planets },
  ];
  return (
    <div>
      <h3 className={H}>The heavens</h3>
      {groups.map((g) => (
        <div key={g.title} className="mt-1">
          <p className="text-[11px] uppercase tracking-widest text-parchment-dim">{g.title}</p>
          <ul className="space-y-0.5 text-sm">
            {g.items.map((b) => (
              <li key={b.slug} title={b.description}>
                <span className="mr-1.5 inline-block h-2 w-2 rounded-full align-middle" style={{ background: b.color }} />
                {b.name} <span className="text-parchment-dim">· {b.title}</span>
              </li>
            ))}
          </ul>
        </div>
      ))}
      <p className="mt-1 text-[11px] uppercase tracking-widest text-parchment-dim">Constellations</p>
      <p className="text-sm">{heavens.constellations.map((c) => c.name.replace(/^The /, "")).join(" · ")}</p>
    </div>
  );
}

function PlanetPanel({ world, go, politics }: { world: CampaignWorld; go: Nav; politics: WorldState | null }) {
  const s = world.totals.settlements;
  const circumference = world.width * world.totals.kmPerCell;
  const km = (v: number) => `${Math.round(v).toLocaleString("en-GB")} km`;
  const land = world.territories.reduce((a, t) => a + t.areaKm2, 0);
  return (
    <div className="space-y-3">
      <div>
        <h2 className="title-gilded font-display text-2xl font-bold">Aetheryon</h2>
        <p className="text-sm text-parchment-dim">An ancient planet, already full of kingdoms at the height of their power. Choose a continent, kingdom or territory to inspect it.</p>
        <p className="mt-1 text-sm text-parchment-dim">{heavens.summary}</p>
      </div>
      <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-1 text-sm">
        <Row k="Diameter" v={km(circumference / Math.PI)} />
        <Row k="Circumference" v={km(circumference)} />
        <Row k="Surface" v={`${(circumference ** 2 / Math.PI / 1e9).toFixed(1)} billion km²`} />
        <Row k="Land" v={`${(land / 1e9).toFixed(1)} billion km²`} />
        <Row k="Inhabitants" v={count(world.totals.population)} />
        <Row k="Continents" v={`${world.continents.length} known`} />
        <Row k="Kingdoms" v={world.kingdoms.length} />
        <Row k="Provinces" v={world.provinces.length.toLocaleString("en-GB")} />
        <Row k="Territories" v={world.territories.length.toLocaleString("en-GB")} />
        <Row k="Settlements" v={Object.values(s).reduce((a, b) => a + b, 0).toLocaleString("en-GB")} />
      </dl>
      <div>
        <h3 className={H}>Settlements by size</h3>
        <ul className="mt-1 grid grid-cols-2 gap-x-3 text-sm">
          {SETTLEMENT_TIERS.slice(1)
            .map((t) => t.name)
            .reverse()
            .map((n) => (
              <li key={n} className="flex justify-between">
                <span className="text-parchment-dim">{n}</span>
                <span className="tabular-nums">{(s[n] ?? 0).toLocaleString("en-GB")}</span>
              </li>
            ))}
        </ul>
      </div>
      {politics && <WorldAffairs world={world} politics={politics} goKingdom={(k) => go({ level: "kingdom", id: k })} goTerritory={(t) => go({ level: "territory", id: t })} />}
      <Heavens />
      <div>
        <h3 className={H}>Continents</h3>
        <ul className="mt-1 space-y-0.5 text-sm">
          {[...world.continents]
            .sort((a, b) => b.population - a.population)
            .map((c) => (
              <li key={c.index} className="flex justify-between gap-2">
                <Link onClick={() => go({ level: "continent", id: c.index })}>{c.name}</Link>
                <span className="text-parchment-dim">
                  {c.raceName} · {count(c.population)}
                </span>
              </li>
            ))}
        </ul>
      </div>
    </div>
  );
}

function ContinentPanel({ world, id, go }: { world: CampaignWorld; id: number; go: Nav }) {
  const c = world.continents[id]!;
  const ks = c.kingdoms.map((k) => world.kingdoms[k]!).sort((a, b) => b.population - a.population);
  return (
    <div className="space-y-3">
      <div>
        <p className={H}>Continent</p>
        <h2 className="title-gilded font-display text-2xl font-bold">{c.name}</h2>
        <p className="text-sm text-parchment-dim">
          Homeland of the {c.raceName} · {count(c.population)} inhabitants
        </p>
      </div>
      <ul className="space-y-1 text-sm">
        {ks.map((k) => (
          <li key={k.index} className="flex items-baseline justify-between gap-2">
            <span>
              <Link onClick={() => go({ level: "kingdom", id: k.index })}>{k.name}</Link> <span className="text-xs text-parchment-dim">{k.subrace}</span>
            </span>
            <span className="text-xs text-parchment-dim tabular-nums">{count(k.population)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function KingdomPanel({ world, id, go, politics }: { world: CampaignWorld; id: number; go: Nav; politics: WorldState | null }) {
  const k = world.kingdoms[id]!;
  const capital = world.territories[k.capital.territory]!;
  const provinces = k.provinces.map((p) => world.provinces[p]!).sort((a, b) => b.population - a.population);
  return (
    <div className="space-y-3">
      <div>
        <p className={H}>
          Kingdom of <Link onClick={() => go({ level: "continent", id: k.continent })}>{world.continents[k.continent]!.name}</Link>
        </p>
        <h2 className="title-gilded font-display text-2xl font-bold">{k.name}</h2>
        <p className="text-sm text-parchment-dim">
          {k.subrace} · {k.government}
        </p>
        <p className="mt-1 flex flex-wrap gap-1">
          {k.identity.map((i) => (
            <span key={i} className="frame px-1.5 py-0.5 font-display text-[10px] tracking-widest text-gold">
              {i.toUpperCase()}
            </span>
          ))}
        </p>
      </div>
      <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-1 text-sm">
        <Row k="Ruler" v={`${k.ruler.title} ${k.ruler.name}`} />
        <Row k="Dynasty" v={k.dynasty} />
        <Row k="Royal capital" v={<Link onClick={() => go({ level: "territory", id: capital.id })}>{k.capital.name}</Link>} />
        <Row k="Capital size" v={`${tierName(capital.settlements[0]?.tier ?? 0)} · ${count(capital.settlements[0]?.population ?? 0)}`} />
        <Row k="Population" v={count(k.population)} />
        <Row k="Treasury" v={`${count(k.wealth)} gold`} />
        <Row k="Standing army" v={count(k.army.standing)} />
        <Row k="Reserves" v={count(k.army.reserves)} />
        <Row k="Stability" v={`${k.stability}/100`} />
        <Row k="Age reached" v={["", "I", "II", "III", "IV", "V"][k.age]} />
        <Row k="Territories" v={`${k.territories} in ${k.provinces.length} provinces`} />
      </dl>
      {politics && <KingdomAffairs world={world} politics={politics} kingdom={id} goKingdom={(x) => go({ level: "kingdom", id: x })} />}
      <div>
        <h3 className={H}>Provinces</h3>
        <ul className="mt-1 max-h-48 space-y-0.5 overflow-y-auto text-sm">
          {provinces.map((p) => (
            <li key={p.id} className="flex justify-between gap-2">
              <Link onClick={() => go({ level: "province", id: p.id })}>{p.name}</Link>
              <span className="text-xs text-parchment-dim tabular-nums">{count(p.population)}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function ProvincePanel({ world, id, go }: { world: CampaignWorld; id: number; go: Nav }) {
  const p = world.provinces[id]!;
  const k = world.kingdoms[p.kingdom]!;
  const ts = p.territories.map((t) => world.territories[t]!).sort((a, b) => b.population - a.population);
  return (
    <div className="space-y-3">
      <div>
        <p className={H}>
          Province of <Link onClick={() => go({ level: "kingdom", id: k.index })}>{k.name}</Link>
        </p>
        <h2 className="title-gilded font-display text-2xl font-bold">{p.name}</h2>
        <p className="text-sm text-parchment-dim">
          {count(p.population)} inhabitants · {p.territories.length} territories · seat{" "}
          {world.territories[p.seat]?.settlements[0]?.name ?? world.territories[p.seat]?.name}
        </p>
      </div>
      <ul className="max-h-72 space-y-0.5 overflow-y-auto text-sm">
        {ts.map((t) => (
          <li key={t.id} className="flex justify-between gap-2">
            <Link onClick={() => go({ level: "territory", id: t.id })}>{t.name}</Link>
            <span className="text-xs text-parchment-dim">
              {t.classes.population} · {count(t.population)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function TerritoryPanel({ world, id, go, founding }: { world: CampaignWorld; id: number; go: Nav; founding: FoundingContext }) {
  const t: Territory = world.territories[id]!;
  const k = world.kingdoms[t.kingdom]!;
  const p = world.provinces[t.province]!;
  const sovereign = t.ownership.sovereign >= 0 ? world.kingdoms[t.ownership.sovereign]!.name : "None";
  const controller = t.ownership.controller >= 0 ? world.kingdoms[t.ownership.controller]!.name : t.ownership.state === "rebellious" ? "Rebels" : "Its own people";
  const creatures = ecosystemFor(t.climate).creatures;
  return (
    <div className="space-y-3">
      <div>
        <p className={H}>
          Territory of <Link onClick={() => go({ level: "province", id: p.id })}>{p.name}</Link>,{" "}
          <Link onClick={() => go({ level: "kingdom", id: k.index })}>{k.name}</Link>
        </p>
        <h2 className="title-gilded font-display text-2xl font-bold">{t.name}</h2>
        <p className="text-sm text-parchment-dim">
          {world.continents[t.continent]!.name} · {t.classes.population} · {biomeName(t.biome)}
        </p>
        {founding.empireTerritories && (
          <button
            type="button"
            onClick={() => founding.descend(t.id)}
            className="frame mt-2 w-full px-3 py-2 font-display text-xs tracking-widest text-gold-bright hover:bg-stone-800"
            title="Or zoom in on the planet past its closest view"
          >
            {founding.empireTerritories.includes(t.id) ? "GO DOWN AND RULE IT" : "GO DOWN AND WATCH IT"}
          </button>
        )}
      </div>
      {founding.empireTerritories?.includes(t.id) ? (
        <>
          {founding.empire?.realm?.holdings[t.id] ? (
            <HoldingCard empire={founding.empire} territory={t.id} act={founding.act} />
          ) : (
            <p className="frame bg-stone-950/60 p-2 text-sm text-gold-bright">Part of {founding.empireName}.</p>
          )}
          {founding.empire && <GovernanceCard world={world} empire={founding.empire} territory={t.id} act={founding.act} />}
        </>
      ) : founding.empireTerritories === null ? (
        <FoundingCard world={world} territory={t.id} onFound={() => founding.onFound(t.id)} />
      ) : founding.empire ? (
        <InvasionCard key={t.id} world={world} empire={founding.empire} politics={founding.politics ?? undefined} territory={t.id} act={founding.act} />
      ) : null}
      {founding.politics && !founding.empireTerritories?.includes(t.id) && <TerritoryHolder world={world} politics={founding.politics} territory={t.id} goKingdom={(x) => go({ level: "kingdom", id: x })} />}
      <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-1 text-sm">
        <Row k="Status" v={<span className={t.ownership.state === "integrated" ? "" : "text-gold-bright"}>{STATE_LABEL[t.ownership.state]}</span>} />
        <Row k="Sovereign" v={sovereign} />
        <Row k="Controlled by" v={controller} />
        <Row k="Area" v={`${t.areaKm2.toLocaleString("en-GB")} km²`} />
        <Row k="Population" v={count(t.population)} />
        <Row k="Workforce" v={count(t.workforce)} />
        <Row k="Military reserves" v={count(t.recruits)} />
        <Row k="Garrison" v={count(t.garrison)} />
        <Row k="Fertility" v={`${t.fertility}/100${t.river ? " · river" : ""}${t.coastal ? " · coast" : ""}`} />
        <Row k="Magic" v={`${t.magic}/100`} />
        <Row k="Elevation" v={`${t.elevation}/100`} />
        <Row k="Strategic value" v={`${t.strategicValue}/100`} />
      </dl>
      <div>
        <h3 className={H}>Character</h3>
        <p className="text-sm">
          {[t.classes.natural, t.classes.economic, t.classes.military, t.classes.special].filter(Boolean).join(" · ")}
        </p>
        <p className="text-xs text-parchment-dim">{t.biomes.map((b) => `${biomeName(b.biome)} ${pct(b.share)}`).join(", ")}</p>
      </div>
      <div>
        <h3 className={H}>Settlements</h3>
        {t.settlements.length === 0 ? (
          <p className="text-sm text-parchment-dim">Uninhabited wilderness.</p>
        ) : (
          <ul className="text-sm">
            {t.settlements.map((s) => (
              <li key={s.name} className="flex justify-between gap-2">
                <span>
                  {s.name}
                  {s.seat === "royal" && <span className="ml-1 text-gold-bright">♛ royal capital</span>}
                  {s.seat === "province" && <span className="ml-1 text-parchment-dim">province seat</span>}
                </span>
                <span className="text-xs text-parchment-dim">
                  {tierName(s.tier)} · {count(s.population)}
                  {s.districts > 0 ? ` · ${s.districts} districts` : ""}
                </span>
              </li>
            ))}
            {(t.villages > 0 || t.hamlets > 0) && (
              <li className="text-xs text-parchment-dim">
                and {t.villages.toLocaleString("en-GB")} villages, {t.hamlets.toLocaleString("en-GB")} hamlets
              </li>
            )}
          </ul>
        )}
      </div>
      <PlaceOfPower world={world} territory={t.id} empire={founding.empire} />
      <DistrictsPanel world={world} territory={t.id} empire={founding.empire} />
      <PeoplePanel world={world} territory={t.id} empire={founding.empire} />
      <div>
        <h3 className={H}>Peoples</h3>
        <ul className="text-sm">
          {t.groups.map((g) => (
            <li key={g.kingdom} className="flex justify-between gap-2">
              <span>
                {g.subrace} <span className="text-xs text-parchment-dim">of {world.kingdoms.find((x) => x.slug === g.kingdom)?.name}</span>
              </span>
              <span className="tabular-nums">{pct(g.share)}</span>
            </li>
          ))}
        </ul>
      </div>
      {Object.keys(t.buildings).length > 0 && (
        <div>
          <h3 className={H}>Existing buildings</h3>
          <p className="text-sm">
            {Object.entries(t.buildings)
              .filter(([, n]) => n > 0)
              .map(([b, n]) => `${n.toLocaleString("en-GB")} ${b}`)
              .join(" · ")}
          </p>
        </div>
      )}
      <div>
        <h3 className={H}>Resources</h3>
        <p className="text-sm capitalize">{t.resources.join(", ")}</p>
      </div>
      <div>
        <h3 className={H}>Native creatures</h3>
        <p className="text-sm">{creatures.map((c) => c.name).join(", ")}</p>
      </div>
      {(t.advantages.length > 0 || t.disadvantages.length > 0) && (
        <div className="grid gap-2 sm:grid-cols-2">
          <div>
            <h3 className={H}>Advantages</h3>
            <ul className="text-sm text-[#9fe07a]">
              {t.advantages.map((a) => (
                <li key={a}>+ {a}</li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className={H}>Drawbacks</h3>
            <ul className="text-sm text-ember">
              {t.disadvantages.map((a) => (
                <li key={a}>− {a}</li>
              ))}
            </ul>
          </div>
        </div>
      )}
      <div>
        <h3 className={H}>Neighbours</h3>
        <ul className="text-sm">
          {t.neighbors.slice(0, 12).map((n) => {
            const nt = world.territories[n]!;
            return (
              <li key={n} className="flex justify-between gap-2">
                <Link onClick={() => go({ level: "territory", id: n })}>{nt.name}</Link>
                <span className="text-xs text-parchment-dim">{world.kingdoms[nt.kingdom]!.name}</span>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
