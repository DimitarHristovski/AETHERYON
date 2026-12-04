import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getRaceByContinent, races } from "@aetheryon/lore";
import { Heraldry } from "@/components/Heraldry";
import { PageTitle, SectionHeading } from "@/components/PageTitle";
import { formatTerrain } from "@/lib/heraldry";

// Only the twelve public continents exist as routes; anything else is a 404.
// Unknown continents and kingdoms (including any hidden land) must return a real 404, which needs
// the params check to run before streaming starts; every valid path is prerendered anyway.
export const instant = false;

export function generateStaticParams() {
  return races.map((r) => ({ continent: r.continent.slug }));
}

export async function generateMetadata({ params }: PageProps<"/world/[continent]">): Promise<Metadata> {
  const race = getRaceByContinent((await params).continent);
  return { title: race?.continent.name ?? "Unknown lands" };
}

export default async function ContinentPage({ params }: PageProps<"/world/[continent]">) {
  const race = getRaceByContinent((await params).continent);
  if (!race) notFound();

  return (
    <>
      <PageTitle
        eyebrow={`Homeland of the ${race.plural}`}
        title={race.continent.name}
        crumbs={[{ href: "/world", label: "Atlas" }]}
      >
        {race.continent.description}
      </PageTitle>

      <section className="mb-12 grid gap-4 md:grid-cols-3">
        {[
          ["Architecture", race.architecture],
          ["Arms", race.military.join(", ")],
          ["Faith & magic", `${race.religion}. ${race.magic.join(", ")} magic.`],
        ].map(([title, text]) => (
          <div key={title} className="frame p-5">
            <h2 className="font-display text-xs tracking-widest text-bronze uppercase">{title}</h2>
            <p className="mt-2 text-base">{text}</p>
          </div>
        ))}
      </section>

      <SectionHeading>The twelve kingdoms</SectionHeading>
      <ul className="grid gap-4 sm:grid-cols-2">
        {race.kingdoms.map((k) => (
          <li key={k.slug}>
            <Link
              href={`/world/${race.continent.slug}/${k.slug}`}
              className="frame frame-link flex h-full gap-4 p-5"
            >
              <Heraldry id={`c-${k.slug}`} heraldry={k.heraldry} size={56} />
              <div>
                <h3 className="font-display text-xl text-gold-bright">{k.name}</h3>
                <p className="text-sm text-bronze">
                  {k.subrace} · {formatTerrain(k.terrain)}
                </p>
                <p className="mt-2 text-base text-parchment-dim">{k.identity}</p>
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
