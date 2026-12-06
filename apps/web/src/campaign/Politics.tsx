"use client";

import { controllerOf, generatedController, type World, type WorldState } from "@aetheryon/world-engine";
import { count } from "./format";
import type { CampaignWorld } from "./world.worker";

const H = "font-display text-[11px] tracking-widest text-bronze uppercase";
const asWorld = (w: CampaignWorld) => w as unknown as World;

type GoKingdom = (kingdom: number) => void;
type GoTerritory = (territory: number) => void;

function KingdomLink({ world, k, go }: { world: CampaignWorld; k: number; go: GoKingdom }) {
  return (
    <button type="button" onClick={() => go(k)} className="text-gold-bright underline decoration-bronze/50 underline-offset-2 hover:decoration-gold">
      {world.kingdoms[k]!.name}
    </button>
  );
}

const EVENT_TONE: Record<string, string> = { war: "text-ember", capitulation: "text-ember", revolt: "text-[#f2b38c]", peace: "text-[#9fd49a]" };

/** The planet's affairs this season: wars, trade and the latest news. */
export function WorldAffairs({ world, politics, goKingdom, goTerritory }: { world: CampaignWorld; politics: WorldState; goKingdom: GoKingdom; goTerritory: GoTerritory }) {
  const moved = Object.keys(politics.owners).length;
  const trade = [...politics.trade].sort((a, b) => b.value - a.value);
  const total = trade.reduce((s, r) => s + r.value, 0);
  return (
    <section className="space-y-2" aria-label="World affairs">
      <h3 className={H}>The world · season {politics.season + 1}</h3>
      <p className="text-xs text-parchment-dim">
        The kingdoms live on with your campaign: they trade, raise armies and go to war, and borders move. {moved > 0 ? `${count(moved)} territories have changed hands.` : "No border has moved yet."}
      </p>
      <div>
        <p className="text-[11px] uppercase tracking-widest text-parchment-dim">Wars ({politics.wars.length})</p>
        {politics.wars.length === 0 ? (
          <p className="text-sm">The planet is at peace.</p>
        ) : (
          <ul className="space-y-0.5 text-sm">
            {politics.wars.map((w) => (
              <li key={`${w.attacker}-${w.defender}`}>
                <KingdomLink world={world} k={w.attacker} go={goKingdom} /> <span className="text-ember">⚔</span> <KingdomLink world={world} k={w.defender} go={goKingdom} />{" "}
                <span className="text-xs text-parchment-dim">
                  since season {w.since + 1}
                  {w.taken.length ? ` · ${w.taken.length} taken` : ""}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div>
        <p className="text-[11px] uppercase tracking-widest text-parchment-dim">
          Trade: {trade.length} routes · {count(total)} gold a season
        </p>
        <ul className="text-xs">
          {trade.slice(0, 5).map((r) => (
            <li key={`${r.a}-${r.b}`} className="flex justify-between gap-2">
              <span>
                <KingdomLink world={world} k={r.a} go={goKingdom} /> – <KingdomLink world={world} k={r.b} go={goKingdom} />
              </span>
              <span className="tabular-nums">{count(r.value)}</span>
            </li>
          ))}
        </ul>
      </div>
      {politics.events.length > 0 && (
        <div>
          <p className="text-[11px] uppercase tracking-widest text-parchment-dim">News</p>
          <ul className="max-h-48 space-y-0.5 overflow-y-auto text-xs">
            {politics.events.slice(0, 30).map((e, i) => (
              <li key={`${e.season}-${i}`} className={EVENT_TONE[e.kind] ?? ""}>
                <span className="text-parchment-dim">S{e.season + 1}</span>{" "}
                {e.territory !== undefined ? (
                  <button type="button" className="text-left hover:underline" onClick={() => goTerritory(e.territory!)}>
                    {e.text}
                  </button>
                ) : (
                  e.text
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/** A kingdom as it stands now in the campaign. */
export function KingdomAffairs({ world, politics, kingdom, goKingdom }: { world: CampaignWorld; politics: WorldState; kingdom: number; goKingdom: GoKingdom }) {
  const ks = politics.kingdoms[kingdom]!;
  const k = world.kingdoms[kingdom]!;
  let gained = 0;
  let lost = 0;
  for (const [t, owner] of Object.entries(politics.owners)) {
    const was = generatedController(world.territories[Number(t)]!);
    if (owner === kingdom && was !== kingdom) gained++;
    else if (was === kingdom && owner !== kingdom) lost++;
  }
  const wars = politics.wars.filter((w) => w.attacker === kingdom || w.defender === kingdom);
  const partners = politics.trade.filter((r) => r.a === kingdom || r.b === kingdom).sort((a, b) => b.value - a.value);
  const delta = (now: number, then: number) => (now === then ? "" : ` (${now > then ? "+" : ""}${count(now - then)})`);
  return (
    <section className="frame space-y-1 bg-stone-950/60 p-3 text-sm" aria-label="This kingdom now">
      <h3 className={H}>Now, in season {politics.season + 1}</h3>
      <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-0.5">
        <dt className="text-parchment-dim">Treasury</dt>
        <dd className="tabular-nums">{count(ks.treasury)} gold</dd>
        <dt className="text-parchment-dim">Standing army</dt>
        <dd className="tabular-nums">
          {count(ks.army)}
          <span className="text-xs text-parchment-dim">{delta(ks.army, k.army.standing)}</span>
        </dd>
        <dt className="text-parchment-dim">Stability</dt>
        <dd className="tabular-nums">
          {ks.stability}/100<span className="text-xs text-parchment-dim">{delta(ks.stability, k.stability)}</span>
        </dd>
        <dt className="text-parchment-dim">War weariness</dt>
        <dd className="tabular-nums">{ks.exhaustion}/100</dd>
        <dt className="text-parchment-dim">Borders</dt>
        <dd>{gained || lost ? `${gained} territories gained, ${lost} lost` : "unchanged"}</dd>
      </dl>
      {wars.length > 0 && (
        <p>
          <span className="text-ember">At war with </span>
          {wars.map((w, i) => (
            <span key={i}>
              {i > 0 && ", "}
              <KingdomLink world={world} k={w.attacker === kingdom ? w.defender : w.attacker} go={goKingdom} />
              <span className="text-xs text-parchment-dim">{w.attacker === kingdom ? " (attacking)" : " (defending)"}</span>
            </span>
          ))}
        </p>
      )}
      <p className="text-xs">
        <span className="text-parchment-dim">Trades with </span>
        {partners.length === 0
          ? "no one"
          : partners.map((r, i) => (
              <span key={i}>
                {i > 0 && ", "}
                <KingdomLink world={world} k={r.a === kingdom ? r.b : r.a} go={goKingdom} /> ({count(r.value)})
              </span>
            ))}
      </p>
    </section>
  );
}

/** Who holds a territory now, when the wars have moved it. */
export function TerritoryHolder({ world, politics, territory, goKingdom }: { world: CampaignWorld; politics: WorldState; territory: number; goKingdom: GoKingdom }) {
  if (!(territory in politics.owners)) return null;
  const now = controllerOf(asWorld(world), politics, territory);
  const last = politics.events.find((e) => e.territory === territory);
  return (
    <p className="frame bg-stone-950/60 p-2 text-sm">
      {now >= 0 ? (
        <>
          Now held by <KingdomLink world={world} k={now} go={goKingdom} />.
        </>
      ) : (
        "Its people have thrown off their crown."
      )}{" "}
      {last && <span className="text-xs text-parchment-dim">{last.text}</span>}
    </p>
  );
}
