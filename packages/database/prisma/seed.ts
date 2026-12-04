/**
 * Seeds world foundations from validated content in @aetheryon/lore.
 * Idempotent: safe to run repeatedly (upserts by slug / unique keys).
 */
import "dotenv/config";
import { languages, races } from "@aetheryon/lore";
import { aevaryn, divineOrders, vaelUnar } from "@aetheryon/lore/restricted";
import { createPrismaClient, type Visibility } from "../src/index";

const CONTENT_VERSION = "2026.12.0";
const prisma = createPrismaClient();
const vis = (v: string) => v.toUpperCase() as Visibility;

async function main() {
  const planet = await prisma.planet.upsert({
    where: { slug: "aetheryon" },
    update: {},
    create: { slug: "aetheryon", name: "Aetheryon" },
  });

  // Languages (Common Tongue + 12 ancestral)
  const languageIds = new Map<string, string>();
  for (const l of languages) {
    const data = {
      name: l.name,
      script: l.script,
      phonology: l.phonology,
      greeting: l.greeting.native,
      greetingMeaning: l.greeting.meaning,
      visibility: vis(l.visibility),
    };
    const row = await prisma.language.upsert({
      where: { slug: l.slug },
      update: data,
      create: { slug: l.slug, ...data },
    });
    languageIds.set(l.name, row.id);
  }

  for (const r of races) {
    await prisma.$transaction(async (tx) => {
      const continent = await tx.continent.upsert({
        where: { slug: r.continent.slug },
        update: { name: r.continent.name, description: r.continent.description },
        create: {
          slug: r.continent.slug,
          name: r.continent.name,
          description: r.continent.description,
          planetId: planet.id,
        },
      });

      const raceData = {
        name: r.name,
        plural: r.plural,
        culture: r.culture,
        architecture: r.architecture,
        magic: r.magic,
        military: r.military,
        sacredCreature: r.sacredCreature,
        mechanicName: r.racialMechanic.name,
        mechanicText: r.racialMechanic.description,
        visibility: vis(r.visibility),
        continentId: continent.id,
        languageId: languageIds.get(r.language)!,
      };
      const race = await tx.race.upsert({
        where: { slug: r.slug },
        update: raceData,
        create: { slug: r.slug, ...raceData },
      });

      const religionSlug = r.religion.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
      const religion = await tx.religion.upsert({
        where: { slug: religionSlug },
        update: { name: r.religion, raceId: race.id },
        create: { slug: religionSlug, name: r.religion, raceId: race.id },
      });

      for (const k of r.kingdoms) {
        const kingdomData = {
          name: k.name,
          capitalName: k.capital,
          terrain: k.terrain,
          identity: k.identity,
          values: k.values,
          heraldry: k.heraldry,
          culture: k.culture ?? undefined,
          contentVersion: CONTENT_VERSION,
          visibility: vis(k.visibility),
          continentId: continent.id,
        };
        const kingdom = await tx.kingdom.upsert({
          where: { slug: k.slug },
          update: kingdomData,
          create: { slug: k.slug, ...kingdomData },
        });
        await tx.subrace.upsert({
          where: { kingdomId: kingdom.id },
          update: { name: k.subrace, raceId: race.id },
          create: { name: k.subrace, raceId: race.id, kingdomId: kingdom.id },
        });
        await tx.dialect.upsert({
          where: { name: k.dialect },
          update: { languageId: race.languageId, kingdomId: kingdom.id },
          create: { name: k.dialect, languageId: race.languageId, kingdomId: kingdom.id },
        });
        await tx.kingdomReligion.upsert({
          where: { kingdomId_religionId: { kingdomId: kingdom.id, religionId: religion.id } },
          update: {},
          create: { kingdomId: kingdom.id, religionId: religion.id, official: true },
        });
      }
    });
  }

  // ── Restricted divine records (server-only; never in public queries) ──
  await prisma.continent.upsert({
    where: { slug: aevaryn.homeland.slug },
    update: { visibility: "SEALED" },
    create: {
      slug: aevaryn.homeland.slug,
      name: aevaryn.homeland.name,
      description: "Sealed. Revealed only through authorized narrative progression.",
      visibility: "SEALED",
      planetId: planet.id,
    },
  });

  for (const o of divineOrders) {
    const data = { name: o.name, affinity: o.affinity, description: o.description, visibility: vis(o.visibility) };
    await prisma.divineOrder.upsert({ where: { slug: o.slug }, update: data, create: { slug: o.slug, ...data } });
  }

  const beingData = {
    name: vaelUnar.name,
    titles: vaelUnar.titles,
    alignment: vaelUnar.alignment,
    divineOrderId: null,
    canon: {
      domain: vaelUnar.domain,
      age: vaelUnar.age,
      power: vaelUnar.power,
      origin: vaelUnar.origin,
      allegiance: vaelUnar.allegiance,
      residence: vaelUnar.residence,
      disposition: vaelUnar.disposition,
    },
    gameplay: vaelUnar.gameplay,
    isUnique: true,
    visibility: "SEALED" as const,
  };
  await prisma.divineBeing.upsert({
    where: { slug: vaelUnar.slug },
    update: beingData,
    create: { slug: vaelUnar.slug, ...beingData },
  });

  // ── Roles ──
  const roles = [
    { key: "player", name: "Player", permissions: [] as string[] },
    { key: "moderator", name: "Moderator", permissions: ["player:read", "player:mute", "audit:read"] },
    { key: "lore-keeper", name: "Lore Keeper", permissions: ["lore:read:restricted", "lore:write"] },
    {
      key: "admin",
      name: "Administrator",
      permissions: ["*", "lore:read:restricted", "lore:read:sealed", "lore:write", "audit:read"],
    },
  ];
  for (const r of roles) {
    await prisma.role.upsert({ where: { key: r.key }, update: r, create: r });
  }

  const [k, rc] = await Promise.all([prisma.kingdom.count(), prisma.race.count()]);
  console.log(`✔ seeded ${rc} races, ${k} kingdoms, ${languages.length} languages, divine records sealed`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
