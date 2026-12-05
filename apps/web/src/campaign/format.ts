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
