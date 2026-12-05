"use client";

import { useState } from "react";
import { civilizations } from "@aetheryon/game-config";
import { getKingdom } from "@aetheryon/lore";
import { MAP_SIZES, type Abundance, type Climate } from "@aetheryon/map-engine";
import { GameSession } from "@aetheryon/simulation";
import { GameView } from "./GameView";

const field =
  "frame w-full rounded-none bg-stone-900 px-3 py-2 text-base text-parchment focus-visible:outline focus-visible:outline-gold";

const sizeLabels: Record<number, string> = {
  32: "32×32 — Outpost",
  64: "64×64 — Village",
  128: "128×128 — Town",
  256: "256×256 — City",
  512: "512×512 — Region",
};

export function GameSetup() {
  const playable = Object.keys(civilizations);
  const [kingdom, setKingdom] = useState(playable[0]!);
  const [seed, setSeed] = useState("aetheryon");
  const [size, setSize] = useState<number>(MAP_SIZES.town);
  const [climate, setClimate] = useState<Climate>("temperate");
  const [abundance, setAbundance] = useState<Abundance>("normal");
  const [opponents, setOpponents] = useState(1);
  const [sandbox, setSandbox] = useState(true);
  const [raids, setRaids] = useState(false);
  const [startAtWar, setStartAtWar] = useState(true);
  const [difficulty, setDifficulty] = useState<"easy" | "normal" | "hard">("normal");
  const [aggression, setAggression] = useState<"passive" | "balanced" | "aggressive">("balanced");
  const [session, setSession] = useState<GameSession | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (session) return <GameView session={session} onExit={() => setSession(null)} />;

  const start = () => {
    try {
      setError(null);
      setSession(
        new GameSession({
          map: { seed: seed.trim() || "aetheryon", size, climate, abundance },
          sandbox,
          raids: raids && opponents > 0,
          ai: { difficulty, aggression },
          diplomacy: { startAtWar },
          players: [
            { kingdom, controller: "human" },
            ...Array.from({ length: opponents }, () => ({ kingdom, controller: "ai" as const })),
          ],
        }),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <form
      className="frame mx-auto max-w-xl space-y-4 p-6"
      onSubmit={(e) => {
        e.preventDefault();
        start();
      }}
    >
      <label className="block">
        <span className="font-display text-xs tracking-widest text-bronze uppercase">Kingdom</span>
        <select className={field} value={kingdom} onChange={(e) => setKingdom(e.target.value)}>
          {playable.map((k) => {
            const lore = getKingdom(k);
            return (
              <option key={k} value={k}>
                {lore ? `${lore.subrace} of ${lore.name}` : k}
              </option>
            );
          })}
        </select>
        <span className="mt-1 block text-sm text-parchment-dim">
          The first playable version includes Valdoria only; the other 143 kingdoms follow once its full loop works.
        </span>
      </label>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block">
          <span className="font-display text-xs tracking-widest text-bronze uppercase">Map seed</span>
          <input className={field} value={seed} onChange={(e) => setSeed(e.target.value)} maxLength={64} />
        </label>
        <label className="block">
          <span className="font-display text-xs tracking-widest text-bronze uppercase">Map size</span>
          <select className={field} value={size} onChange={(e) => setSize(Number(e.target.value))}>
            {Object.values(MAP_SIZES).map((s) => (
              <option key={s} value={s}>
                {sizeLabels[s]}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="font-display text-xs tracking-widest text-bronze uppercase">Climate</span>
          <select className={field} value={climate} onChange={(e) => setClimate(e.target.value as Climate)}>
            {(["temperate", "cold", "arid", "tropical", "volcanic"] as const).map((c) => (
              <option key={c} value={c}>
                {c[0]!.toUpperCase() + c.slice(1)}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="font-display text-xs tracking-widest text-bronze uppercase">Resources</span>
          <select className={field} value={abundance} onChange={(e) => setAbundance(e.target.value as Abundance)}>
            {(["scarce", "normal", "rich"] as const).map((a) => (
              <option key={a} value={a}>
                {a[0]!.toUpperCase() + a.slice(1)}
              </option>
            ))}
          </select>
        </label>
        <label className="block sm:col-span-2">
          <span className="font-display text-xs tracking-widest text-bronze uppercase">Rival settlements</span>
          <select className={field} value={opponents} onChange={(e) => setOpponents(Number(e.target.value))}>
            {(size <= 32 ? [0] : size <= 64 ? [0, 1] : [0, 1, 2, 3]).map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
          <span className="mt-1 block text-sm text-parchment-dim">
            Each rival is an AI kingdom playing by your rules: it gathers, builds, recruits, defends and attacks.
          </span>
        </label>
        <label className="block">
          <span className="font-display text-xs tracking-widest text-bronze uppercase">AI skill</span>
          <select className={field} value={difficulty} onChange={(e) => setDifficulty(e.target.value as typeof difficulty)} disabled={opponents === 0}>
            <option value="easy">Easy — slow to decide</option>
            <option value="normal">Normal</option>
            <option value="hard">Hard — quick and efficient</option>
          </select>
        </label>
        <label className="block">
          <span className="font-display text-xs tracking-widest text-bronze uppercase">AI temperament</span>
          <select className={field} value={aggression} onChange={(e) => setAggression(e.target.value as typeof aggression)} disabled={opponents === 0}>
            <option value="passive">Passive — late, large attacks</option>
            <option value="balanced">Balanced</option>
            <option value="aggressive">Aggressive — early, frequent attacks</option>
          </select>
        </label>
      </div>
      <label className="flex items-start gap-3">
        <input type="checkbox" checked={sandbox} onChange={(e) => setSandbox(e.target.checked)} className="mt-1.5 accent-[#c9a227]" />
        <span>
          <span className="font-display text-xs tracking-widest text-bronze uppercase">Sandbox stockpile</span>
          <span className="block text-sm text-parchment-dim">
            Start with 5,000 of each resource. Gathering arrives in Phase 3, so without this you can only afford a few buildings.
          </span>
        </span>
      </label>
      <label className="flex items-start gap-3">
        <input type="checkbox" checked={startAtWar} disabled={opponents === 0} onChange={(e) => setStartAtWar(e.target.checked)} className="mt-1.5 accent-[#c9a227]" />
        <span>
          <span className="font-display text-xs tracking-widest text-bronze uppercase">Begin at war</span>
          <span className="block text-sm text-parchment-dim">
            Untick to begin at peace: rival rulers will trade, ally, demand tribute and declare wars according to their temperament.
          </span>
        </span>
      </label>
      <label className="flex items-start gap-3">
        <input type="checkbox" checked={raids} disabled={opponents === 0} onChange={(e) => setRaids(e.target.checked)} className="mt-1.5 accent-[#c9a227]" />
        <span>
          <span className="font-display text-xs tracking-widest text-bronze uppercase">Extra raids</span>
          <span className="block text-sm text-parchment-dim">
            On top of the AI&apos;s own campaigns, the first rival also sends scripted raiding parties from minute 4, every 3 minutes,
            each larger than the last. Raiders cost the rival nothing.
          </span>
        </span>
      </label>
      {error && (
        <p role="alert" className="text-ember">
          {error}
        </p>
      )}
      <button type="submit" className="frame frame-link w-full px-6 py-3 font-display text-sm tracking-widest text-gold-bright">
        FOUND THE SETTLEMENT
      </button>
    </form>
  );
}
