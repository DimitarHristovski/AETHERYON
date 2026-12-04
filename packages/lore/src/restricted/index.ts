/**
 * RESTRICTED DIVINE LORE — server-side only.
 *
 * Nothing exported here may be bundled into the player-facing web app. `apps/web`
 * bans this import path with an ESLint rule, and `test/visibility.test.ts` asserts
 * that the public export (`@aetheryon/lore`) contains none of it. Reveal happens only
 * through the API, gated by narrative progression and audited.
 */
import { z } from "zod";
import { slug, Visibility } from "../schema";

/** A fact that exists in canon but has not been authored or revealed yet. */
export const Unrevealed = z.object({
  revealed: z.literal(false),
  /** Lore expansion expected to define this, if any. */
  reservedFor: z.string().optional(),
});
export const Revealed = z.object({ revealed: z.literal(true), value: z.string().min(1) });
export const CanonFact = z.discriminatedUnion("revealed", [Unrevealed, Revealed]);
export type CanonFact = z.infer<typeof CanonFact>;

export const DivineOrder = z.object({
  slug,
  name: z.string(),
  affinity: z.string(),
  /** Affinities guide, never limit, a divine being's abilities. */
  description: z.string().min(20),
  visibility: Visibility,
});
export type DivineOrder = z.infer<typeof DivineOrder>;

export const DivineCivilization = z.object({
  race: z.object({ slug, name: z.string(), plural: z.string() }),
  homeland: z.object({ slug, name: z.string(), onPublicMap: z.literal(false) }),
  language: z.object({ name: z.string(), epithet: z.string() }),
  writingSystem: z.string(),
  capital: z.string(),
  government: z.string(),
  magic: z.string(),
  lifespan: z.string(),
  sacredSymbol: z.string(),
  architecture: z.string(),
  religion: z.string(),
  playableAtCreation: z.literal(false),
  visibility: Visibility,
});

export const UniqueDivineBeing = z.object({
  slug,
  name: z.string(),
  titles: z.array(z.string()).min(1),
  race: slug,
  alignment: z.string(),
  /** null = unclassified; never inferred from behaviour. */
  divineOrder: slug.nullable(),
  domain: CanonFact,
  age: CanonFact,
  power: CanonFact,
  origin: CanonFact,
  allegiance: z.literal("none"),
  residence: z.object({ name: z.string(), homeland: slug }),
  disposition: z.array(z.string()).min(1),
  /** Exactly one canonical instance may exist in any world. */
  canonicalInstance: z.literal(true),
  gameplay: z.object({
    summonable: z.literal(false),
    recruitableAsCompanion: z.literal(false),
    showPowerLevel: z.literal(false),
    encyclopediaExposure: z.enum(["none", "rumour"]),
    /** Encounters need every listed world condition; authored per encounter by admins. */
    encounterPolicy: z.object({
      requiresNarrativeTrigger: z.literal(true),
      maxEncountersPerCharacter: z.number().int().min(0).max(3),
    }),
    narrativeRoleLocked: z.literal(false),
  }),
  visibility: z.literal("sealed"),
});
export type UniqueDivineBeing = z.infer<typeof UniqueDivineBeing>;

export const aevaryn = DivineCivilization.parse({
  race: { slug: "aevaryn", name: "Aevaryn", plural: "Aevaryn" },
  homeland: { slug: "aevyra", name: "Aevyra", onPublicMap: false },
  language: { name: "Aevareth", epithet: "the First Tongue" },
  writingSystem: "Primordial Glyphs",
  capital: "Elar'Aevon",
  government: "Council of Eternity",
  magic: "Primordial",
  lifespan: "Naturally eternal",
  sacredSymbol: "Infinite Circle",
  architecture:
    "Eternal sanctuaries, ancient temples, sacred gardens and structures that should not be able to stand.",
  religion: "None collectively imposed",
  playableAtCreation: false,
  visibility: "restricted",
});

const orders: Array<[string, string, string, string]> = [
  ["aevorim", "Aevorim", "Creation", "Aevaryn drawn to beginnings, making and the shaping of new things."],
  ["mortherim", "Mortherim", "Death", "Aevaryn drawn to endings, passage and what lies past the last breath."],
  ["chronarim", "Chronarim", "Time", "Aevaryn drawn to duration, sequence and the weight of what has happened."],
  ["veytharim", "Veytharim", "Space", "Aevaryn drawn to distance, boundaries and the places between places."],
  ["elyarim", "Elyarim", "Life", "Aevaryn drawn to growth, vitality and the persistence of living things."],
  ["khaorim", "Khaorim", "Chaos", "Aevaryn drawn to change, chance and the undoing of fixed patterns."],
  ["ordarim", "Ordarim", "Order", "Aevaryn drawn to law, structure and the patterns that hold things together."],
  ["noctharim", "Noctharim", "Darkness", "Aevaryn drawn to night, concealment and what is not yet seen."],
  ["solvarim", "Solvarim", "Light", "Aevaryn drawn to illumination, revelation and clarity."],
  ["mystrarim", "Mystrarim", "Magic", "Aevaryn drawn to the weave of power that mortals call magic."],
  ["fatarim", "Fatarim", "Fate", "Aevaryn drawn to consequence, destiny and the threads between choices."],
  ["netharim", "Netharim", "Nothingness", "Aevaryn drawn to absence, silence and what existed before anything."],
];

