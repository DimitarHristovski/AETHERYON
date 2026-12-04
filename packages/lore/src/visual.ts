import { z } from "zod";
import { slug } from "./schema";

/**
 * Visual identity content: the shared visual language every asset of a subrace is generated from.
 * Outline profiles carry the distinguishing essentials; complete profiles add the detail needed
 * for reference sheets.
 */

export const HexColor = z.string().regex(/^#[0-9a-f]{6}$/, "lowercase #rrggbb");

export const Palette = z.object({
  primary: HexColor,
  secondary: HexColor,
  accent: HexColor,
});
export type Palette = z.infer<typeof Palette>;

const short = z.string().min(8).max(200);

const ProfileBase = z.object({
  palette: Palette,
  /** Principal construction and craft materials. */
  materials: z.array(z.string().min(2)).min(2).max(4),
  architecture: short,
  anatomy: short,
  attire: short,
  magic: short,
  flora: short,
  fauna: short,
  atmosphere: short,
});

export const VisualProfileDetail = z.object({
  roofs: short,
  doorsAndWindows: short,
  ornaments: short,
  religiousSymbols: short,
  armor: short,
  weapons: short,
  face: short,
  skin: short,
  hair: short,
  patterns: short,
  /** Named native species; full creature records live in the creature catalog. */
  nativeCreatures: z.array(z.string().min(3)).min(6),
  military: short,
});

export const VisualProfile = z.discriminatedUnion("detail", [
  ProfileBase.extend({ detail: z.literal("outline") }),
  ProfileBase.extend({ detail: z.literal("complete"), more: VisualProfileDetail }),
]);
export type VisualProfile = z.infer<typeof VisualProfile>;

/** What every subrace of a race shares, and what none of them may fall back on. */
export const RaceVisualFoundation = z.object({
  race: slug,
  essence: short,
  anatomy: short,
  architecture: short,
  /** Clichés to steer away from in every prompt for this race. */
  avoid: z.array(z.string().min(3)).min(1),
});
export type RaceVisualFoundation = z.infer<typeof RaceVisualFoundation>;

export const RaceVisualFile = z.object({
  foundation: RaceVisualFoundation,
  /** Keyed by kingdom slug (one subrace per kingdom). */
  subraces: z.record(slug, VisualProfile),
});
export type RaceVisualFile = z.infer<typeof RaceVisualFile>;
