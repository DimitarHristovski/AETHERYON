"use client";

import { useState } from "react";
import { sovereign } from "@aetheryon/lore";
import { dominionOf, TITLES, VICTORY_TITLE, type EmpireState, type World } from "@aetheryon/world-engine";
import { pct } from "./format";
import type { CampaignWorld } from "./world.worker";

const H = "font-display text-[11px] tracking-widest text-bronze uppercase";
const asWorld = (w: CampaignWorld) => w as unknown as World;

function Meter({ label, value, goal, right }: { label: string; value: number; goal: number; right: string }) {
  return (
    <div className="text-xs">
      <div className="flex justify-between gap-2">
        <span className="text-parchment-dim">{label}</span>
        <span className="tabular-nums">{right}</span>
      </div>
      <div className="h-1.5 bg-stone-800">
        <div className="h-1.5 bg-gold" style={{ width: `${Math.min(100, Math.round((value / goal) * 100))}%` }} />
      </div>
    </div>
  );
}

/** The road to dominion: titles earned, the share of the planet ruled, and the coalition against the empire. */
export function DominionPanel({ world, empire }: { world: CampaignWorld; empire: EmpireState }) {
  const realm = empire.realm;
  if (!realm) return null;
  const d = dominionOf(asWorld(world), empire);
  const earned = Math.max(realm.title ?? 0, d.title);
  const continents = [...d.continents].filter((c) => c.share > 0).sort((a, b) => b.share - a.share);
  return (
    <section className="frame space-y-2 bg-stone-950/60 p-3" aria-label="Dominion">
      <h3 className={H}>The road to dominion</h3>
      <p className="text-sm">
        {sovereign.name}, <span className="text-gold-bright">{TITLES[earned]!.name}</span>
        {realm.victory && <span className="text-gold-bright"> · victorious in season {realm.victory.season + 1}</span>}
      </p>
      <Meter label="The planet's people ruled" value={d.planet} goal={0.5} right={`${pct(d.planet)} of 50%`} />
      <Meter label="Continents with the empire's land" value={d.footholds} goal={12} right={`${d.footholds} of 12`} />
      {continents.length > 0 && (
        <p className="text-xs text-parchment-dim">
          {continents.map((c) => `${c.name} ${c.share < 0.001 ? "<0.1%" : pct(c.share)}`).join(" · ")}
        </p>
      )}
      <ol className="space-y-0.5 text-xs">
        {TITLES.map((t, i) => (
          <li key={t.name} className={i <= earned ? "text-gold-bright" : "text-parchment-dim"}>
            {i <= earned ? "✓" : "○"} <span className="font-display tracking-wide">{t.name}</span> — {t.requirement}
          </li>
        ))}
      </ol>
      {d.humbled > 0 && <p className="text-xs">{d.humbled} royal capitals taken.</p>}
      {realm.coalition && realm.coalition.length > 0 && (
        <p className="text-xs text-ember">
          The great coalition against the empire: {realm.coalition.map((s) => world.kingdoms.find((k) => k.slug === s)?.name ?? s).join(", ")}. Its armies strike at occupied land on their borders.
        </p>
      )}
      <p className="text-xs text-parchment-dim">Oceans part the continents: build a harbour on a coast to ship the army across.</p>
    </section>
  );
}

/** Shown once, when the empire wins the planet. */
export function VictoryBanner({ campaignId, empire }: { campaignId: string; empire: EmpireState }) {
  const key = `aetheryon.victory-seen.${campaignId}`;
  const [seen, setSeen] = useState(() => typeof window !== "undefined" && !!localStorage.getItem(key));
  const won = !!empire.realm?.victory && (empire.realm.title ?? 0) >= VICTORY_TITLE;
  if (!won || seen) return null;
  return (
    <div role="dialog" aria-label="Victory" className="fixed inset-0 z-[70] flex items-center justify-center bg-stone-950/85">
      <div className="frame max-w-md space-y-3 bg-stone-900 p-6 text-center">
        <p className={H}>Season {empire.realm!.victory!.season + 1}</p>
        <h2 className="title-gilded font-display text-3xl font-bold">Sovereign of Aetheryon</h2>
        <p className="text-sm">
          {sovereign.name} rules half the planet&apos;s people, with land on every one of its twelve continents. {empire.identity.name} stands above every crown of Aetheryon.
        </p>
        <p className="text-xs text-parchment-dim">The world lives on: the campaign continues for as long as you wish to rule.</p>
        <button
          type="button"
          className="frame px-4 py-2 font-display text-xs tracking-widest text-gold-bright hover:bg-stone-800"
          onClick={() => {
            localStorage.setItem(key, "1");
            setSeen(true);
          }}
        >
          CONTINUE TO RULE
        </button>
      </div>
    </div>
  );
}