export const divineOrders = z.array(DivineOrder).length(12).parse(
  orders.map(([s, name, affinity, description]) => ({
    slug: s,
    name,
    affinity,
    description,
    visibility: "restricted",
  })),
);

export const vaelUnar = UniqueDivineBeing.parse({
  slug: "vael-unar",
  name: "Vael'Unar",
  titles: ["The Unbound One", "The Anomaly", "The Silent Eternal", "The Nameless Sovereign"],
  race: "aevaryn",
  alignment: "True Neutral",
  divineOrder: null,
  domain: { revealed: false },
  age: { revealed: false },
  power: { revealed: false },
  origin: { revealed: false, reservedFor: "Phase 7 — Divine mysteries" },
  allegiance: "none",
  residence: { name: "The Silent Dominion", homeland: "aevyra" },
  disposition: [
    "Acts on personal curiosity and judgement, not obligation.",
    "Neutrality is not a duty to maintain balance.",
    "Seeks no followers, worship, conquest, recognition or authority.",
    "May interact with any civilization without becoming its ally or enemy.",
    "Rarely leaves the Silent Dominion because few events interest him, not because he cannot.",
  ],
  canonicalInstance: true,
  gameplay: {
    summonable: false,
    recruitableAsCompanion: false,
    showPowerLevel: false,
    encyclopediaExposure: "none",
    encounterPolicy: { requiresNarrativeTrigger: true, maxEncountersPerCharacter: 1 },
    narrativeRoleLocked: false,
  },
  visibility: "sealed",
});

// ───────────── Sealed visual direction (asset pipeline, server-side only) ─────────────

export const DivineVisualDirection = z.object({
  essence: z.string(),
  architecture: z.string(),
  materials: z.array(z.string()).min(2),
  avoid: z.array(z.string()).min(1),
  orders: z.record(slug, z.object({ motif: z.string(), light: z.string() })),
});

export const aevarynVisual = DivineVisualDirection.parse({
  essence:
    "Primordial beings older than the known world; individual sovereigns, not a stronger kind of celestial",
  architecture:
    "Sanctuaries that predate every mortal style: weathered monoliths, gardens grown over unbroken stone, gateways framing nothing, proportions that feel inevitable rather than designed",
  materials: ["stone with no visible tool marks", "living light held in still water", "ancient wood that never decays"],
  avoid: ["feathered angel wings", "golden haloes", "thrones and armies", "celestial white-and-gold palette", "visible power auras"],
  orders: {
    aevorim: { motif: "unfinished spirals and first forms", light: "dawn before colour" },
    mortherim: { motif: "closed doors and still water", light: "the hour after sunset" },
    chronarim: { motif: "worn steps and layered strata", light: "light that falls slightly late" },
    veytharim: { motif: "thresholds and long perspectives", light: "horizon glow" },
    elyarim: { motif: "seeds, roots and breath", light: "green-gold through leaves" },
    khaorim: { motif: "broken symmetry and scattered stones", light: "flickering, changing hue" },
    ordarim: { motif: "precise grids and balanced weights", light: "even, shadowless" },
    noctharim: { motif: "veils and deep wells", light: "starless indigo" },
    solvarim: { motif: "open courts and mirrored pools", light: "clear white noon" },
    mystrarim: { motif: "woven lines and floating script", light: "shifting violet" },
    fatarim: { motif: "threads, knots and crossing paths", light: "candle-amber" },
    netharim: { motif: "empty frames and negative space", light: "almost none" },
  },
});

/**
 * Vael'Unar's appearance must not reveal power, allegiance or order. These rules are sealed
 * and constrain every prompt, reference sheet and review of his collection.
 */
export const vaelUnarVisual = z
  .object({
    mustConvey: z.array(z.string()).min(4),
    never: z.array(z.string()).min(4),
    sanctuary: z.string(),
  })
  .parse({
    mustConvey: [
      "absolute independence",
      "ancient existence",
      "neutrality",
      "quiet intelligence",
      "emotional restraint",
      "indifference toward ordinary conflicts",
      "an unclassifiable nature",
    ],
    never: [
      "generic angel, demon, wizard or celestial monarch tropes",
      "throne, army, worshippers or servants",
      "intense or obvious power effects",
      "any divine order's motif or colour",
      "crowns or regalia of rule",
    ],
    sanctuary:
      "The Silent Dominion: a secluded, unadorned retreat (private library, quiet gardens, personal objects of unclear purpose) that shares no motif with other Aevaryn sanctuaries",
  });
