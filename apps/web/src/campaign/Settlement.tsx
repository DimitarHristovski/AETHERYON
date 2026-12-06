"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createSave, GameSession, settlementSummary, stableJson, type SettlementSummary } from "@aetheryon/simulation";
import { localDriver, type SimulationDriver } from "@aetheryon/rendering-engine";
import { controllerOf, groundPlan, settlementPlan, type World } from "@aetheryon/world-engine";
import { GameView } from "@/game/GameView";
import { restore } from "@/game/saves";
import { serverUrl } from "@/game/server";
import { useGameUi } from "@/game/store";
import { actionButton } from "@/game/ui";
import type { Campaign } from "./Founding";
import type { CampaignWorld } from "./world.worker";

const AUTOSAVE_MS = 60_000;

type Status = { state: "loading"; progress: number } | { state: "ready" } | { state: "error"; reason: string };

/** How a territory is seen on the ground: the capital, another land of the empire, or someone else's. */
export type GroundKind = "capital" | "play" | "watch";

/** A world that only runs: every order is refused (the player watches a land they do not rule). */
function watchDriver(session: GameSession): SimulationDriver {
  const local = localDriver(session);
  return { submit: () => ({ ok: false, reason: "you only watch this land; it is not the empire's" }), advance: local.advance };
}

/**
 * A territory at ground level, reached by zooming down from the planet. The capital and the
 * empire's other lands are played and kept on the game server (raised from their own data the first
 * time, restored from their saves afterwards); anyone else's land is watched as it lives.
 */
