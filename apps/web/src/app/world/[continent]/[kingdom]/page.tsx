import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getKingdom, kingdoms, type KingdomCulture } from "@aetheryon/lore";
import { Heraldry } from "@/components/Heraldry";
import { PageTitle, SectionHeading } from "@/components/PageTitle";
import { formatTerrain } from "@/lib/heraldry";

// Unknown continents and kingdoms (including any hidden land) must return a real 404, which needs
// the params check to run before streaming starts; every valid path is prerendered anyway.
export const instant = false;

export function generateStaticParams() {
  return kingdoms.map((k) => ({ continent: k.race.continent.slug, kingdom: k.slug }));
}

async function resolve(params: PageProps<"/world/[continent]/[kingdom]">["params"]) {
  const { continent, kingdom } = await params;
  const k = getKingdom(kingdom);
  return k && k.race.continent.slug === continent ? k : undefined;
}

export async function generateMetadata({
  params,
}: PageProps<"/world/[continent]/[kingdom]">): Promise<Metadata> {
  const k = await resolve(params);
  return { title: k?.name ?? "Unknown realm" };
}

export default async function KingdomPage({ params }: PageProps<"/world/[continent]/[kingdom]">) {
  const k = await resolve(params);
  if (!k) notFound();
  const { race } = k;

  return (
    <>
      <PageTitle
        eyebrow={`${k.subrace} of ${race.continent.name}`}
        title={k.name}
        crumbs={[
          { href: "/world", label: "Atlas" },
          { href: `/world/${race.continent.slug}`, label: race.continent.name },
        ]}
      />

      <div className="grid gap-8 lg:grid-cols-[auto_1fr]">
        <div className="frame flex flex-col items-center gap-3 p-6">
          <Heraldry id={`k-${k.slug}`} heraldry={k.heraldry} size={140} title={k.name} />
          <p className="max-w-[12rem] text-center text-sm text-parchment-dim italic">
            Arms of {k.name}
          </p>
        </div>
        <div className="space-y-6">
          <p className="text-xl">{k.identity}</p>
          <dl className="grid gap-4 sm:grid-cols-2">
            {[
              ["Capital", k.capital],
              ["People", `${k.subrace} (${race.plural})`],
              ["Dialect", `${k.dialect}, of ${race.language}`],
              ["Terrain", formatTerrain(k.terrain)],
              ["Ancestral faith", race.religion],
              ["Held dear", k.values.join(" · ")],
            ].map(([term, value]) => (
              <div key={term} className="frame p-4">
                <dt className="font-display text-xs tracking-widest text-bronze uppercase">{term}</dt>
                <dd className="mt-1">{value}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>

      <div className="mt-14">
        {k.detail === "complete" ? (
          <Chronicle culture={k.culture} />
        ) : (
          <p className="parchment mx-auto max-w-2xl rounded-sm p-6 text-center italic">
            The full chronicle of {k.name} (its dynasty, laws, festivals and legends) has not yet been
            transcribed into the Codex.
          </p>
        )}
      </div>
    </>
  );
}

function Chronicle({ culture: c }: { culture: KingdomCulture }) {
  const facts: [string, string][] = [
    ["Flag", c.flag],
    ["Crest", c.crest],
    ["Clothing", c.clothing],
    ["Cuisine", c.cuisine],
    ["Music", c.music],
    ["Architecture", c.architecture],
    ["Funerals", c.funeralTraditions],
    ["Marriage", c.marriageCustoms],
    ["Military traditions", c.militaryTraditions],
    ["Faith", c.religion],
    ["Currency", `${c.currency.name}: ${c.currency.denominations.join(", ")}`],
  ];
  const lists: [string, string[]][] = [
    ["Laws", c.laws],
    ["Social order", c.socialHierarchy],
    ["Sacred places", c.sacredLocations],
    ["Heroes", c.heroes],
    ["Villains", c.villains],
  ];

  return (
    <div className="space-y-12">
      <section>
        <SectionHeading>Founding</SectionHeading>
        <div className="parchment rounded-sm p-6 text-lg leading-relaxed">
          <p>{c.foundingHistory}</p>
          <p className="mt-4 text-base">
            <strong>Ruling dynasty:</strong> {c.royalDynasty.name}, seated at {c.royalDynasty.seat}{" "}
            since {c.royalDynasty.founded}.
          </p>
        </div>
      </section>

      <section>
        <SectionHeading>Customs</SectionHeading>
        <dl className="grid gap-4 md:grid-cols-2">
          {facts.map(([t, v]) => (
            <div key={t} className="frame p-4">
              <dt className="font-display text-xs tracking-widest text-bronze uppercase">{t}</dt>
              <dd className="mt-1 text-base">{v}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="grid gap-6 md:grid-cols-2">
        <div>
          <SectionHeading>Festivals</SectionHeading>
          <ul className="space-y-3">
            {c.festivals.map((f) => (
              <li key={f.name} className="frame p-4">
                <p className="font-display text-gold-bright">{f.name}</p>
                <p className="text-base text-parchment-dim">{f.description}</p>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <SectionHeading>Legendary artifacts</SectionHeading>
          <ul className="space-y-3">
            {c.legendaryArtifacts.map((a) => (
              <li key={a.name} className="frame p-4">
                <p className="font-display text-gold-bright">{a.name}</p>
                <p className="text-base text-parchment-dim">{a.description}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="grid gap-4 md:grid-cols-3">
        {lists.map(([t, items]) => (
          <div key={t} className="frame p-4">
            <h3 className="font-display text-xs tracking-widest text-bronze uppercase">{t}</h3>
            <ul className="mt-2 list-inside list-disc space-y-1 text-base marker:text-gold">
              {items.map((i) => (
                <li key={i}>{i}</li>
              ))}
            </ul>
          </div>
        ))}
      </section>

      <section>
        <SectionHeading>Relations</SectionHeading>
        <ul className="grid gap-3 md:grid-cols-3">
          {c.relations.map((r) => {
            const other = kingdoms.find((k) => k.slug === r.kingdom)!;
            return (
              <li key={r.kingdom} className="frame p-4">
                <Link
                  href={`/world/${other.race.continent.slug}/${other.slug}`}
                  className="font-display text-gold-bright hover:underline"
                >
                  {other.name}
                </Link>
                <p className="text-xs tracking-widest text-bronze uppercase">{r.stance}</p>
                <p className="mt-1 text-base text-parchment-dim">{r.note}</p>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
