import { getKingdom, type KingdomWithRace } from "@aetheryon/lore";
import { getVisualProfile, raceFoundations, type VisualProfile } from "@aetheryon/lore/visual";
import { adapt } from "./adaptations";
import { getSlot, RARITIES, TIERS, type Rarity, type Slot } from "./catalog";
import { findBannedTerms } from "./guard";
import { hash53 } from "./hash";
import { ART_DIRECTION, DIRECTIONS, GLOBAL_NEGATIVE, gameplayPresets, presets, TOP_DOWN_NEGATIVE, type Direction } from "./presets";

export const PROMPT_ENGINE_VERSION = "1.1.0";

export type PromptRequest = {
  kingdom: string;
  group: string;
  slot: string;
  /** 1–5, buildings only. */
  tier?: number;
  /** Weapons and armour only. */
  rarity?: Rarity;
  /** Name of the concrete entity, e.g. a designed creature species. */
  entityName?: string;
  /** Authored description of the concrete entity. Checked by the guard. */
  entityDescription?: string;
  /** "gameplay" (default) = strict top-down sprite; "concept" = angled reference art. */
  purpose?: "gameplay" | "concept";
  /** Facing for top-down unit and creature sprites (gameplay only). */
  direction?: Direction;
};

export type PromptResult = {
  label: string;
  prompt: string;
  negativePrompt: string;
  width: number;
  height: number;
  background: "transparent" | "opaque";
  camera: string;
  /** Detail level of the identity profile used; outline profiles produce less specific prompts. */
  profileDetail: VisualProfile["detail"];
  purpose: "gameplay" | "concept";
  /** Deterministic hash of every input, for reproducibility and cache keys. */
  inputHash: string;
  engineVersion: string;
};

export class PromptError extends Error {
  override name = "PromptError";
}

const TIER_TEXT: Record<number, string> = {
  1: "Tier I (Basic): humble first construction with simple local materials and minimal ornament",
  2: "Tier II (Established): expanded footprint, refined construction and the first cultural ornaments",
  3: "Tier III (Advanced): additional wings or levels, specialised annexes and visible magical elements woven into the structure",
  4: "Tier IV (Royal): noble materials, prominent heraldry, grand ornament and strong magical integration",
  5: "Tier V (Legendary): the civilization's masterwork with a unique architectural feature found nowhere else and subtle legendary enchantments; greater complexity, not just greater size or glow",
};

const RARITY_TEXT: Record<Rarity, string> = {
  common: "Common quality: practical, sturdy, plainly made",
  rare: "Rare quality: skilled craftsmanship with modest cultural ornament",
  epic: "Epic quality: master craftsmanship, rich materials, meaningful symbolic decoration",
  legendary: "Legendary quality: a storied heirloom with unique design and inscribed history",
  mythic: "Mythic quality: an artifact of myth whose form embodies the culture's deepest beliefs; significance shown through craft, not excessive glow",
};

const article = (word: string) => (/^[aeiou]/i.test(word) ? "an" : "a");
const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function identityLines(slot: Slot, k: KingdomWithRace, p: VisualProfile, named: boolean): string[] {
  const pal = `palette primary ${p.palette.primary}, secondary ${p.palette.secondary}, accent ${p.palette.accent}`;
  const mats = `materials: ${p.materials.join(", ")}`;
  const more = p.detail === "complete" ? p.more : undefined;
  switch (slot.preset) {
    case "building":
      return [
        `Architecture: ${p.architecture}`,
        mats,
        more && `Roofs: ${more.roofs}. Doors and windows: ${more.doorsAndWindows}. Ornaments: ${more.ornaments}`,
        `Magic: ${p.magic}`,
        pal,
      ].filter(Boolean) as string[];
    case "character":
      return [
        `Anatomy: ${p.anatomy}`,
        more && `Face: ${more.face}. Skin: ${more.skin}. Hair: ${more.hair}`,
        `Attire: ${p.attire}`,
        more && (slot.group === "military" || slot.group === "armor") && `Armour: ${more.armor}. Weapons: ${more.weapons}`,
        `Magic: ${p.magic}`,
        pal,
      ].filter(Boolean) as string[];
    case "creature":
      return [
        `Native to: ${p.atmosphere}; flora ${p.flora}`,
        named
          ? `Other species of this ecosystem: ${p.fauna}`
          : `Shares an ecosystem with: ${p.fauna} (must be a different species from these)`,
        `Magical affinity: ${p.magic}`,
        "Original anatomy adapted to this habitat; not a recoloured existing animal",
        pal,
      ];
    case "item":
      return [
        mats,
        more && `Patterns: ${more.patterns}. Weapon craft: ${more.weapons}`,
        `Magic: ${p.magic}`,
        pal,
      ].filter(Boolean) as string[];
    case "heraldry": {
      const h = k.heraldry;
      return [
        `Base arms: ${h.division} field of ${h.field.join(" and ")}, charge ${h.charge} in ${h.chargeTincture}`,
        more && `Symbols: ${more.religiousSymbols}; patterns: ${more.patterns}`,
        `Sacred creature of the race: ${k.race.sacredCreature}`,
        pal,
      ].filter(Boolean) as string[];
    }
  }
}

