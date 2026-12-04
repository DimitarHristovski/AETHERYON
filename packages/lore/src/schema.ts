import { z } from "zod";

/**
 * World-content schemas. Content in `packages/lore/content` must satisfy these.
 * The same schemas will back the admin editors and the API DTOs.
 */

export const slug = z
  .string()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "slug must be kebab-case ascii");

export const Visibility = z.enum(["public", "discoverable", "restricted", "sealed"]);
export type Visibility = z.infer<typeof Visibility>;

export const Terrain = z.enum([
  "plains",
  "highlands",
  "mountains",
  "forest",
  "jungle",
  "desert",
  "tundra",
  "coast",
  "islands",
  "swamp",
  "volcanic",
  "underground",
  "steppe",
  "skyreach",
  "riftland",
]);
export type Terrain = z.infer<typeof Terrain>;

export const Tincture = z.enum([
  "or",
  "argent",
  "gules",
  "azure",
  "vert",
  "sable",
  "purpure",
  "tenne",
  "sanguine",
  "celeste",
]);
export type Tincture = z.infer<typeof Tincture>;

export const Division = z.enum(["plain", "per-pale", "per-fess", "per-bend", "quarterly", "chevron"]);
export type Division = z.infer<typeof Division>;

export const Charge = z.enum([
  "crown",
  "tower",
  "sword",
  "star",
  "moon",
  "sun",
  "tree",
  "mountain",
  "wave",
  "flame",
  "skull",
  "eye",
  "hammer",
  "axe",
  "key",
  "leaf",
  "gem",
  "fang",
  "rune",
]);
export type Charge = z.infer<typeof Charge>;

export const Heraldry = z
  .object({
    division: Division,
    field: z.tuple([Tincture, Tincture]).or(z.tuple([Tincture])),
    charge: Charge,
    chargeTincture: Tincture,
  })
  .refine((h) => (h.division === "plain") === (h.field.length === 1), {
    message: "a plain field has one tincture; a divided field has two",
  })
  .refine((h) => !h.field.includes(h.chargeTincture), {
    message: "the charge must not share a tincture with the field",
  });
export type Heraldry = z.infer<typeof Heraldry>;

/** Deep cultural profile. Required in full once a kingdom is marked `complete`. */
export const KingdomCulture = z.object({
  flag: z.string().min(10),
  crest: z.string().min(10),
  foundingHistory: z.string().min(40),
  royalDynasty: z.object({ name: z.string(), seat: z.string(), founded: z.string() }),
  culturalValues: z.array(z.string()).min(2),
  clothing: z.string().min(10),
  religion: z.string().min(10),
  cuisine: z.string().min(10),
  music: z.string().min(10),
  festivals: z.array(z.object({ name: z.string(), description: z.string() })).min(1),
  funeralTraditions: z.string().min(10),
  marriageCustoms: z.string().min(10),
  laws: z.array(z.string()).min(2),
  socialHierarchy: z.array(z.string()).min(3),
  currency: z.object({ name: z.string(), denominations: z.array(z.string()).min(1) }),
  architecture: z.string().min(10),
  militaryTraditions: z.string().min(10),
  sacredLocations: z.array(z.string()).min(1),
  legendaryArtifacts: z.array(z.object({ name: z.string(), description: z.string() })).min(1),
  heroes: z.array(z.string()).min(1),
  villains: z.array(z.string()).min(1),
  relations: z
    .array(
      z.object({
        kingdom: slug,
        stance: z.enum(["allied", "friendly", "neutral", "wary", "hostile", "at-war"]),
        note: z.string(),
      }),
    )
    .min(1),
});
export type KingdomCulture = z.infer<typeof KingdomCulture>;

const KingdomBase = z.object({
  slug,
  name: z.string().min(2),
  subrace: z.string().min(2),
  capital: z.string().min(2),
  dialect: z.string().min(2),
  terrain: Terrain,
  heraldry: Heraldry,
  values: z.array(z.string()).min(2).max(3),
  identity: z.string().min(40).max(400),
  visibility: Visibility.default("public"),
});

export const Kingdom = z.discriminatedUnion("detail", [
  KingdomBase.extend({ detail: z.literal("outline"), culture: z.undefined().optional() }),
  KingdomBase.extend({ detail: z.literal("complete"), culture: KingdomCulture }),
]);
export type Kingdom = z.infer<typeof Kingdom>;

export const RacialMechanic = z.object({
  name: z.string(),
  description: z.string().min(20),
});

export const Race = z.object({
  slug,
  name: z.string(),
  plural: z.string(),
  continent: z.object({
    slug,
    name: z.string(),
    description: z.string().min(40),
  }),
  language: z.string(),
  writingSystem: z.string(),
  culture: z.string().min(20),
  architecture: z.string().min(20),
  religion: z.string(),
  magic: z.array(z.string()).min(1),
  military: z.array(z.string()).min(1),
  sacredCreature: z.string(),
  racialMechanic: RacialMechanic,
  kingdoms: z.array(Kingdom).length(12),
  visibility: Visibility.default("public"),
});
export type Race = z.infer<typeof Race>;

export const Language = z.object({
  slug,
  name: z.string(),
  script: z.string(),
  /** Race slug of the ancestral speakers, or null for the Common Tongue. */
  race: slug.nullable(),
  phonology: z.string().min(20),
  greeting: z.object({ native: z.string(), meaning: z.string() }),
  visibility: Visibility.default("public"),
});
export type Language = z.infer<typeof Language>;
