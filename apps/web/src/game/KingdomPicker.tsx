"use client";

import { getCivilization, playableKingdoms, playableRaces } from "@aetheryon/game-config";

export const kingdomLabel = (slug: string) => {
  const k = playableKingdoms.find((x) => x.slug === slug);
  return k ? `${k.subrace} of ${k.name}` : slug;
};

/** All 144 kingdoms, grouped by race. */
export function KingdomSelect({ value, onChange, className, disabled }: { value: string; onChange: (slug: string) => void; className: string; disabled?: boolean }) {
  return (
    <select className={className} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
      {playableRaces.map((race) => (
        <optgroup key={race.slug} label={race.name}>
          {race.kingdoms.map((k) => (
            <option key={k.slug} value={k.slug}>
              {k.subrace} of {k.name}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}

/** The kingdom's racial and homeland traits, its racial resource and sacred creature. */
export function KingdomTraits({ slug }: { slug: string }) {
  const civ = getCivilization(slug);
  const k = playableKingdoms.find((x) => x.slug === slug);
  if (!civ || !k) return null;
  return (
    <div className="mt-2 space-y-1 text-sm">
      {civ.traits.map((t) => (
        <p key={t.name}>
          <span className="font-display text-[11px] tracking-widest text-gold uppercase">{t.source === "race" ? "Racial" : "Homeland"} · {t.name}</span>{" "}
          <span className="text-parchment-dim">{t.description}</span>
        </p>
      ))}
      <p className="text-xs text-parchment-dim">
        Seat: {civ.buildings.find((b) => b.id === civ.start.building)?.name} · homeland {k.terrain} (suggested climate: {k.climate})
        {civ.sacredCreature ? ` · sacred creature: ${civ.sacredCreature.name}` : ""}
      </p>
    </div>
  );
}