export function GroundView({
  world,
  campaign,
  territory,
  kind,
  onExit,
  onSaved,
}: {
  world: CampaignWorld;
  campaign: Campaign;
  territory: number;
  kind: GroundKind;
  onExit: () => void;
  onSaved: (territory: number, summary: SettlementSummary) => void;
}) {
  const w = world as unknown as World;
  const t = world.territories[territory]!;
  // Fixed for the life of this screen (the game view must not restart when React re-renders).
  const [plan] = useState(() => {
    if (kind === "capital") {
      // Always the capital as founded, so conquests never invalidate its saves.
      const origin = campaign.origin ?? campaign.empire;
      return settlementPlan(w, origin, origin.founding);
    }
    const holder = controllerOf(w, campaign.politics, territory);
    return { threat: null, setup: groundPlan(w, territory, kind, holder), peoplePerWorker: Math.max(1, Math.round(t.workforce / 300)), cultures: [] };
  });
  const [session, setSession] = useState<GameSession | null>(null);
  const [driver, setDriver] = useState<SimulationDriver | undefined>(undefined);
  const [status, setStatus] = useState<Status>({ state: "loading", progress: 0 });
  const [saved, setSaved] = useState<{ at: number; ok: boolean; reason?: string } | null>(null);
  const savingRef = useRef(false);
  const played = kind !== "watch";
  const url = `${serverUrl()}/campaign/${campaign.id}/settlement${kind === "play" ? `/${territory}` : ""}`;
  const [names] = useState<Record<number, string>>(() => (plan.threat ? { 1: plan.threat.name } : ({} as Record<number, string>)));
  const headers = { "content-type": "application/json", "x-campaign-token": campaign.token };
  const place = kind === "capital" ? campaign.empire.identity.capitalName : t.name;

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        let s: GameSession;
        if (!played) {
          s = new GameSession(plan.setup);
          if (!live) return;
          setDriver(watchDriver(s));
        } else {
          const res = await fetch(url, { headers: { "x-campaign-token": campaign.token } });
          const body = (await res.json()) as { ok: boolean; save?: unknown; reason?: string };
          if (!body.ok) throw new Error(body.reason ?? "the settlement could not be loaded");
          // A settlement saved under older rules is raised anew under the current ones.
          const current = !!body.save && stableJson((body.save as { setup: unknown }).setup) === stableJson(plan.setup);
          if (body.save && !current) useGameUi.getState().notify(`${place} was raised anew: the campaign's rules have changed since it was last saved`, "info");
          s = current ? (await restore(body.save, (p) => live && setStatus({ state: "loading", progress: p }))).session : new GameSession(plan.setup);
          if (!live) return;
          // Peoples who joined the empire since this land was first raised build and train here too.
          for (const civ of campaign.empire.realm?.cultures ?? []) {
            if (!s.players[0]!.cultures.includes(civ)) s.execute({ type: "adopt-culture", player: 0, civ });
          }
        }
        setSession(s);
        setStatus({ state: "ready" });
      } catch (e) {
        if (live) setStatus({ state: "error", reason: e instanceof Error ? e.message : String(e) });
      }
    })();
    return () => {
      live = false;
    };
    // The plan is derived from the campaign; reload only when the place changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [campaign.id, territory, kind]);

  const save = useCallback(async () => {
    if (!session || !played || savingRef.current) return;
    savingRef.current = true;
    try {
      const res = await fetch(url, {
        method: "PUT",
        headers,
        body: JSON.stringify(createSave(session, { name: place, player: 0, savedAt: Date.now() })),
      });
      const body = (await res.json()) as { ok: boolean; reason?: string; capital?: SettlementSummary };
      setSaved({ at: Date.now(), ok: body.ok, reason: body.reason });
      if (body.ok && body.capital) onSaved(territory, body.capital);
      if (!body.ok) useGameUi.getState().notify(`${place} could not be saved: ${body.reason}`, "bad");
    } catch {
      setSaved({ at: Date.now(), ok: false, reason: "the game server is not reachable" });
    } finally {
      savingRef.current = false;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);

  useEffect(() => {
    if (!session || !played) return;
    const timer = window.setInterval(() => void save(), AUTOSAVE_MS);
    return () => window.clearInterval(timer);
  }, [session, save, played]);

  const leave = useCallback(() => {
    if (played) void save().finally(onExit);
    else onExit();
  }, [played, save, onExit]);

  if (status.state !== "ready" || !session) {
    return (
      <div role="status" className="fixed inset-0 z-[60] flex flex-col items-center justify-center gap-3 bg-stone-950/90 text-parchment">
        <p className="title-gilded font-display text-2xl font-bold">{place}</p>
        {status.state === "error" ? (
          <>
            <p className="text-ember">{status.reason}</p>
            <button type="button" className={actionButton} onClick={onExit}>
              BACK TO THE PLANET
            </button>
          </>
        ) : (
          <>
            <p className="text-parchment-dim">Descending to the land…</p>
            <div className="h-2 w-64 bg-stone-800">
              <div className="h-2 bg-gold" style={{ width: `${Math.round((status.state === "loading" ? status.progress : 1) * 100)}%` }} />
            </div>
          </>
        )}
      </div>
    );
  }

  const holder = world.kingdoms.find((k) => k.slug === session.players[0]!.kingdom);
  return (
    <div className="animate-[descend_600ms_ease-out]">
      <GameView
        session={session}
        names={names}
        driver={driver}
        watch={!played}
        exitLabel="TO THE PLANET"
        onExit={leave}
        onZoomOutLimit={leave}
        arriving
        status={
          <>
            <span className="frame flex items-center bg-stone-900/90 px-2 font-display text-[11px] tracking-widest" title={played ? `Each worker on the map leads about ${plan.peoplePerWorker} inhabitants` : "You watch this land; it is not the empire's"}>
              {place.toUpperCase()} · {played ? `1 WORKER ≈ ${plan.peoplePerWorker} PEOPLE` : `WATCHING · ${(holder?.name ?? "ITS OWN PEOPLE").toUpperCase()}`}
            </span>
            {plan.threat && <ThreatClock session={session} enemy={plan.threat.name} />}
          </>
        }
        menu={
          played ? (
            <button
              type="button"
              onClick={() => void save()}
              className={`${actionButton} bg-stone-900/90`}
              title={saved ? (saved.ok ? `Saved ${new Date(saved.at).toLocaleTimeString()}` : `Not saved: ${saved.reason}`) : "Saved to the game server every minute"}
            >
              {saved && !saved.ok ? "SAVE (FAILED)" : "SAVE"}
            </button>
          ) : undefined
        }
      />
    </div>
  );
}

/** Countdown to the next assault on the capital. */
function ThreatClock({ session, enemy }: { session: GameSession; enemy: string }) {
  const [summary, setSummary] = useState(() => settlementSummary(session));
  useEffect(() => {
    const timer = window.setInterval(() => setSummary(settlementSummary(session)), 1000);
    return () => window.clearInterval(timer);
  }, [session]);
  const marching = session.invasionState.some((s) => s === "marching");
  const next = summary.nextInvasionIn;
  if (!marching && next === null) return null;
  return (
    <span className={`frame flex items-center bg-stone-900/90 px-2 font-display text-[11px] tracking-widest ${marching || (next ?? 99) < 60 ? "text-ember" : ""}`} title={enemy}>
      ⚔ {marching ? "UNDER ATTACK" : `NEXT ASSAULT ${Math.floor(next! / 60)}:${String(next! % 60).padStart(2, "0")}`} · {summary.repelled}/{summary.invasions} REPELLED
    </span>
  );
}
