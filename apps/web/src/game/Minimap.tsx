"use client";

import { useEffect, useRef, useState } from "react";
import { Footprint, Ownership } from "@aetheryon/game-engine";
import { minimapPixels } from "@aetheryon/rendering-engine/minimap";
import { PLAYER_COLORS } from "@aetheryon/rendering-engine/palette";
import type { LandMap } from "@aetheryon/rendering-engine/planet3d";
import type { GameSession } from "@aetheryon/simulation";
import { useGameUi } from "./store";

const SIZE = 200;
/** On the globe, how many tiles across the minimap shows: about 12, 49 and 197 km. */
const SPANS = [1024, 4096, 16384];
const hex = (c: number) => `#${c.toString(16).padStart(6, "0")}`;

/**
 * Terrain image is rendered once; the viewport rectangle and buildings redraw on camera change.
 * On the globe (`land`), the minimap shows the land around instead, with the town's map set in it
 * at its place: every part of it can be travelled to with a click.
 */
export function Minimap({
  session,
  mapVersion,
  onNavigate,
  land,
}: {
  session: GameSession;
  /** Changes when terrain or deposits change, so the terrain image is redrawn. */
  mapVersion: number;
  onNavigate: (x: number, y: number) => void;
  /** The land around the town, when it goes on (on the globe). */
  land?: (span: number) => LandMap | null;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const terrainRef = useRef<HTMLCanvasElement | null>(null);
  const landRef = useRef<{ of: LandMap; canvas: HTMLCanvasElement } | null>(null);
  const [zoom, setZoom] = useState(1);
  const camera = useGameUi((s) => s.camera);
  const map = session.map;
  // The frame drawn: the town's map alone, or the stretch of land about the camera.
  const frame = useRef({ x0: 0, y0: 0, span: Math.max(map.width, map.height) });

  useEffect(() => {
    const off = document.createElement("canvas");
    off.width = map.width;
    off.height = map.height;
    off.getContext("2d")!.putImageData(new ImageData(minimapPixels(map) as Uint8ClampedArray<ArrayBuffer>, map.width, map.height), 0, 0);
    terrainRef.current = off;
  }, [map, mapVersion]);

  useEffect(() => {
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx || !terrainRef.current) return;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, SIZE, SIZE);
    const around = land?.(SPANS[zoom]!) ?? null;
    if (around) {
      if (landRef.current?.of !== around) {
        const c = document.createElement("canvas");
        c.width = c.height = around.size;
        c.getContext("2d")!.putImageData(new ImageData(around.pixels as Uint8ClampedArray<ArrayBuffer>, around.size, around.size), 0, 0);
        landRef.current = { of: around, canvas: c };
      }
      frame.current = { x0: around.x0, y0: around.y0, span: around.span };
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(landRef.current.canvas, 0, 0, SIZE, SIZE);
      ctx.imageSmoothingEnabled = false;
    } else frame.current = { x0: 0, y0: 0, span: Math.max(map.width, map.height) };
    const { x0, y0, span } = frame.current;
    const s = SIZE / span;
    const X = (x: number) => (x - x0) * s;
    const Y = (y: number) => (y - y0) * s;
    ctx.drawImage(terrainRef.current, X(0), Y(0), map.width * s, map.height * s);
    if (around) {
      // The town's map, outlined so it can be found from afar.
      ctx.strokeStyle = "#f2efe6";
      ctx.lineWidth = 1;
      ctx.strokeRect(X(0) - 1.5, Y(0) - 1.5, Math.max(3, map.width * s + 3), Math.max(3, map.height * s + 3));
    }
    const w = session.world;
    for (const e of w.query(Footprint, Ownership)) {
      const f = w.get(e, Footprint)!;
      ctx.fillStyle = hex(PLAYER_COLORS[w.get(e, Ownership)!.player % PLAYER_COLORS.length]!);
      ctx.fillRect(X(f.x) - 1, Y(f.y) - 1, f.w * s + 2, f.h * s + 2);
      if (f.w * s < 2) continue;
      ctx.strokeStyle = "#f2efe6";
      ctx.strokeRect(X(f.x) - 1, Y(f.y) - 1, f.w * s + 2, f.h * s + 2);
    }
    if (camera) {
      const vw = Math.max(6, (camera.viewW / camera.zoom) * s);
      const vh = Math.max(6, (camera.viewH / camera.zoom) * s);
      ctx.strokeStyle = "#ecc94b";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(X(camera.cx) - vw / 2, Y(camera.cy) - vh / 2, vw, vh);
    }
  }, [camera, map, session, mapVersion, land, zoom]);

  const navigate = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const { x0, y0, span } = frame.current;
    const s = SIZE / span;
    onNavigate(x0 + ((e.clientX - rect.left) * (SIZE / rect.width)) / s, y0 + ((e.clientY - rect.top) * (SIZE / rect.height)) / s);
  };

  return (
    <div className="relative">
      {land && (
        <div className="absolute right-1 top-1 z-10 flex gap-1">
          <button type="button" aria-label="Minimap: show less land" disabled={zoom === 0} onClick={() => setZoom((z) => Math.max(0, z - 1))} className="h-5 w-5 border border-gold/50 bg-stone-950/80 text-xs leading-none text-parchment disabled:opacity-40">
            +
          </button>
          <button type="button" aria-label="Minimap: show more land" disabled={zoom === SPANS.length - 1} onClick={() => setZoom((z) => Math.min(SPANS.length - 1, z + 1))} className="h-5 w-5 border border-gold/50 bg-stone-950/80 text-xs leading-none text-parchment disabled:opacity-40">
            −
          </button>
        </div>
      )}
      <canvas
        ref={canvasRef}
        width={SIZE}
        height={SIZE}
        aria-label="Minimap: click or drag to move the camera"
        className="block h-auto w-full cursor-crosshair touch-none"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          navigate(e);
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) navigate(e);
        }}
      />
    </div>
  );
}
