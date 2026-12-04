import type { Metadata } from "next";
import { kingdoms } from "@aetheryon/lore";
import { KingdomBrowser, type KingdomCard } from "@/components/KingdomBrowser";
import { PageTitle } from "@/components/PageTitle";

export const metadata: Metadata = { title: "Kingdoms" };

export default function KingdomsPage() {
  const cards: KingdomCard[] = kingdoms.map((k) => ({
    slug: k.slug,
    name: k.name,
    subrace: k.subrace,
    capital: k.capital,
    terrain: k.terrain,
    heraldry: k.heraldry,
    race: k.race.plural,
    raceSlug: k.race.slug,
    continentSlug: k.race.continent.slug,
  }));

  return (
    <>
      <PageTitle
        eyebrow="Codex"
        title="The Hundred and Forty-Four"
        crumbs={[{ href: "/codex", label: "Codex" }]}
      >
        Each people has twelve kingdoms, and kinship does not mean alliance. Kingdoms of the same
        blood have fought each other more often than they have fought strangers.
      </PageTitle>
      <KingdomBrowser kingdoms={cards} />
    </>
  );
}
