"use client";

import { useEffect, useRef, useState } from "react";
import { resources as resourceDefs } from "@aetheryon/game-config";
import type { GameRenderer } from "@aetheryon/rendering-engine";
import type { GameSession } from "@aetheryon/simulation";
import { Minimap } from "./Minimap";
import { useGameUi, type TileInfo } from "./store";

const SHOWN_RESOURCES = ["gold", "wood", "stone", "food", "iron", "mana", "crystals"] as const;

function Panel({ title, children, className = "" }: { title: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={`frame pointer-events-auto bg-stone-900/90 p-3 backdrop-blur ${className}`} aria-label={title}>
      <h2 className="mb-2 font-display text-[11px] tracking-[0.25em] text-bronze uppercase">{title}</h2>
      {children}
    </section>
  );
}

function TileDetails({ t }: { t: TileInfo }) {
  const rows: [string, string][] = [
    ["Tile", `${t.x}, ${t.y}`],
    ["Movement", t.moveCost === null ? "Impassable" : `×${t.moveCost.toFixed(1)}`],
    ["Buildable", t.buildable ? "Yes" : "No"],
    ["Elevation", `${t.elevation} m`],
    ["Fertility", `${t.fertility}`],
    ["Water", `${t.water}`],
    ["Magic", `${t.magic}`],
    ["Defence", `${t.defenseBonus > 0 ? "+" : ""}${t.defenseBonus}%`],
    ["Vision", `${t.visionModifier > 0 ? "+" : ""}${t.visionModifier}`],
    ["Hazard", t.hazard === "none" ? "None" : t.hazard],
    ["Deposit", t.deposit ? `${t.deposit.name} (${t.deposit.amount})` : "None"],
    ["Owner", t.owner < 0 ? "Unclaimed" : t.owner === 0 ? "You" : `Rival ${t.owner}`],
  ];
  return (
    <>
      <p className="font-display text-lg text-gold-bright">{t.terrain}</p>
      <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 text-sm">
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

export function GameView({ session, onExit }: { session: GameSession; onExit: () => void }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<GameRenderer | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { hover, inspected, selection, cameraSpeed, edgeScroll, set } = useGameUi();
  const player = session.players[0]!;
  const pop = session.population(0);

  useEffect(() => {
    let cancelled = false;
    let renderer: GameRenderer | null = null;
    const describeTile = (t: { x: number; y: number } | null) => (t ? (session.map.describe(t.x, t.y) as TileInfo) : null);
    (async () => {
      try {
        // Pixi touches window/WebGL, so it is loaded only in the browser.
        const { GameRenderer } = await import("@aetheryon/rendering-engine");
        if (cancelled || !hostRef.current) return;
        const ui = useGameUi.getState();
        renderer = new GameRenderer(
          session,
          { cameraSpeed: ui.cameraSpeed, edgeScroll: ui.edgeScroll },
          {
            onHover: (t) => useGameUi.getState().set({ hover: describeTile(t) }),
            onSelect: (e, t) =>
              useGameUi.getState().set({
                selection: e === null ? null : session.describe(e),
                inspected: e === null ? describeTile(t) : null,
              }),
            onCamera: (camera) => useGameUi.getState().set({ camera }),
          },
        );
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
    return () => {
      cancelled = true;
      renderer?.destroy();
      rendererRef.current = null;
      useGameUi.getState().set({ hover: null, inspected: null, selection: null, camera: null });
    };
  }, [session]);

  useEffect(() => {
    rendererRef.current?.updateSettings({ cameraSpeed, edgeScroll });
  }, [cameraSpeed, edgeScroll]);

  const resName = (id: string) => resourceDefs.find((r) => r.id === id)?.name ?? id;
  const tile = hover ?? inspected;

  return (
    <div className="fixed inset-0 z-50 overflow-hidden bg-stone-950 text-parchment">
      <div ref={hostRef} className="absolute inset-0" />
      {error && (
        <p role="alert" className="absolute inset-x-0 top-1/2 text-center text-ember">
          Could not start the renderer: {error}
        </p>
      )}

      {/* Top resource bar */}
      <header className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-2 p-2">
        <div className="frame pointer-events-auto flex flex-wrap items-center gap-x-4 gap-y-1 bg-stone-900/90 px-4 py-2 text-sm backdrop-blur">
          {SHOWN_RESOURCES.map((id) => (
            <span key={id} title={resName(id)}>
              <span className="font-display text-[10px] tracking-widest text-bronze uppercase">{resName(id)}</span>{" "}
              <strong className="tabular-nums">{player.resources[id] ?? 0}</strong>
            </span>
          ))}
          <span title="Population in use / capacity">
            <span className="font-display text-[10px] tracking-widest text-bronze uppercase">Population</span>{" "}
            <strong className="tabular-nums">
              {pop.used}/{pop.capacity}
            </strong>
          </span>
          <span title={resName(player.civ.racialResource)}>
            <span className="font-display text-[10px] tracking-widest text-gold uppercase">{resName(player.civ.racialResource)}</span>{" "}
            <strong className="tabular-nums">{player.resources[player.civ.racialResource] ?? 0}</strong>
          </span>
        </div>
        <button
          type="button"
          onClick={onExit}
          className="frame frame-link pointer-events-auto bg-stone-900/90 px-3 py-2 font-display text-xs tracking-widest text-parchment"
        >
          NEW GAME
        </button>
      </header>

      {/* Left: tile under cursor / inspected tile */}
      <div className="pointer-events-none absolute top-16 left-2 w-60">
        <Panel title={hover ? "Terrain" : "Inspected tile"}>
          {tile ? <TileDetails t={tile} /> : <p className="text-sm text-parchment-dim">Hover over the map to inspect terrain.</p>}
        </Panel>
      </div>

      {/* Right: camera controls */}
      <div className="pointer-events-none absolute top-16 right-2 w-56 space-y-2">
        <Panel title="Camera">
          <div className="grid grid-cols-2 gap-1.5 font-display text-[11px] tracking-widest">
            <button type="button" disabled={!ready} onClick={() => rendererRef.current?.jumpToCapital()} className="frame frame-link px-2 py-1.5 disabled:opacity-40">
              CAPITAL (H)
            </button>
            <button
              type="button"
              disabled={!ready || !selection}
              onClick={() => rendererRef.current?.focusSelected()}
              className="frame frame-link px-2 py-1.5 disabled:opacity-40"
            >
              FOCUS (F)
            </button>
            <button type="button" disabled={!ready} onClick={() => rendererRef.current?.zoomBy(1.25)} className="frame frame-link px-2 py-1.5 disabled:opacity-40" aria-label="Zoom in">
              ZOOM +
            </button>
            <button type="button" disabled={!ready} onClick={() => rendererRef.current?.zoomBy(0.8)} className="frame frame-link px-2 py-1.5 disabled:opacity-40" aria-label="Zoom out">
              ZOOM −
            </button>
          </div>
          <label className="mt-3 block text-sm">
            <span className="text-parchment-dim">Scroll speed</span>
            <input
              type="range"
              min={300}
              max={2400}
              step={100}
              value={cameraSpeed}
              onChange={(e) => set({ cameraSpeed: Number(e.target.value) })}
              className="w-full accent-[#c9a227]"
            />
          </label>
          <label className="mt-1 flex items-center gap-2 text-sm">
            <input type="checkbox" checked={edgeScroll} onChange={(e) => set({ edgeScroll: e.target.checked })} className="accent-[#c9a227]" />
            Edge scrolling
          </label>
          <p className="mt-2 text-xs leading-relaxed text-parchment-dim">
            WASD / arrows pan · wheel or pinch zooms · middle-drag or Space+drag pans · click selects
          </p>
        </Panel>
      </div>

      {/* Bottom: selection + minimap */}
      <div className="pointer-events-none absolute inset-x-2 bottom-2 flex items-end justify-between gap-2">
        <Panel title="Selection" className="max-w-xl flex-1">
          {selection ? (
            <div>
              <p className="font-display text-lg text-gold-bright">{selection.name}</p>
              <p className="text-sm text-parchment-dim">{selection.description}</p>
              <p className="mt-1 text-sm">
                {selection.player === 0 ? "Yours" : `Rival kingdom ${selection.player}`} · {selection.category} · vision {selection.vision} tiles
                {selection.health && (
                  <>
                    {" "}
                    · health {selection.health.current}/{selection.health.max}
                  </>
                )}
              </p>
              <p className="mt-1 text-xs text-parchment-dim">
                Commands arrive with construction (Phase 2) and the military (Phase 4).
              </p>
            </div>
          ) : (
            <p className="text-sm text-parchment-dim">Click your Town Hall, a worker or a scout to select it.</p>
          )}
        </Panel>
        <Panel title="Minimap" className="w-52 shrink-0">
          <Minimap session={session} onNavigate={(x, y) => rendererRef.current?.centerOn(x, y)} />
        </Panel>
      </div>
    </div>
  );
}
