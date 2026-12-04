import type { PresetKey } from "./catalog";

export const ART_DIRECTION =
  "Highly detailed semi-realistic high-fantasy concept art for a premium strategy RPG; medieval craftsmanship, realistic material textures, believable anatomy, strong readable silhouette, consistent lighting";

export type Preset = {
  intro: string;
  camera: string;
  width: number;
  height: number;
  background: "transparent" | "opaque";
  framing: string;
};

/**
 * Gameplay presets: everything rendered on the map uses a strict 90-degree top-down orthographic
 * camera, matching the RTS view. Concept presets (below) are for reference art only and must never
 * be used as in-game sprites.
 */
export const gameplayPresets: Record<PresetKey, Preset> = {
  building: {
    intro: "Create an isolated top-down game building sprite",
    camera:
      "strict 90-degree top-down orthographic view looking straight down at the roof, no perspective, no visible walls receding, soft key light from the upper left",
    width: 1024,
    height: 1024,
    background: "transparent",
    framing:
      "entire roof and ground footprint visible, footprint aligned to a square tile grid, nothing cropped, no surrounding buildings",
  },
  character: {
    intro: "Create a top-down game unit sprite",
    camera:
      "strict 90-degree top-down orthographic view from directly above, head and shoulders foreshortened as seen from overhead, soft key light from the upper left",
    width: 512,
    height: 512,
    background: "transparent",
    framing: "whole figure inside the frame, silhouette readable from above at small sizes",
  },
  creature: {
    intro: "Create a top-down game creature sprite",
    camera:
      "strict 90-degree top-down orthographic view from directly above, body seen from overhead, soft key light from the upper left",
    width: 768,
    height: 768,
    background: "transparent",
    framing: "entire body including tail and wings visible from above, silhouette readable at small sizes",
  },
  item: {
    intro: "Create an isolated item icon",
    camera: "centred flat orthographic view, soft key light from the upper left",
    width: 512,
    height: 512,
    background: "transparent",
    framing: "whole object visible and centred, no hands holding it",
  },
  heraldry: {
    intro: "Create a heraldic design",
    camera: "flat front view",
    width: 1024,
    height: 1024,
    background: "transparent",
    framing: "bold shapes that remain recognizable at small interface sizes",
  },
};

/** Angled reference presets for concept art and reference sheets (never in-game sprites). */
export const presets: Record<PresetKey, Preset> = {
  building: {
    intro: "Create an isolated game building asset",
    camera:
      "orthographic isometric three-quarter view, about 30 degrees elevation and 45 degrees azimuth, key light from the upper left",
    width: 1024,
    height: 1024,
    background: "transparent",
    framing:
      "entire structure visible with nothing cropped, clearly defined ground footprint, no surrounding buildings",
  },
  character: {
    intro: "Create a full-body character design",
    camera: "full-body three-quarter front view, eye-level orthographic camera, key light from the upper left",
    width: 768,
    height: 1152,
    background: "transparent",
    framing: "head to feet fully visible, neutral standing pose, readable silhouette",
  },
  creature: {
    intro: "Create an original creature design",
    camera: "full-body three-quarter side view, orthographic camera, key light from the upper left",
    width: 1024,
    height: 1024,
    background: "transparent",
    framing: "entire body visible including tail and wings, neutral pose, no rider unless specified",
  },
  item: {
    intro: "Create an isolated item design",
    camera: "centred hero view, flat orthographic camera, soft key light from the upper left",
    width: 1024,
    height: 1024,
    background: "transparent",
    framing: "whole object visible and centred, no hands holding it",
  },
  heraldry: {
    intro: "Create a heraldic design",
    camera: "flat front view",
    width: 1024,
    height: 1024,
    background: "transparent",
    framing: "bold shapes that remain recognizable at small interface sizes",
  },
};

/** Terms that must never appear in a positive prompt (word-boundary, case-insensitive). */
export const BANNED_TERMS = [
  "firearm",
  "gun",
  "guns",
  "rifle",
  "pistol",
  "musket",
  "cannon",
  "bullet",
  "robot",
  "robotic",
  "mech",
  "android",
  "cyborg",
  "engine",
  "gears",
  "cogwheel",
  "cog",
  "piston",
  "boiler",
  "steam-powered",
  "steampunk",
  "cyberpunk",
  "neon",
  "laser",
  "circuit",
  "electricity",
  "electronic",
  "computer",
  "smartphone",
  "car",
  "truck",
  "train",
  "airplane",
  "aircraft",
  "helicopter",
  "concrete",
  "plastic",
  "skyscraper",
  "futuristic",
  "sci-fi",
  "spaceship",
] as const;

/** Eight movement directions for top-down unit and creature sprites. */
export const DIRECTIONS = ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"] as const;
export type Direction = (typeof DIRECTIONS)[number];

/** Negative terms added to every gameplay (top-down) prompt. */
export const TOP_DOWN_NEGATIVE = ["isometric view", "three-quarter view", "side view", "perspective distortion", "angled camera", "horizon"];

export const GLOBAL_NEGATIVE = [
  "text",
  "letters",
  "watermark",
  "signature",
  "logo",
  "frame border",
  "cropped",
  "blurry",
  "low detail",
  "modern technology",
  "firearms",
  "robots",
  "industrial machinery",
  "modern vehicles",
  "electronic devices",
  "steampunk machinery",
  "cyberpunk aesthetics",
  "futuristic armor",
  "modern construction materials",
];
