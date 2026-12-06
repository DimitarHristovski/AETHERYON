"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createSave, GameSession, settlementSummary, stableJson, type SettlementSummary } from "@aetheryon/simulation";
import { localDriver, type SimulationDriver } from "@aetheryon/rendering-engine";
import { controllerOf, groundPlan, settlementPlan, type World } from "@aetheryon/world-engine";
import { GameView, type GameViewProps } from "@/game/GameView";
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

type Plan = { threat: ReturnType<typeof settlementPlan>["threat"]; setup: GameSession["setup"]; peoplePerWorker: number; cultures: string[] };

/** What a territory's ground starts from: the capital as founded, any other land from its own data. */
export function groundPlanFor(world: CampaignWorld, campaign: Campaign, territory: number, kind: GroundKind): Plan {
  const w = world as unknown as World;
  if (kind === "capital") {
    // Always the capital as founded, so conquests never invalidate its saves.
    const origin = campaign.origin ?? campaign.empire;
    return settlementPlan(w, origin, origin.founding);
  }
  const holder = controllerOf(w, campaign.politics, territory);
  const t = world.territories[territory]!;
  return { threat: null, setup: groundPlan(w, territory, kind, holder), peoplePerWorker: Math.max(1, Math.round(t.workforce / 300)), cultures: [] };
}

/** A territory's ground, opened: its living session and how orders reach it. */
export type OpenedGround = { territory: number; kind: GroundKind; place: string; plan: Plan; session: GameSession; driver: SimulationDriver };

const settlementUrl = (campaign: Campaign, territory: number, kind: GroundKind) => `${serverUrl()}/campaign/${campaign.id}/settlement${kind === "play" ? `/${territory}` : ""}`;

/**
 * Opens a territory's ground: the empire's lands are restored from their saves on the game server
 * (or raised from their own data the first time), anyone else's land is raised to be watched.
 */
export async function openGround(world: CampaignWorld, campaign: Campaign, territory: number, kind: GroundKind, onProgress?: (p: number) => void): Promise<OpenedGround> {
  const plan = groundPlanFor(world, campaign, territory, kind);
  const place = kind === "capital" ? campaign.empire.identity.capitalName : world.territories[territory]!.name;
  if (kind === "watch") {
    const session = new GameSession(plan.setup);
    return { territory, kind, place, plan, session, driver: watchDriver(session) };
  }
  const res = await fetch(settlementUrl(campaign, territory, kind), { headers: { "x-campaign-token": campaign.token } });
  const body = (await res.json()) as { ok: boolean; save?: unknown; reason?: string };
  if (!body.ok) throw new Error(body.reason ?? "the settlement could not be loaded");
  // A settlement saved under older rules is raised anew under the current ones.
  const current = !!body.save && stableJson((body.save as { setup: unknown }).setup) === stableJson(plan.setup);
  if (body.save && !current) useGameUi.getState().notify(`${place} was raised anew: the campaign's rules have changed since it was last saved`, "info");
  const session = current ? (await restore(body.save, (p) => onProgress?.(p))).session : new GameSession(plan.setup);
  // Peoples who joined the empire since this land was first raised build and train here too.
  for (const civ of campaign.empire.realm?.cultures ?? []) {
    if (!session.players[0]!.cultures.includes(civ)) session.execute({ type: "adopt-culture", player: 0, civ });
  }
  return { territory, kind, place, plan, session, driver: localDriver(session) };
}

/** Saves an opened ground of the empire on the game server (watched lands are not saved). */
export async function saveGround(campaign: Campaign, g: OpenedGround): Promise<{ ok: boolean; reason?: string; summary?: SettlementSummary }> {
  if (g.kind === "watch") return { ok: true };
  try {
    const res = await fetch(settlementUrl(campaign, g.territory, g.kind), {
      method: "PUT",
      headers: { "content-type": "application/json", "x-campaign-token": campaign.token },
      body: JSON.stringify(createSave(g.session, { name: g.place, player: 0, savedAt: Date.now() })),
    });
    const body = (await res.json()) as { ok: boolean; reason?: string; capital?: SettlementSummary };
    return { ok: body.ok, reason: body.reason, summary: body.capital };
  } catch {
    return { ok: false, reason: "the game server is not reachable" };
  }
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
  prepared,
  overlayRenderer,
}: {
  world: CampaignWorld;
  campaign: Campaign;
  territory: number;
  kind: GroundKind;
  onExit: () => void;
  onSaved: (territory: number, summary: SettlementSummary) => void;
  /** Already opened (the globe set it into its surface): play it as it is. */
  prepared?: OpenedGround;
  /** Played on the globe itself: the game view overlays the globe's renderer. */
  overlayRenderer?: GameViewProps["overlayRenderer"];
}) {
  // Fixed for the life of this screen (the game view must not restart when React re-renders).
  const [opened, setOpened] = useState<OpenedGround | null>(prepared ?? null);
  const session = opened?.session ?? null;
  const driver = opened && opened.kind === "watch" ? opened.driver : undefined;
  const [status, setStatus] = useState<Status>(prepared ? { state: "ready" } : { state: "loading", progress: 0 });
  const [saved, setSaved] = useState<{ at: number; ok: boolean; reason?: string } | null>(null);
  const savingRef = useRef(false);
  const played = kind !== "watch";
  const plan = opened?.plan ?? groundPlanFor(world, campaign, territory, kind);
  const [names] = useState<Record<number, string>>(() => (plan.threat ? { 1: plan.threat.name } : ({} as Record<number, string>)));
  const place = kind === "capital" ? campaign.empire.identity.capitalName : world.territories[territory]!.name;

  useEffect(() => {
    if (prepared) return;
    let live = true;
    openGround(world, campaign, territory, kind, (p) => live && setStatus({ state: "loading", progress: p }))
      .then((g) => {
        if (!live) return;
        setOpened(g);
        setStatus({ state: "ready" });
      })
      .catch((e: unknown) => live && setStatus({ state: "error", reason: e instanceof Error ? e.message : String(e) }));
    return () => {
      live = false;
    };
    // Reload only when the place changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [campaign.id, territory, kind]);

  const save = useCallback(async () => {
    if (!opened || !played || savingRef.current) return;
    savingRef.current = true;
    const r = await saveGround(campaign, opened);
    savingRef.current = false;
    setSaved({ at: Date.now(), ok: r.ok, reason: r.reason });
    if (r.ok && r.summary) onSaved(territory, r.summary);
    if (!r.ok) useGameUi.getState().notify(`${place} could not be saved: ${r.reason}`, "bad");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened]);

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
        arriving={!overlayRenderer}
        overlayRenderer={overlayRenderer}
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
