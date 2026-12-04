import type { Metadata } from "next";
import { languages, races } from "@aetheryon/lore";
import { PageTitle } from "@/components/PageTitle";

export const metadata: Metadata = { title: "Languages" };

export default function LanguagesPage() {
  return (
    <>
      <PageTitle eyebrow="Codex" title="Tongues of Aetheryon" crumbs={[{ href: "/codex", label: "Codex" }]}>
        Every civilization speaks its own ancestral language, and every kingdom its own dialect.
        Travellers who cannot speak the local tongue will hear words they do not understand.
      </PageTitle>
      <ul className="grid gap-4 md:grid-cols-2">
        {languages.map((l) => {
          const race = races.find((r) => r.slug === l.race);
          return (
            <li key={l.slug} className="frame p-5">
              <div className="flex items-baseline justify-between gap-4">
                <h2 className="font-display text-xl text-gold-bright">{l.name}</h2>
                <span className="text-sm text-parchment-dim">{race ? race.plural : "All peoples"}</span>
              </div>
              <p className="text-sm text-bronze">Script: {l.script}</p>
              <p className="mt-3 text-base">{l.phonology}</p>
              <blockquote className="mt-4 border-l-2 border-gold pl-3">
                <p className="italic text-parchment">“{l.greeting.native}”</p>
                <p className="text-sm text-parchment-dim">{l.greeting.meaning}</p>
              </blockquote>
            </li>
          );
        })}
      </ul>
    </>
  );
}
