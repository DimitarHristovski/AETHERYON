/**
 * Reinterpretations of generic slots for cultures where the default function does not fit.
 * Race-level entries apply to every subrace of that race; kingdom-level entries win over them.
 */
type Adaptation = { label?: string; brief: string };
type SlotRef = `${string}/${string}`; // group/key

export const raceAdaptations: Record<string, Partial<Record<SlotRef, Adaptation>>> = {
  undead: {
    "buildings/farm": { label: "Soul sanctuary", brief: "a soul sanctuary that sustains the undead in place of a farm" },
    "buildings/tavern": { label: "Remembrance hall", brief: "a remembrance hall where the undead gather to recount their lives" },
  },
  demons: {
    "buildings/town-hall": { label: "Contract hall", brief: "a contract hall where pacts are drafted, sealed and enforced" },
  },
  goblins: {
    "buildings/archery-range": { label: "Trap and potion range", brief: "a training ground for magical traps and thrown potions" },
    "siege/magical-siege": { brief: "an alchemical siege work that hurls enchanted volatile potions, built of wood, rope and glass" },
  },
  beastfolk: {
    "buildings/stables": { label: "Beast-kin lodge", brief: "a lodge where beast companions live as kin rather than livestock" },
  },
  abyssals: {
    "buildings/farm": { label: "Dream garden", brief: "a garden that cultivates sustenance from dreams and void-touched growth" },
  },
};

export const kingdomAdaptations: Record<string, Partial<Record<SlotRef, Adaptation>>> = {
  sylvarion: {
    "buildings/farm": { label: "Living garden", brief: "a living garden cultivated inside and around great trees instead of ploughed fields" },
  },
  rhodakar: {
    "buildings/house": { label: "Family yurt", brief: "a family yurt on a wheeled platform that travels with the herds" },
  },
  "frozen-abyss": {
    "buildings/farm": { label: "Ice cellar", brief: "a vast ice cellar preserving food and frozen trophies" },
  },
};

export function adapt(race: string, kingdom: string, group: string, key: string) {
  const ref = `${group}/${key}` as SlotRef;
  return kingdomAdaptations[kingdom]?.[ref] ?? raceAdaptations[race]?.[ref];
}
