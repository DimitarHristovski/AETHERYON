import { BIOMES, SETTLEMENT_TIERS } from "@aetheryon/world-engine";

export function count(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)} billion`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)} million`;
  if (n >= 10_000) return `${Math.round(n / 1000)}k`;
  return n.toLocaleString("en-GB");
}

export const tierName = (t: number) => SETTLEMENT_TIERS[t]?.name ?? "Wilderness";
export const biomeName = (key: string) => BIOMES.find((b) => b.key === key)?.name ?? key;
export const pct = (x: number) => `${Math.round(x * 100)}%`;

export const STATE_LABEL: Record<string, string> = {
  integrated: "Integrated",
  independent: "Independent",
  contested: "Contested",
  rebellious: "In rebellion",
  occupied: "Occupied",
  abandoned: "Abandoned",
  vassalized: "Vassal",
  allied: "Allied",
};

/** Founding paths in a fixed order (eligibility codes and overlay colours). */
export const FOUNDING_PATHS = ["settlement", "independent", "rebellion", "contested", "negotiated"] as const;

export const PATH_LABEL: Record<(typeof FOUNDING_PATHS)[number], { name: string; color: number }> = {
  settlement: { name: "Empty land to settle", color: 0x9fe07a },
  independent: { name: "Free community", color: 0x7ad0ff },
  rebellion: { name: "Rebels who invite him", color: 0xf28c38 },
  contested: { name: "Contested borderland", color: 0xe0c03a },
  negotiated: { name: "Frontier a crown would cede", color: 0xd8a8ff },
};

/** Palette slot of the player's empire (kingdoms use 0–143). */
export const EMPIRE_SLOT = 200;
/** Palette slot of the empire's occupied (not yet integrated) lands. */
export const OCCUPIED_SLOT = 201;
/** Overlay codes for eligibility start here (ownership states use 0–7). */
export const ELIGIBLE_CODE = 8;
