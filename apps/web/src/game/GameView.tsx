"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Ownership } from "@aetheryon/game-engine";
import type { CommandMode, Formation, GameRenderer, GameRenderer3D, PlacementMode, RendererCallbacks, RendererSettings, SimulationDriver } from "@aetheryon/rendering-engine";
import {
  ageName,
  nextAgeStatus,
  rulerLabel,
  seasonAt,
  spellStatus,
  storageLimit,
  ticksToNextSeason,
  workforce,
  type Command,
  type GameEvent,
  type GameSession,
} from "@aetheryon/simulation";
import { ChronicleModal } from "./ChronicleModal";
import { MagicPanel } from "./MagicPanel";
import { DiplomacyScreen, KingdomScreen, politicsSnapshot } from "./Statecraft";
import { EconomyPanel } from "./EconomyPanel";
import { BuildMenu } from "./BuildMenu";
import type { LandMap } from "@aetheryon/rendering-engine/planet3d";
import { Minimap } from "./Minimap";
import { SelectionPanel } from "./SelectionPanel";
import { useGameUi, type TileInfo } from "./store";
import { actionButton, Panel, resName } from "./ui";

const SHOWN_RESOURCES = ["gold", "wood", "stone", "food", "iron", "mana", "crystals"] as const;

function TileDetails({ t, me }: { t: TileInfo; me: number }) {
  const rows: [string, string][] = [
    ["Tile", `${t.x}, ${t.y}`],
    ["Movement", t.moveCost === null ? "Impassable" : `×${t.moveCost.toFixed(1)}`],
    ["Buildable", t.buildable ? "Yes" : "No"],
    ["Elevation", `${t.elevation} m`],
    ["Fertility", `${t.fertility}`],
    ["Water", `${t.water}`],
    ["Magic", `${t.magic}`],
    ["Defence", `${t.defenseBonus > 0 ? "+" : ""}${t.defenseBonus}%`],
    ["Deposit", t.deposit ? `${t.deposit.name} (${t.deposit.amount})` : "None"],
    ["Owner", t.owner < 0 ? "Unclaimed" : t.owner === me ? "You" : `Kingdom ${t.owner + 1}`],
  ];
  return (
    <>
      <p className="font-display text-base text-gold-bright">{t.terrain}</p>
      <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 text-xs">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-parchment-dim">{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}

const ordinal = (n: number) => ["first", "second", "third", "fourth", "fifth", "sixth"][n - 1] ?? `${n}th`;

/** "you" for the local player, otherwise the ruler's name and house. */
type Namer = (player: number) => string;

function eventText(e: GameEvent, name: Namer = (i) => `kingdom ${i}`): { text: string; tone: "info" | "good" | "bad" } | null {
  switch (e.type) {
    case "construction-complete":
      return { text: `${e.name} completed`, tone: "good" };
    case "upgrade-complete":
      return { text: `${e.name} upgraded to tier ${e.tier}`, tone: "good" };
    case "repair-complete":
      return { text: `${e.name} repaired`, tone: "good" };
    case "repair-stalled":
      return { text: `Repair of ${e.name} paused: not enough ${resName(e.missing).toLowerCase()}`, tone: "bad" };
    case "unreachable":
      return { text: "A worker could not find a path", tone: "bad" };
    case "storage-full":
      return { text: `Storage full for ${resName(e.resource).toLowerCase()}: build or upgrade a Storehouse`, tone: "bad" };
    case "no-drop-off":
      return { text: `No drop-off accepts ${resName(e.resource).toLowerCase()}`, tone: "bad" };
    case "harvest":
      return { text: `${e.crop} harvested: ${e.amount} food`, tone: "good" };
    case "blight":
      return { text: `Blight struck the ${e.crop}: half the yield is lost`, tone: "bad" };
    case "unit-trained":
      return { text: `${e.name} ready`, tone: "good" };
    case "housing-needed":
      return { text: "Training paused: build more houses", tone: "bad" };
    case "newcomer":
      return { text: "A family has settled in your town", tone: "good" };
    case "inhabitant-left":
      return { text: "Hunger drove an inhabitant away", tone: "bad" };
    case "unit-killed":
      return { text: `${e.name} has fallen`, tone: "bad" };
    case "building-destroyed":
      return { text: `${e.name} destroyed`, tone: "bad" };
    case "capital-under-siege":
      return { text: "The Town Hall is under siege!", tone: "bad" };
    case "raid":
      return { text: `Raiders approach! Wave ${e.wave}: ${e.size} soldiers`, tone: "bad" };
    case "tower-no-ammo":
      return { text: `A tower is out of ${resName(e.resource).toLowerCase()} for arrows`, tone: "bad" };
    case "settlement-captured":
      return { text: e.cause === "rebellion" ? `${e.name} rose up and returned to you` : `You captured a ${e.name}!`, tone: "good" };
    case "settlement-integrated":
      return { text: `The occupied ${e.name} now accepts your rule`, tone: "good" };
    case "rebellion":
      return { text: `Rebellion! The occupied ${e.name} has thrown off your rule`, tone: "bad" };
    case "ai-attack":
      return { text: `A hostile army of ${e.size} marches on your town!`, tone: "bad" };
    case "player-defeated":
      return { text: "Your last settlement has fallen", tone: "bad" };
    case "victory":
      return { text: "Victory! Every rival kingdom has fallen", tone: "good" };
    case "age-started":
      return { text: `The realm begins its advance into the ${e.name} age`, tone: "info" };
    case "age-reached":
      return { text: `The ${e.name} age has dawned!`, tone: "good" };
    case "research-complete":
      return { text: `Research complete: ${e.name}`, tone: "good" };
    case "creature-slain":
      return { text: `Your people slew a ${e.name}`, tone: "info" };
    case "war-declared":
      return { text: `War! ${name(e.player)} declares war on ${name(e.target)}${e.broken.length ? ` (breaking a ${e.broken.join(" and ")})` : ""}`, tone: "bad" };
    case "peace-made":
      return { text: `Peace between ${name(e.player)} and ${name(e.target)}`, tone: "good" };
    case "treaty-signed":
      return { text: `Treaty signed: ${e.proposal.replace("-", " ")} between ${name(e.player)} and ${name(e.target)}`, tone: "good" };
    case "proposal":
      return { text: "An envoy has arrived — open Diplomacy", tone: "info" };
    case "proposal-expired":
      return { text: "An envoy left without an answer", tone: "info" };
    case "vassal-tribute":
      return { text: `Tribute paid: ${Object.entries(e.amount).map(([k, v]) => `${v} ${k}`).join(", ")}`, tone: "info" };
    case "independence":
      return { text: `${name(e.player)} has thrown off its overlord!`, tone: "bad" };
    case "invasion-warning":
      return { text: `${name(e.attacker)} is coming from the ${e.from}: ${e.size} soldiers, here in ${e.inSeconds}s`, tone: "bad" };
    case "invasion":
      return { text: `${name(e.attacker)} has crossed the ${e.from}ern edge: ${e.size} soldiers march on the capital!`, tone: "bad" };
    case "invasion-repelled":
      return { text: `The ${ordinal(e.wave)} assault of ${name(e.attacker)} is repelled`, tone: "good" };
    case "trap-sprung":
      return { text: `A ${e.name} caught ${e.victim}`, tone: "good" };
    case "sacred-slain":
      return { text: `The ${e.name} was sacred: the realm loses ${e.lost} ${resName(e.resource).toLowerCase()} in shame`, tone: "bad" };
    default:
      return null;
  }
}

export type GameViewProps = {
  session: GameSession;
  onExit: () => void;
  /** Local player index (multiplayer seat). */
  me?: number;
  /** How commands and time reach the simulation; defaults to single player (local clock). */
  driver?: SimulationDriver;
  /** Human players' names in multiplayer, by player index. */
  names?: Record<number, string>;
  /** Extra header content (connection status in multiplayer). */
  status?: ReactNode;
  /** Extra controls in the top bar (save / load in single player). */
  menu?: ReactNode;
  exitLabel?: string;
  /** A discovery happened that the game server can narrate (single player asks it; multiplayer is told). */
  onDiscovery?: (d: { kind: "sanctuary" | "presence"; site: number }) => void;
  /** Watching a land the player does not rule: no build, economy, magic or court controls. */
  watch?: boolean;
  /** Zooming out past the farthest view (the campaign rises back to the planet). */
  onZoomOutLimit?: () => void;
  /** Arriving from the planet above: the view swoops down from the sky. */
  arriving?: boolean;
  /**
   * Draw with a renderer someone else owns (the campaign's globe, landed on its ground): the game
   * view is then a transparent overlay of controls over it.
   */
  overlayRenderer?: (callbacks: RendererCallbacks, settings: RendererSettings) => OverlayRenderer | null;
};

/** What the game view needs of a renderer it does not create. */
export type OverlayRenderer = {
  mount(host: HTMLElement): Promise<void>;
  destroy(): void;
  updateSettings(s: Partial<RendererSettings>): void;
  centerOn(x: number, y: number): void;
  focusSelected(): boolean;
  jumpToCapital(): void;
  zoomBy(factor: number): void;
  getSelection(): number[];
  setPlacement(mode: PlacementMode | null): void;
  setCommandMode(mode: CommandMode | null): void;
  orderSelected(order: "hold" | "stop" | "retreat"): void;
  setFormation(f: Formation): void;
  /** The land around the town, for the minimap (on the globe). */
  landMap?(span: number): LandMap;
};

const NO_NAMES: Record<number, string> = {};

export function GameView({ session, onExit, me = 0, driver, names = NO_NAMES, status, menu, exitLabel = "NEW GAME", onDiscovery, watch = false, onZoomOutLimit, arriving = false, overlayRenderer }: GameViewProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<GameRenderer | GameRenderer3D | OverlayRenderer | null>(null);
  const overlayRef = useRef(overlayRenderer);
  // The land around the town for the minimap, when the game is played on the globe.
  const landOf = useCallback((span: number) => {
    const r = rendererRef.current as OverlayRenderer | null;
    return r?.landMap?.(span) ?? null;
  }, []);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dismissedOutcome, setDismissedOutcome] = useState(false);
  const [screen, setScreen] = useState<"diplomacy" | "kingdom" | null>(null);
  const { hover, inspected, cameraSpeed, edgeScroll, view3d, economy, notices, selection, set, notify, chronicle } = useGameUi();
  const player = session.players[me]!;

  useEffect(() => {
    useGameUi.getState().set({ me, names });
  }, [me, names]);

  // Kept in refs so a new callback never restarts the renderer.
  const discoveryRef = useRef(onDiscovery);
  useEffect(() => {
    discoveryRef.current = onDiscovery;
  }, [onDiscovery]);
  const riseRef = useRef(onZoomOutLimit);
  useEffect(() => {
    riseRef.current = onZoomOutLimit;
  }, [onZoomOutLimit]);

  const describeTile = useCallback((t: { x: number; y: number } | null) => (t ? (session.map.describe(t.x, t.y) as TileInfo) : null), [session]);

  /** Re-reads selection details and the economy (progress bars, resource counts). */
  const refresh = useCallback(() => {
    const ui = useGameUi.getState();
    const r = rendererRef.current;
    const ids = r ? r.getSelection() : ui.selection.map((s) => s.entity);
    ui.set({
      selection: ids.map((e) => session.describe(e)).filter((d): d is NonNullable<typeof d> => d !== null),
      economy: (() => {
        const p = session.players[me]!;
        let foodPerMinute = 0;
        for (const e of session.world.query()) {
          if (session.world.get(e, Ownership)?.player === me) foodPerMinute += session.unitDef(e)?.foodPerMinute ?? 0;
        }
        return {
          resources: { ...p.resources },
          population: session.population(me),
          storage: storageLimit(session, me),
          season: seasonAt(session),
          secondsToNextSeason: Math.ceil(ticksToNextSeason(session) / session.ticksPerSecond),
          workforce: workforce(session, me),
          foodPerMinute,
          starving: p.economy.starvingTicks > 0,
          autoAssign: p.economy.autoAssign,
          priorities: { ...p.economy.priorities },
          mapVersion: session.mapVersion,
          outcome: session.winner === me ? ("victory" as const) : p.defeated ? ("defeat" as const) : null,
          age: { level: p.age, name: ageName(p.civ, p.age) },
          nextAge: nextAgeStatus(session, me),
          spells: spellStatus(session, me),
          politics: politicsSnapshot(session, me, names),
        };
      })(),
    });
    const name: Namer = (i) => (i === me ? "you" : (names[i] ?? (session.players[i] ? rulerLabel(session.players[i]!) : `kingdom ${i + 1}`)));
    for (const e of session.drainEvents()) {
      if (e.type === "sanctuary-found") {
        if (e.player === me) {
          ui.notify(`Your people reached an ancient sanctuary: ${e.boon}`, "good");
          discoveryRef.current?.({ kind: "sanctuary", site: e.site });
        } else ui.notify(`${name(e.player)} reached an ancient sanctuary`, "info");
        continue;
      }
      if (e.type === "stillness") {
        if (e.player !== me) continue;
        ui.notify(e.witness ? "A stillness has fallen over the sanctuary your people reached" : "Word comes of a stillness at an ancient sanctuary", "info");
        if (e.witness) discoveryRef.current?.({ kind: "presence", site: e.site });
        continue;
      }
      // Acts you took yourself are already confirmed by the command result.
      if ((e.type === "war-declared" || e.type === "treaty-signed") && e.player === me) continue;
      if (e.type === "unit-killed" && e.player !== me) {
        ui.notify(`Enemy ${e.name} slain`, "good");
        continue;
      }
      if (e.type === "settlement-captured" && e.from === me) {
        ui.notify(`Your ${e.name} has been captured!`, "bad");
        continue;
      }
      if (e.type === "player-defeated" && e.player !== me) {
        ui.notify(`${name(e.player)} has fallen`, "good");
        continue;
      }
      // Wars and treaties anywhere in the world are news.
      if ((e.type === "war-declared" || e.type === "peace-made" || e.type === "treaty-signed" || e.type === "independence") && e.player !== me) {
        const msg = eventText(e, name);
        if (msg) ui.notify(msg.text, msg.tone);
        continue;
      }
      if (e.player !== me) continue;
      const msg = eventText(e, name);
      if (msg) ui.notify(msg.text, msg.tone);
    }
    const now = Date.now();
    if (ui.notices.some((n) => now - n.at > 6000)) ui.set({ notices: useGameUi.getState().notices.filter((n) => now - n.at <= 6000) });
  }, [session, me, names]);

  const run = useCallback(
    (c: Command, success: string) => {
      // Orders always act for the local player, whatever the panel filled in.
      const command = { ...c, player: me } as Command;
      const r = driver ? driver.submit(command) : session.execute(command);
      if (r.ok && r.message) notify(r.message, r.accepted === false ? "bad" : r.accepted ? "good" : "info");
      else if (!r.ok || success) notify(r.ok ? success : r.reason, r.ok ? "info" : "bad");
      refresh();
    },
    [session, driver, me, notify, refresh],
  );

  useEffect(() => {
    let cancelled = false;
    let renderer: GameRenderer | GameRenderer3D | OverlayRenderer | null = null;
    (async () => {
      try {
        const ui = useGameUi.getState();
        const settings = { cameraSpeed: ui.cameraSpeed, edgeScroll: ui.edgeScroll, ...(arriving ? { arrival: "descend" as const } : {}) };
        const callbacks: RendererCallbacks = {
            onHover: (t) => useGameUi.getState().set({ hover: describeTile(t) }),
            onSelect: (entities, t) => {
              useGameUi.getState().set({ inspected: entities.length === 0 ? describeTile(t) : null });
              refresh();
            },
            onCamera: (camera) => useGameUi.getState().set({ camera }),
            onPlacement: (mode, check) =>
              useGameUi.getState().set({
                placement: mode ? { building: mode.building, rotated: mode.rotated, civ: mode.civ, ok: check ? check.ok : null, reasons: check?.reasons ?? [] } : null,
              }),
            onCommand: (ok, message) => {
              useGameUi.getState().notify(message, ok ? "info" : "bad");
              refresh();
            },
            onCommandMode: (mode) => useGameUi.getState().set({ commandMode: mode }),
            onZoomOutLimit: () => riseRef.current?.(),
        };
        if (overlayRef.current) renderer = overlayRef.current(callbacks, settings);
        else {
          // Pixi and three.js touch window/WebGL, so they are loaded only in the browser.
          const { GameRenderer, GameRenderer3D } = await import("@aetheryon/rendering-engine");
          if (cancelled || !hostRef.current) return;
          const Renderer = ui.view3d ? GameRenderer3D : GameRenderer;
          renderer = new Renderer(session, settings, callbacks, undefined, me, driver);
        }
        if (!renderer || !hostRef.current) return;
        await renderer.mount(hostRef.current);
        if (cancelled) {
          renderer.destroy();
          return;
        }
        rendererRef.current = renderer;
        setReady(true);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    })();
    const poll = window.setInterval(refresh, 200);
    // Development aid: inspect the live simulation from the browser console. Never in production.
    if (process.env.NODE_ENV !== "production") (window as unknown as { __aetheryon?: GameSession }).__aetheryon = session;
    return () => {
      cancelled = true;
      window.clearInterval(poll);
      renderer?.destroy();
      rendererRef.current = null;
      useGameUi.getState().set({ hover: null, inspected: null, selection: [], placement: null, notices: [], economy: null, camera: null, commandMode: null, chronicle: [], chronicleOpen: null });
    };
  }, [session, me, driver, describeTile, refresh, view3d, arriving]);

  useEffect(() => {
    rendererRef.current?.updateSettings({ cameraSpeed, edgeScroll });
  }, [cameraSpeed, edgeScroll]);

  const res = economy?.resources ?? player.resources;
  const pop = economy?.population ?? session.population(me);
  const tile = hover ?? inspected;
  const pickBuilding = (building: string | null, civ?: string) => rendererRef.current?.setPlacement(building ? { building, rotated: false, ...(civ ? { civ } : {}) } : null);

  return (
    <div className={`fixed inset-0 z-50 overflow-hidden text-parchment ${overlayRenderer ? "pointer-events-none" : "bg-stone-950"}`}>
      <div ref={hostRef} className={`absolute inset-0 ${overlayRenderer ? "pointer-events-none" : ""}`} />
      {error && (
        <p role="alert" className="absolute inset-x-0 top-1/2 text-center text-ember">
          Could not start the renderer: {error}
        </p>
      )}

      {economy?.outcome && !dismissedOutcome && (
        <div role="dialog" aria-modal="true" aria-label={economy.outcome === "victory" ? "Victory" : "Defeat"} className="pointer-events-auto absolute inset-0 z-20 flex items-center justify-center bg-stone-950/70">
          <div className="frame max-w-md bg-stone-900 p-8 text-center">
            <p className="font-display text-xs tracking-[0.4em] text-bronze">{economy.outcome === "victory" ? "THE WAR IS WON" : "THE WAR IS LOST"}</p>
            <h2 className="title-gilded mt-2 text-4xl font-bold">{economy.outcome === "victory" ? "Victory" : "Defeat"}</h2>
            <p className="mt-3 text-parchment-dim">
              {economy.outcome === "victory"
                ? "Every rival seat now flies your banner. Hold your conquests until their people accept your rule."
                : "Your last Town Hall has fallen. Recapture it, or let a rebellion restore it, to rise again."}
            </p>
            <div className="mt-6 flex justify-center gap-3">
              <button type="button" onClick={onExit} className={`${actionButton} px-4 py-2 text-gold-bright`}>
                {exitLabel}
              </button>
              <button type="button" onClick={() => setDismissedOutcome(true)} className={`${actionButton} px-4 py-2`}>
                KEEP WATCHING
              </button>
            </div>
          </div>
        </div>
      )}

      <ChronicleModal />
      {screen === "diplomacy" && <DiplomacyScreen run={run} onClose={() => setScreen(null)} />}
      {screen === "kingdom" && <KingdomScreen run={run} kingdom={player.kingdom} onClose={() => setScreen(null)} />}

      {/* Top bar: resources and camera */}
      <header className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-2 p-2">
        <div className="frame pointer-events-auto flex flex-wrap items-center gap-x-4 gap-y-1 bg-stone-900/90 px-4 py-2 text-sm backdrop-blur">
          {SHOWN_RESOURCES.map((id) => {
            const cap = economy?.storage ?? Infinity;
            const amount = res[id] ?? 0;
            return (
              <span key={id} title={Number.isFinite(cap) ? `${resName(id)}: ${amount} of ${cap} storage` : resName(id)}>
                <span className="font-display text-[10px] tracking-widest text-bronze uppercase">{resName(id)}</span>{" "}
                <strong className={`tabular-nums ${Number.isFinite(cap) && amount >= cap ? "text-ember" : ""}`}>{amount}</strong>
              </span>
            );
          })}
          {economy && Number.isFinite(economy.storage) && (
            <span title="Storage limit per resource (Town Hall and Storehouses)" className="text-xs text-parchment-dim">
              storage {economy.storage}
            </span>
          )}
          {economy && (
            <span title="Season (affects crop growth)" className="text-xs capitalize text-parchment-dim">
              {economy.season}
            </span>
          )}
          {economy?.age && (
            <span title="Civilization age" className="font-display text-[11px] tracking-widest text-gold-bright uppercase">
              Age {["I", "II", "III", "IV", "V"][economy.age.level - 1]} · {economy.age.name}
            </span>
          )}
          <span title="Population in use / capacity">
            <span className="font-display text-[10px] tracking-widest text-bronze uppercase">Population</span>{" "}
            <strong className={`tabular-nums ${pop.used >= pop.capacity ? "text-ember" : ""}`}>
              {pop.used}/{pop.capacity}
            </strong>
          </span>
          <span title={resName(player.civ.racialResource)}>
            <span className="font-display text-[10px] tracking-widest text-gold uppercase">{resName(player.civ.racialResource)}</span>{" "}
            <strong className="tabular-nums">{res[player.civ.racialResource] ?? 0}</strong>
          </span>
        </div>
        <div className="pointer-events-auto flex flex-wrap justify-end gap-1.5">
          {status}
          <button type="button" disabled={!ready} onClick={() => rendererRef.current?.jumpToCapital()} className={`${actionButton} bg-stone-900/90`}>
            CAPITAL (C)
          </button>
          <button type="button" disabled={!ready || selection.length === 0} onClick={() => rendererRef.current?.focusSelected()} className={`${actionButton} bg-stone-900/90`}>
            FOCUS (F)
          </button>
          <button type="button" disabled={!ready} onClick={() => rendererRef.current?.zoomBy(1.25)} className={`${actionButton} bg-stone-900/90`} aria-label="Zoom in">
            +
          </button>
          <button type="button" disabled={!ready} onClick={() => rendererRef.current?.zoomBy(0.8)} className={`${actionButton} bg-stone-900/90`} aria-label="Zoom out">
            −
          </button>
          {!watch && (
          <button type="button" onClick={() => setScreen(screen === "diplomacy" ? null : "diplomacy")} className={`${actionButton} relative bg-stone-900/90`}>
            DIPLOMACY
            {(economy?.politics.proposals.length ?? 0) > 0 && (
              <span className="absolute -top-2 -right-2 rounded-full bg-ember px-1.5 text-[10px] text-parchment">{economy!.politics.proposals.length}</span>
            )}
          </button>
          )}
          {!watch && (
            <button type="button" onClick={() => setScreen(screen === "kingdom" ? null : "kingdom")} className={`${actionButton} bg-stone-900/90`}>
              KINGDOM
            </button>
          )}
          {chronicle.length > 0 && (
            <button type="button" onClick={() => set({ chronicleOpen: chronicle.length - 1 })} className={`${actionButton} bg-stone-900/90 text-gold-bright`}>
              CHRONICLE
            </button>
          )}
          <details className="frame relative bg-stone-900/90">
            <summary className="cursor-pointer list-none px-2 py-1.5 font-display text-[11px] tracking-widest">SETTINGS</summary>
            <div className="frame absolute right-0 z-10 mt-1 w-56 bg-stone-900 p-3 text-sm">
              <label className="block">
                <span className="text-parchment-dim">Scroll speed</span>
                <input type="range" min={300} max={2400} step={100} value={cameraSpeed} onChange={(e) => set({ cameraSpeed: Number(e.target.value) })} className="w-full accent-[#c9a227]" />
              </label>
              <label className="mt-1 flex items-center gap-2">
                <input type="checkbox" checked={edgeScroll} onChange={(e) => set({ edgeScroll: e.target.checked })} className="accent-[#c9a227]" />
                Edge scrolling
              </label>
              <label className="mt-1 flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={view3d}
                  onChange={(e) => {
                    localStorage.setItem("aetheryon.view", e.target.checked ? "3d" : "2d");
                    set({ view3d: e.target.checked });
                  }}
                  className="accent-[#c9a227]"
                />
                3D view (middle-drag or Alt+drag turns it, [ and ] rotate)
              </label>
              <p className="mt-2 text-xs leading-relaxed text-parchment-dim">
                WASD / arrows pan · wheel or pinch zooms · middle-drag or Space+drag pans · click or drag-box selects · double-click selects
                all of a kind · Ctrl+1–9 sets a group, 1–9 recalls it · right-click orders · Q attack-move · E patrol · G guard · H hold · X
                stop · Z retreat · C capital · F focus
              </p>
            </div>
          </details>
          {menu}
          <button type="button" onClick={onExit} className={`${actionButton} bg-stone-900/90`}>
            {exitLabel}
          </button>
        </div>
      </header>

      {/* Left: terrain + notifications */}
      <div className="pointer-events-none absolute top-24 left-2 max-h-[calc(100vh-14rem)] w-56 space-y-2 overflow-y-auto sm:top-16">
        {!watch && <EconomyPanel run={run} />}
        {!watch && <MagicPanel onCast={(spell) => rendererRef.current?.setCommandMode(spell ? `cast:${spell}` : null)} />}
        {tile && (
          <Panel title={hover ? "Terrain" : "Inspected tile"}>
            <TileDetails t={tile} me={me} />
          </Panel>
        )}
        <ul aria-live="polite" className="space-y-1">
          {notices.map((n) => (
            <li
              key={n.id}
              className={`frame bg-stone-900/90 px-3 py-1.5 text-sm ${n.tone === "bad" ? "text-ember" : n.tone === "good" ? "text-[#9fe07a]" : "text-parchment"}`}
            >
              {n.text}
            </li>
          ))}
        </ul>
      </div>

      {/* Right: construction menu */}
      <div className="pointer-events-none absolute top-24 right-2 w-60 sm:top-16">
        {!watch && <BuildMenu session={session} onPick={pickBuilding} />}
      </div>

      {/* Bottom: selection + minimap */}
      <div className="pointer-events-none absolute inset-x-2 bottom-2 flex items-end justify-between gap-2">
        <SelectionPanel
          session={session}
          run={run}
          actions={{
            setMode: (m) => rendererRef.current?.setCommandMode(m),
            order: (o) => rendererRef.current?.orderSelected(o),
            setFormation: (f) => {
              set({ formation: f });
              rendererRef.current?.setFormation(f);
            },
          }}
        />
        <Panel title="Minimap" className="w-52 shrink-0">
          <Minimap
            session={session}
            mapVersion={economy?.mapVersion ?? 0}
            onNavigate={(x, y) => rendererRef.current?.centerOn(x, y)}
            land={overlayRenderer ? landOf : undefined}
          />
        </Panel>
      </div>
    </div>
  );
}
