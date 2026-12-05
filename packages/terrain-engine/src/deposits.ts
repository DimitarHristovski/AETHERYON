export type DepositDef = { id: number; key: string; name: string; renewable: boolean; color: number };

export const DEPOSITS: readonly DepositDef[] = [
  { id: 0, key: "none", name: "None", renewable: false, color: 0 },
  { id: 1, key: "wood", name: "Timber", renewable: true, color: 0x5a3b1e },
  { id: 2, key: "stone", name: "Stone", renewable: false, color: 0xb0aaa0 },
  { id: 3, key: "iron", name: "Iron ore", renewable: false, color: 0x8a4a3a },
  { id: 4, key: "gold", name: "Gold vein", renewable: false, color: 0xe2b93b },
  { id: 5, key: "crystal", name: "Mana crystals", renewable: false, color: 0x9b7bd8 },
  { id: 6, key: "herbs", name: "Herbs", renewable: true, color: 0x9ccf5a },
  { id: 7, key: "fish", name: "Fish", renewable: true, color: 0xcfe6f0 },
  /** Carcasses left by hunting: meat (food) and hides (leather). Not renewable. */
  { id: 8, key: "game", name: "Game", renewable: false, color: 0x9a4a3a },
  { id: 9, key: "hides", name: "Hides", renewable: false, color: 0x8a6a4a },
];

export const DepositId = Object.fromEntries(DEPOSITS.map((d) => [d.key, d.id])) as Record<string, number>;
