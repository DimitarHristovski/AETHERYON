"use client";

import { useEffect, useState } from "react";
import { pickRivals, playableKingdoms } from "@aetheryon/game-config";
import { MAP_SIZES, type Abundance, type Climate } from "@aetheryon/map-engine";
import { createSave, GameSession } from "@aetheryon/simulation";
import { GameView } from "./GameView";
import { SaveSlots, saveName } from "./SaveSlots";
import { AUTOSAVE_SLOT, restore, writeSave } from "./saves";
import { serverUrl } from "./server";
import { addChronicle, useGameUi } from "./store";
import { KingdomSelect, KingdomTraits, kingdomLabel } from "./KingdomPicker";
import { actionButton } from "./ui";

const AUTOSAVE_MS = 60_000;

/**
 * Single-player games run in the browser, so their discoveries are narrated by the game server:
 * it replays the save to verify the discovery happened before telling anything.
 */
async function requestChronicle(session: GameSession, d: { kind: "sanctuary" | "presence"; site: number }) {
  const notify = useGameUi.getState().notify;
  try {
    const save = createSave(session, { name: saveName(session), player: 0, savedAt: Date.now() });
    const res = await fetch(`${serverUrl()}/chronicle`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ save, kind: d.kind, site: d.site }),
    });
    const body = (await res.json()) as { ok: boolean; reason?: string; chronicle?: Parameters<typeof addChronicle>[0] };
    if (body.ok && body.chronicle) addChronicle(body.chronicle);
    else notify(`The chroniclers could not read the stones: ${body.reason ?? "unknown reason"}`, "bad");
  } catch {
    notify("The glyphs stay unread: the chronicle is kept on the game server, which is not reachable", "info");
  }
}

