import type { Metadata } from "next";
import Link from "next/link";
import { races } from "@aetheryon/lore";
import { Heraldry } from "@/components/Heraldry";
import { PageTitle } from "@/components/PageTitle";

export const metadata: Metadata = { title: "Races" };

export default function RacesPage() {
  return (
    <>
      <PageTitle
        eyebrow="Codex"
        title="The Twelve Civilizations"
        crumbs={[{ href: "/codex", label: "Codex" }]}
      >
        No people is born good or evil, and none is above the others. Each has its own philosophy,
        its own gifts and its own price for them.
      </PageTitle>
      <ul className="grid gap-6 lg:grid-cols-2">
        {races.map((r) => (
          <li key={r.slug} id={r.slug} className="frame flex flex-col gap-4 p-6">
            <div className="flex items-start gap-4">
              <Heraldry id={`race-${r.slug}`} heraldry={r.kingdoms[0]!.heraldry} size={48} />
              <div>
                <h2 className="font-display text-2xl text-gold-bright">{r.plural}</h2>
                <p className="text-sm text-parchment-dim">
                  Homeland:{" "}
                  <Link href={`/world/${r.continent.slug}`} className="text-parchment underline decoration-bronze underline-offset-4 hover:text-gold-bright">
                    {r.continent.name}
                  </Link>
                </p>
              </div>
            </div>
            <p>{r.culture}</p>
            <div className="parchment rounded-sm p-4">
              <p className="font-display text-xs tracking-widest uppercase">
                Racial gift — {r.racialMechanic.name}
              </p>
              <p className="mt-1 text-base">{r.racialMechanic.description}</p>
            </div>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-base">
              {[
                ["Language", `${r.language} (${r.writingSystem})`],
                ["Faith", r.religion],
                ["Magic", r.magic.join(", ")],
                ["Sacred creature", r.sacredCreature],
              ].map(([k, v]) => (
                <div key={k}>
                  <dt className="font-display text-xs tracking-widest text-bronze uppercase">{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
    </>
  );
}
