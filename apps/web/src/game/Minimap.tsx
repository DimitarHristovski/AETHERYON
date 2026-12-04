"use client";

import { useEffect, useRef } from "react";
import { Footprint, Ownership } from "@aetheryon/game-engine";
import { minimapPixels } from "@aetheryon/rendering-engine/minimap";
import { PLAYER_COLORS } from "@aetheryon/rendering-engine/palette";
import type { GameSession } from "@aetheryon/simulation";
import { useGameUi } from "./store";

const SIZE = 200;
const hex = (c: number) => `#${c.toString(16).padStart(6, "0")}`;

/** Terrain image is rendered once; the viewport rectangle and buildings redraw on camera change. */
export function Minimap({
  session,
  mapVersion,
  onNavigate,
}: {
  session: GameSession;
  /** Changes when terrain or deposits change, so the terrain image is redrawn. */
  mapVersion: number;
  onNavigate: (x: number, y: number) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const terrainRef = useRef<HTMLCanvasElement | null>(null);
  const camera = useGameUi((s) => s.camera);
  const map = session.map;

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
    const s = SIZE / Math.max(map.width, map.height);
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, SIZE, SIZE);
    ctx.drawImage(terrainRef.current, 0, 0, map.width * s, map.height * s);
    const w = session.world;
    for (const e of w.query(Footprint, Ownership)) {
      const f = w.get(e, Footprint)!;
      ctx.fillStyle = hex(PLAYER_COLORS[w.get(e, Ownership)!.player % PLAYER_COLORS.length]!);
      ctx.fillRect(f.x * s - 1, f.y * s - 1, f.w * s + 2, f.h * s + 2);
      ctx.strokeStyle = "#f2efe6";
      ctx.strokeRect(f.x * s - 1, f.y * s - 1, f.w * s + 2, f.h * s + 2);
    }
    if (camera) {
      const vw = (camera.viewW / camera.zoom) * s;
      const vh = (camera.viewH / camera.zoom) * s;
      ctx.strokeStyle = "#ecc94b";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(camera.cx * s - vw / 2, camera.cy * s - vh / 2, vw, vh);
    }
  }, [camera, map, session, mapVersion]);

  const navigate = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const s = SIZE / Math.max(map.width, map.height);
    onNavigate(((e.clientX - rect.left) * (SIZE / rect.width)) / s, ((e.clientY - rect.top) * (SIZE / rect.height)) / s);
  };

  return (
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
  );
}
