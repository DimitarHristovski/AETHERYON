"use client";

import Link from "next/link";
import { useDeferredValue, useMemo, useState } from "react";
import type { Heraldry as HeraldryData } from "@aetheryon/lore";
import { Heraldry } from "@/components/Heraldry";
import { formatTerrain } from "@/lib/heraldry";

export type KingdomCard = {
  slug: string;
  name: string;
  subrace: string;
  capital: string;
  terrain: string;
  heraldry: HeraldryData;
  race: string;
  raceSlug: string;
  continentSlug: string;
};

const selectClass =
  "frame rounded-none bg-stone-900 px-3 py-2 text-base text-parchment focus-visible:outline focus-visible:outline-gold";

export function KingdomBrowser({ kingdoms }: { kingdoms: KingdomCard[] }) {
  const [query, setQuery] = useState("");
  const [race, setRace] = useState("");
  const [terrain, setTerrain] = useState("");
  const deferredQuery = useDeferredValue(query);

  const raceOptions = useMemo(
    () => [...new Map(kingdoms.map((k) => [k.raceSlug, k.race])).entries()],
    [kingdoms],
  );
  const terrainOptions = useMemo(
    () => [...new Set(kingdoms.map((k) => k.terrain))].sort(),
    [kingdoms],
  );

  const visible = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    return kingdoms.filter(
      (k) =>
        (!race || k.raceSlug === race) &&
        (!terrain || k.terrain === terrain) &&
        (!q || [k.name, k.subrace, k.capital].some((v) => v.toLowerCase().includes(q))),
    );
  }, [kingdoms, deferredQuery, race, terrain]);

  return (
    <div>
      <div className="mb-6 flex flex-col gap-3 sm:flex-row" role="search">
        <label className="flex-1">
          <span className="sr-only">Search kingdoms</span>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by kingdom, people or capital…"
            className={`${selectClass} w-full placeholder:text-parchment-dim/60`}
          />
        </label>
        <label>
          <span className="sr-only">Filter by civilization</span>
          <select value={race} onChange={(e) => setRace(e.target.value)} className={selectClass}>
            <option value="">All civilizations</option>
            {raceOptions.map(([slug, name]) => (
              <option key={slug} value={slug}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="sr-only">Filter by terrain</span>
          <select value={terrain} onChange={(e) => setTerrain(e.target.value)} className={selectClass}>
            <option value="">All terrain</option>
            {terrainOptions.map((t) => (
              <option key={t} value={t}>
                {formatTerrain(t)}
              </option>
            ))}
          </select>
        </label>
      </div>

      <p className="mb-4 text-sm text-parchment-dim" aria-live="polite">
        {visible.length} of {kingdoms.length} kingdoms
      </p>

      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {visible.map((k) => (
          <li key={k.slug}>
            <Link
              href={`/world/${k.continentSlug}/${k.slug}`}
              className="frame frame-link flex h-full items-center gap-4 p-4"
            >
              <Heraldry id={`kb-${k.slug}`} heraldry={k.heraldry} size={44} />
              <div className="min-w-0">
                <h3 className="truncate font-display text-lg text-gold-bright">{k.name}</h3>
                <p className="text-sm">{k.subrace}</p>
                <p className="text-sm text-parchment-dim">
                  {k.capital} · {formatTerrain(k.terrain)}
                </p>
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
