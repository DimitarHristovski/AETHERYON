"use client";

import { useState } from "react";
import { boonName, CAMPAIGN_BOONS, type EmpireState } from "@aetheryon/world-engine";
import type { CampaignWorld } from "./world.worker";

/** What the game server has revealed to this campaign. Its words arrive only from the server. */
export type Revelation = { season: number; kind: "sanctuary" | "reaction"; territory?: number; title: string; paragraphs: string[] };

const H = "font-display text-[11px] tracking-widest text-bronze uppercase";

/** New revelations, shown as they arrive. */
export function RevelationDialog({ revelations, onClose }: { revelations: Revelation[]; onClose: () => void }) {
  const [i, setI] = useState(0);
  const r = revelations[i];
  if (!r) return null;
  return (
    <div role="dialog" aria-label="A revelation" className="fixed inset-0 z-[70] flex items-center justify-center bg-stone-950/85 p-4">
      <div className="frame max-w-lg space-y-3 bg-stone-900 p-6">
        <p className={H}>{r.kind === "sanctuary" ? "The chroniclers write" : "A sign"} · season {r.season + 1}</p>
        <h2 className="title-gilded font-display text-2xl font-bold">{r.title}</h2>
        {r.paragraphs.map((p, k) => (
          <p key={k} className="text-sm leading-relaxed">
            {p}
          </p>
        ))}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            className="frame px-4 py-2 font-display text-xs tracking-widest text-gold-bright hover:bg-stone-800"
            onClick={() => (i + 1 < revelations.length ? setI(i + 1) : onClose())}
          >
            {i + 1 < revelations.length ? `NEXT (${i + 2} OF ${revelations.length})` : "CLOSE"}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Boons, encounters and the revelations kept by the campaign. */
export function MysteriesPanel({ world, empire, revelations, onRead, go }: { world: CampaignWorld; empire: EmpireState; revelations: Revelation[]; onRead: (r: Revelation) => void; go: (territory: number) => void }) {
  const realm = empire.realm;
  if (!realm) return null;
  const encounters = Object.entries(realm.encounters ?? {});
  const boons = realm.boons ?? [];
  if (encounters.length === 0 && revelations.length === 0) return null;
  return (
    <section className="frame space-y-2 bg-stone-950/60 p-3" aria-label="Mysteries">
      <h3 className={H}>Old things and strange</h3>
      {boons.length > 0 && (
        <ul className="space-y-0.5 text-xs">
          {boons.map((b) => (
            <li key={b}>
              <span className="text-gold-bright">{boonName(b)}</span>: {CAMPAIGN_BOONS[b]}
            </li>
          ))}
        </ul>
      )}
      {encounters.length > 0 && (
        <p className="text-xs text-parchment-dim">
          Met in the empire&apos;s lands:{" "}
          {encounters.map(([id, e], k) => (
            <span key={id}>
              {k > 0 && ", "}
              <button type="button" className="underline decoration-bronze/50 underline-offset-2 hover:text-gold-bright" onClick={() => go(Number(id))}>
                {world.territories[Number(id)]!.name}
              </button>{" "}
              ({e.kind})
            </span>
          ))}
        </p>
      )}
      {revelations.length > 0 && (
        <div>
          <p className="text-[11px] uppercase tracking-widest text-parchment-dim">Revelations</p>
          <ul className="text-sm">
            {revelations.map((r, k) => (
              <li key={k}>
                <button type="button" className="text-left text-gold-bright underline decoration-bronze/50 underline-offset-2" onClick={() => onRead(r)}>
                  {r.title}
                </button>{" "}
                <span className="text-xs text-parchment-dim">season {r.season + 1}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/** A hint on a territory with something old or strange in it. */
export function PlaceOfPower({ world, territory, empire }: { world: CampaignWorld; territory: number; empire: EmpireState | null }) {
  const t = world.territories[territory]!;
  const special = t.classes.special;
  const kinds = ["Ancient sanctuary", "Ancient ruins", "Abandoned civilization", "Sacred lands", "Religious center", "Ancient battlefield", "Legendary creature habitat", "Magical anomaly", "Forbidden region"];
  if (!special || !kinds.includes(special)) return null;
  const met = empire?.realm?.encounters?.[territory];
  return (
    <p className="frame bg-stone-950/60 p-2 text-xs">
      <span className="text-gold-bright">{special}.</span>{" "}
      {met ? `The empire met what lies here in season ${met.season + 1}.` : empire ? "What lies here will show itself when the empire holds this land." : "Old things and strange lie here."}
    </p>
  );
}
