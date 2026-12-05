"use client";

import { useState } from "react";
import { GameSetup } from "./GameSetup";
import { Multiplayer } from "./Multiplayer";

/** Single player against AI kingdoms, or a multiplayer game on the game server. */
export function PlayScreen() {
  const [mode, setMode] = useState<"single" | "multi">("single");
  const tab = (m: typeof mode, text: string) => (
    <button
      type="button"
      role="tab"
      aria-selected={mode === m}
      onClick={() => setMode(m)}
      className={`frame px-5 py-2 font-display text-xs tracking-widest ${mode === m ? "bg-stone-800 text-gold-bright" : "text-parchment-dim hover:text-parchment"}`}
    >
      {text}
    </button>
  );
  return (
    <div className="space-y-4">
      <div role="tablist" aria-label="Game mode" className="flex justify-center gap-2">
        {tab("single", "SINGLE PLAYER")}
        {tab("multi", "MULTIPLAYER")}
      </div>
      {mode === "single" ? <GameSetup /> : <Multiplayer />}
    </div>
  );
}
