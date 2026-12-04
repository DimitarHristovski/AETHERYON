import type { Metadata } from "next";
import Link from "next/link";
import { kingdoms, languages, races } from "@aetheryon/lore";
import { PageTitle } from "@/components/PageTitle";

export const metadata: Metadata = { title: "Codex" };

const sections = [
  {
    href: "/codex/races",
    title: "Races",
    count: `${races.length} civilizations`,
    text: "The peoples of Aetheryon, their homelands, faiths and the gifts of their blood.",
  },
  {
    href: "/codex/kingdoms",
    title: "Kingdoms",
    count: `${kingdoms.length} realms`,
    text: "Every crown, clan-hold, sultanate and court, with their arms, capitals and dialects.",
  },
  {
    href: "/codex/languages",
    title: "Languages",
    count: `${languages.length} tongues`,
    text: "The Common Tongue of trade and the twelve ancestral languages with their scripts.",
  },
];

export default function CodexPage() {
  return (
    <>
      <PageTitle eyebrow="The Great Codex" title="Codex">
        What scholars across the known continents have agreed to write down. Some chapters remain
        unwritten, and some are kept where no scholar may read them.
      </PageTitle>
      <ul className="grid gap-6 md:grid-cols-3">
        {sections.map((s) => (
          <li key={s.href}>
            <Link href={s.href} className="frame frame-link block h-full p-6">
              <p className="font-display text-xs tracking-widest text-bronze uppercase">{s.count}</p>
              <h2 className="mt-2 font-display text-2xl text-gold-bright">{s.title}</h2>
              <p className="mt-3 text-parchment-dim">{s.text}</p>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
