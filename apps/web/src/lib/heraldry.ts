import type { Tincture } from "@aetheryon/lore";

export const tinctureColor: Record<Tincture, string> = {
  or: "#c9a227",
  argent: "#d9d4c7",
  gules: "#8e1b1b",
  azure: "#1f3f7a",
  vert: "#2e5e35",
  sable: "#1a1717",
  purpure: "#5b2a6e",
  tenne: "#a5572a",
  sanguine: "#6a1420",
  celeste: "#6fa3c7",
};

export const tinctureName: Record<Tincture, string> = {
  or: "Or",
  argent: "Argent",
  gules: "Gules",
  azure: "Azure",
  vert: "Vert",
  sable: "Sable",
  purpure: "Purpure",
  tenne: "Tenné",
  sanguine: "Sanguine",
  celeste: "Celeste",
};

export const terrainName: Record<string, string> = {
  skyreach: "Sky-reach",
  riftland: "Riftland",
};

export const formatTerrain = (t: string) => terrainName[t] ?? t[0]!.toUpperCase() + t.slice(1);