export function buildPrompt(req: PromptRequest): PromptResult {
  const kingdom = getKingdom(req.kingdom);
  if (!kingdom) throw new PromptError(`unknown kingdom ${req.kingdom}`);
  const slot = getSlot(req.group, req.slot);
  if (!slot) throw new PromptError(`unknown slot ${req.group}/${req.slot}`);
  const profile = getVisualProfile(kingdom.slug);
  if (!profile) throw new PromptError(`no visual profile for ${kingdom.slug}`);
  const foundation = raceFoundations[kingdom.race.slug];
  if (!foundation) throw new PromptError(`no visual foundation for ${kingdom.race.slug}`);

  if (req.tier !== undefined && (!slot.tiered || !TIERS[req.tier - 1])) {
    throw new PromptError(`slot ${slot.group}/${slot.key} does not support tier ${req.tier}`);
  }
  if (req.rarity !== undefined && (!slot.rarities || !RARITIES.includes(req.rarity))) {
    throw new PromptError(`slot ${slot.group}/${slot.key} does not support rarity ${req.rarity}`);
  }
  if (req.entityDescription) {
    const banned = findBannedTerms(req.entityDescription);
    if (banned.length) throw new PromptError(`description contains forbidden technology: ${banned.join(", ")}`);
  }

  const adaptation = adapt(kingdom.race.slug, kingdom.slug, slot.group, slot.key);
  const brief = adaptation?.brief ?? slot.brief;
  const label = req.entityName ?? adaptation?.label ?? slot.label;
  const purpose = req.purpose ?? "gameplay";
  if (req.direction !== undefined) {
    if (purpose !== "gameplay" || (slot.preset !== "character" && slot.preset !== "creature") || !DIRECTIONS.includes(req.direction)) {
      throw new PromptError("direction applies only to top-down unit and creature sprites");
    }
  }
  const preset = purpose === "gameplay" ? gameplayPresets[slot.preset] : presets[slot.preset];
  const raceWord = kingdom.race.name.toLowerCase();
  const people = `${kingdom.subrace} of ${kingdom.name}, ${article(raceWord)} ${raceWord} kingdom of ${kingdom.race.continent.name}`;

  const lines = [
    `${ART_DIRECTION}.`,
    `${preset.intro}: ${req.entityName ? `${req.entityName}, ` : ""}${brief}, belonging to the ${people}.`,
    req.entityDescription && `${req.entityDescription}.`,
    `Culture: ${kingdom.identity} Values: ${kingdom.values.join(", ")}.`,
    `Racial foundation: ${foundation.essence}.`,
    ...identityLines(slot, kingdom, profile, Boolean(req.entityName)).map((l) => `${sentence(l)}.`),
    req.tier && `${TIER_TEXT[req.tier]}.`,
    req.rarity && `${RARITY_TEXT[req.rarity]}.`,
    `Camera: ${preset.camera}. ${sentence(preset.framing)}.`,
    req.direction && `Facing ${req.direction} on the map (map north is the top of the image).`,
    purpose === "concept" && "Concept reference art only, not an in-game sprite.",
    `Output: isolated game asset, ${preset.background} background, no text, medieval high fantasy only.`,
  ].filter(Boolean) as string[];

  const prompt = lines.join("\n");
  const banned = findBannedTerms(prompt);
  if (banned.length) throw new PromptError(`composed prompt contains forbidden technology: ${banned.join(", ")}`);

  const negativePrompt = [...GLOBAL_NEGATIVE, ...(purpose === "gameplay" ? TOP_DOWN_NEGATIVE : []), ...foundation.avoid].join(", ");

  return {
    label,
    prompt,
    negativePrompt,
    width: preset.width,
    height: preset.height,
    background: preset.background,
    camera: preset.camera,
    profileDetail: profile.detail,
    purpose,
    inputHash: hash53(JSON.stringify({ v: PROMPT_ENGINE_VERSION, req, prompt, negativePrompt })),
    engineVersion: PROMPT_ENGINE_VERSION,
  };
}
