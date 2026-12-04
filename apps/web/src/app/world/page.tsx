import type { Metadata } from "next";
import Link from "next/link";
import { races } from "@aetheryon/lore";
import { Heraldry } from "@/components/Heraldry";
import { PageTitle } from "@/components/PageTitle";

export const metadata: Metadata = { title: "Atlas" };

export default function WorldPage() {
  return (
    <>
      <PageTitle eyebrow="Atlas of the Known World" title="The Twelve Continents">
        Each continent is the ancestral homeland of one people, but none belongs to them alone.
        Cartographers agree that there are twelve. Sailors are less certain.
      </PageTitle>
      <ul className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
        {races.map((r) => (
          <li key={r.slug}>
            <Link href={`/world/${r.continent.slug}`} className="frame frame-link block h-full p-6">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-2xl text-gold-bright">{r.continent.name}</h2>
                  <p className="text-sm text-bronze">Homeland of the {r.plural}</p>
                </div>
                <div className="flex -space-x-3">
                  {r.kingdoms.slice(0, 3).map((k) => (
                    <Heraldry key={k.slug} id={`w-${k.slug}`} heraldry={k.heraldry} size={28} />
                  ))}
                </div>
              </div>
              <p className="mt-4 text-base text-parchment-dim">{r.continent.description}</p>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