function autosave(session: GameSession) {
  return writeSave(
    AUTOSAVE_SLOT,
    createSave(session, { name: saveName(session), player: 0, savedAt: Date.now() }),
  ).catch(() => {
    // Storage unavailable (private mode, quota): the game goes on without autosaves.
  });
}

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
  const [kingdom, setKingdom] = useState("valdoria");
  const [rivalMode, setRivalMode] = useState<"same" | "mixed">("mixed");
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
  const [restoring, setRestoring] = useState<number | null>(null);

  useEffect(() => {
    if (!session) return;
    const timer = window.setInterval(() => void autosave(session), AUTOSAVE_MS);
    return () => window.clearInterval(timer);
  }, [session]);

  const load = (data: unknown) => {
    setError(null);
    setRestoring(0);
    restore(data, setRestoring)
      .then((r) => setSession(r.session))
      .catch((e: Error) => setError(`This save cannot be loaded: ${e.message}`))
      .finally(() => setRestoring(null));
  };

  const progress = restoring !== null && (
    <div
      role="status"
      className="fixed inset-0 z-[60] flex items-center justify-center bg-stone-950/80"
    >
      <div className="frame w-72 bg-stone-900 p-5 text-center">
        <p className="font-display text-xs tracking-widest text-bronze">RESTORING THE REALM</p>
        <div className="mt-3 h-2 bg-stone-800">
          <div className="h-2 bg-gold" style={{ width: `${Math.round(restoring * 100)}%` }} />
        </div>
      </div>
    </div>
  );

  if (session) {
    return (
      <>
        <GameView
          session={session}
          onDiscovery={(d) => void requestChronicle(session, d)}
          onExit={() => {
            void autosave(session);
            setSession(null);
          }}
          menu={
            <details className="frame relative bg-stone-900/90">
              <summary className="cursor-pointer list-none px-2 py-1.5 font-display text-[11px] tracking-widest">
                SAVE / LOAD
              </summary>
              <div className="frame absolute right-0 z-10 mt-1 w-[26rem] max-w-[90vw] bg-stone-900 p-3">
                <SaveSlots session={session} onLoad={load} />
                {error && (
                  <p role="alert" className="mt-2 text-sm text-ember">
                    {error}
                  </p>
                )}
              </div>
            </details>
          }
        />
        {progress}
      </>
    );
  }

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
            ...pickRivals(seed.trim() || "aetheryon", opponents, rivalMode, [kingdom]).map((k) => ({
              kingdom: k,
              controller: "ai" as const,
            })),
          ],
        }),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <>
      {progress}
      <form
        className="frame mx-auto max-w-xl space-y-4 p-6"
        onSubmit={(e) => {
          e.preventDefault();
          start();
        }}
      >
        <label className="block">
          <span className="font-display text-xs tracking-widest text-bronze uppercase">
            Kingdom
          </span>
          <KingdomSelect
            className={field}
            value={kingdom}
            onChange={(k) => {
              setKingdom(k);
              // Each homeland suggests its own climate (and with it, its native fauna).
              setClimate(playableKingdoms.find((x) => x.slug === k)?.climate ?? "temperate");
            }}
          />
          <KingdomTraits slug={kingdom} />
        </label>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block">
            <span className="font-display text-xs tracking-widest text-bronze uppercase">
              Map seed
            </span>
            <input
              className={field}
              value={seed}
              onChange={(e) => setSeed(e.target.value)}
              maxLength={64}
            />
          </label>
          <label className="block">
            <span className="font-display text-xs tracking-widest text-bronze uppercase">
              Map size
            </span>
            <select
              className={field}
              value={size}
              onChange={(e) => setSize(Number(e.target.value))}
            >
              {Object.values(MAP_SIZES).map((s) => (
                <option key={s} value={s}>
                  {sizeLabels[s]}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="font-display text-xs tracking-widest text-bronze uppercase">
              Climate
            </span>
            <select
              className={field}
              value={climate}
              onChange={(e) => setClimate(e.target.value as Climate)}
            >
              {(["temperate", "cold", "arid", "tropical", "volcanic"] as const).map((c) => (
                <option key={c} value={c}>
                  {c[0]!.toUpperCase() + c.slice(1)}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="font-display text-xs tracking-widest text-bronze uppercase">
              Resources
            </span>
            <select
              className={field}
              value={abundance}
              onChange={(e) => setAbundance(e.target.value as Abundance)}
            >
              {(["scarce", "normal", "rich"] as const).map((a) => (
                <option key={a} value={a}>
                  {a[0]!.toUpperCase() + a.slice(1)}
                </option>
              ))}
            </select>
          </label>
          <label className="block sm:col-span-2">
            <span className="font-display text-xs tracking-widest text-bronze uppercase">
              Rival settlements
            </span>
            <select
              className={field}
              value={opponents}
              onChange={(e) => setOpponents(Number(e.target.value))}
            >
              {(size <= 32 ? [0] : size <= 64 ? [0, 1] : [0, 1, 2, 3]).map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
            <span className="mt-1 block text-sm text-parchment-dim">
              Each rival is an AI kingdom playing by your rules: it gathers, builds, recruits,
              defends and attacks.
            </span>
          </label>
          <label className="block sm:col-span-2">
            <span className="font-display text-xs tracking-widest text-bronze uppercase">Rival kingdoms</span>
            <select
              className={field}
              value={rivalMode}
              disabled={opponents === 0}
              onChange={(e) => setRivalMode(e.target.value as "same" | "mixed")}
            >
              <option value="mixed">From every race (chosen by the map seed)</option>
              <option value="same">Of your own race</option>
            </select>
            {opponents > 0 && (
              <span className="mt-1 block text-sm text-parchment-dim">
                This seed brings:{" "}
                {pickRivals(seed.trim() || "aetheryon", opponents, rivalMode, [kingdom])
                  .map((k) => kingdomLabel(k))
                  .join(", ")}
                .
              </span>
            )}
          </label>
          <label className="block">
            <span className="font-display text-xs tracking-widest text-bronze uppercase">
              AI skill
            </span>
            <select
              className={field}
              value={difficulty}
              onChange={(e) => setDifficulty(e.target.value as typeof difficulty)}
              disabled={opponents === 0}
            >
              <option value="easy">Easy — slow to decide</option>
              <option value="normal">Normal</option>
              <option value="hard">Hard — quick and efficient</option>
            </select>
          </label>
          <label className="block">
            <span className="font-display text-xs tracking-widest text-bronze uppercase">
              AI temperament
            </span>
            <select
              className={field}
              value={aggression}
              onChange={(e) => setAggression(e.target.value as typeof aggression)}
              disabled={opponents === 0}
            >
              <option value="passive">Passive — late, large attacks</option>
              <option value="balanced">Balanced</option>
              <option value="aggressive">Aggressive — early, frequent attacks</option>
            </select>
          </label>
        </div>
        <label className="flex items-start gap-3">
          <input
            type="checkbox"
            checked={sandbox}
            onChange={(e) => setSandbox(e.target.checked)}
            className="mt-1.5 accent-[#c9a227]"
          />
          <span>
            <span className="font-display text-xs tracking-widest text-bronze uppercase">
              Sandbox stockpile
            </span>
            <span className="block text-sm text-parchment-dim">
              Start with 5,000 of each resource, to try buildings and armies without gathering
              first.
            </span>
          </span>
        </label>
        <label className="flex items-start gap-3">
          <input
            type="checkbox"
            checked={startAtWar}
            disabled={opponents === 0}
            onChange={(e) => setStartAtWar(e.target.checked)}
            className="mt-1.5 accent-[#c9a227]"
          />
          <span>
            <span className="font-display text-xs tracking-widest text-bronze uppercase">
              Begin at war
            </span>
            <span className="block text-sm text-parchment-dim">
              Untick to begin at peace: rival rulers will trade, ally, demand tribute and declare
              wars according to their temperament.
            </span>
          </span>
        </label>
        <label className="flex items-start gap-3">
          <input
            type="checkbox"
            checked={raids}
            disabled={opponents === 0}
            onChange={(e) => setRaids(e.target.checked)}
            className="mt-1.5 accent-[#c9a227]"
          />
          <span>
            <span className="font-display text-xs tracking-widest text-bronze uppercase">
              Extra raids
            </span>
            <span className="block text-sm text-parchment-dim">
              On top of the AI&apos;s own campaigns, the first rival also sends scripted raiding
              parties from minute 4, every 3 minutes, each larger than the last. Raiders cost the
              rival nothing.
            </span>
          </span>
        </label>
        {error && (
          <p role="alert" className="text-ember">
            {error}
          </p>
        )}
        <button
          type="submit"
          className="frame frame-link w-full px-6 py-3 font-display text-sm tracking-widest text-gold-bright"
        >
          FOUND THE SETTLEMENT
        </button>
        <details className="frame p-3">
          <summary className={`${actionButton} inline-block cursor-pointer list-none`}>
            CONTINUE A SAVED GAME
          </summary>
          <div className="mt-3">
            <SaveSlots onLoad={load} />
          </div>
        </details>
      </form>
    </>
  );
}
