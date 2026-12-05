/**
 * The market: one shared price list for goods in gold. Buying raises a price, selling lowers it,
 * and prices drift back toward normal over time. Trading needs a completed marketplace.
 */
import { hasMarket } from "./diplomacy";
import type { GameSession } from "./session";

export const TRADED = ["food", "wood", "stone", "iron"] as const;
export type Traded = (typeof TRADED)[number];
/** Goods change hands in lots of this many units. */
export const LOT = 100;
const BASE_PRICE = 100;
const STEP_PERCENT = 6;
const SELL_SPREAD = 70; // sellers receive 70% of the price
const MIN_PRICE = 25;
const MAX_PRICE = 600;

export function createMarket(): Record<Traded, number> {
  return { food: BASE_PRICE, wood: BASE_PRICE, stone: BASE_PRICE, iron: BASE_PRICE };
}

export function quotes(s: GameSession) {
  return TRADED.map((r) => ({ resource: r, buy: s.market[r], sell: Math.floor((s.market[r] * SELL_SPREAD) / 100) }));
}

export function trade(s: GameSession, player: number, action: "buy" | "sell", resource: string): string | null {
  if (!(TRADED as readonly string[]).includes(resource)) return "that cannot be traded";
  if (!hasMarket(s, player)) return "build a marketplace first";
  const r = resource as Traded;
  const p = s.players[player]!;
  if (action === "buy") {
    const price = s.market[r];
    if ((p.resources.gold ?? 0) < price) return "not enough gold";
    p.resources.gold! -= price;
    p.resources[r] = (p.resources[r] ?? 0) + LOT;
    s.market[r] = Math.min(MAX_PRICE, Math.round((price * (100 + STEP_PERCENT)) / 100));
  } else {
    if ((p.resources[r] ?? 0) < LOT) return `not enough ${r}`;
    const pay = Math.floor((s.market[r] * SELL_SPREAD) / 100);
    p.resources[r]! -= LOT;
    p.resources.gold = (p.resources.gold ?? 0) + pay;
    s.market[r] = Math.max(MIN_PRICE, Math.round((s.market[r] * (100 - STEP_PERCENT)) / 100));
  }
  return null;
}

/** Every ten seconds prices move one step back toward normal. */
export function marketSystem(s: GameSession) {
  if (s.tick % (10 * s.ticksPerSecond) !== 0) return;
  for (const r of TRADED) {
    const p = s.market[r];
    if (p !== BASE_PRICE) s.market[r] = p + Math.sign(BASE_PRICE - p) * Math.max(1, Math.round(Math.abs(BASE_PRICE - p) / 20));
  }
}
