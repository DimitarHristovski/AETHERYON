import Link from "next/link";
import { continents, kingdoms, languages, races } from "@aetheryon/lore";
import { Heraldry } from "@/components/Heraldry";

export default function Home() {
  const stats = [
    { value: continents.length, label: "Known continents" },
    { value: races.length, label: "Civilizations" },
    { value: kingdoms.length, label: "Kingdoms" },
    { value: languages.length, label: "Tongues" },
  ];
  // One banner from each civilization: its first kingdom.
  const banners = races.map((r) => r.kingdoms[0]!);

  return (
    <div className="space-y-16">
      <section className="pt-6 text-center">
        <p className="font-display text-xs tracking-[0.4em] text-bronze">AN ANCIENT WORLD AWAITS</p>
        <h1 className="title-gilded mt-3 text-5xl font-bold sm:text-7xl">AETHERYON</h1>
        <p className="mx-auto mt-6 max-w-2xl text-xl text-parchment-dim">
          Twelve civilizations. One hundred and forty-four kingdoms. Crowns that rise and fall
          whether or not you are watching, and old powers that are rarely seen at all.
        </p>
        <div className="mt-10 flex flex-wrap justify-center gap-4 font-display text-sm tracking-widest">
          <Link href="/campaign" className="frame frame-link px-8 py-3 text-gold-bright">
            BEGIN THE CAMPAIGN
          </Link>
          <Link href="/world" className="frame frame-link px-6 py-3 text-parchment">
            OPEN THE ATLAS
          </Link>
          <Link href="/codex" className="frame frame-link px-6 py-3 text-parchment">
            READ THE CODEX
          </Link>
        </div>
        <p className="mt-4 text-sm text-parchment-dim">
          One living planet: zoom from orbit down to any land to rule it or watch it.{" "}
          <Link href="/play" className="underline decoration-bronze/50 underline-offset-2 hover:text-gold-bright">
            Or fight a quick skirmish.
          </Link>
        </p>
      </section>

      <section aria-label="The world in numbers" className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        {stats.map((s) => (
          <div key={s.label} className="frame px-4 py-6 text-center">
            <p className="title-gilded text-4xl font-bold">{s.value}</p>
            <p className="mt-1 font-display text-xs tracking-widest text-parchment-dim uppercase">
              {s.label}
            </p>
          </div>
        ))}
      </section>

      <section aria-label="Banners of the twelve civilizations">
        <ul className="flex flex-wrap justify-center gap-5">
          {banners.map((k) => (
            <li key={k.slug}>
              <Link
                href={`/world/${races.find((r) => r.kingdoms.includes(k))!.continent.slug}/${k.slug}`}
                className="block transition-transform hover:-translate-y-1"
              >
                <Heraldry id={`home-${k.slug}`} heraldry={k.heraldry} size={54} title={k.name} />
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
