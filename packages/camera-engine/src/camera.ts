/**
 * Strict top-down orthographic camera. No rotation and no perspective: a uniform scale (pixels per
 * tile) plus a centre in tile coordinates. All math is pure so it can be tested and shared with a
 * future server-side replay viewer.
 */
export type CameraState = {
  /** View centre in tile coordinates. */
  cx: number;
  cy: number;
  /** Pixels per tile. */
  zoom: number;
  /** Viewport size in CSS pixels. */
  viewW: number;
  viewH: number;
  /** Map size in tiles. */
  mapW: number;
  mapH: number;
};

export const MIN_ZOOM = 4;
export const MAX_ZOOM = 64;
/** Tiles of empty space allowed beyond the map edge. */
export const EDGE_MARGIN = 4;

export function createCamera(mapW: number, mapH: number, viewW: number, viewH: number, zoom = 24): CameraState {
  return clampCamera({ cx: mapW / 2, cy: mapH / 2, zoom, viewW, viewH, mapW, mapH });
}

export function clampCamera(c: CameraState): CameraState {
  const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, c.zoom));
  const halfW = c.viewW / zoom / 2;
  const halfH = c.viewH / zoom / 2;
  const clampAxis = (v: number, half: number, size: number) => {
    const lo = half - EDGE_MARGIN;
    const hi = size - half + EDGE_MARGIN;
    return lo > hi ? size / 2 : Math.min(hi, Math.max(lo, v));
  };
  return { ...c, zoom, cx: clampAxis(c.cx, halfW, c.mapW), cy: clampAxis(c.cy, halfH, c.mapH) };
}

export function screenToWorld(c: CameraState, sx: number, sy: number) {
  return { x: c.cx + (sx - c.viewW / 2) / c.zoom, y: c.cy + (sy - c.viewH / 2) / c.zoom };
}

export function worldToScreen(c: CameraState, wx: number, wy: number) {
  return { x: (wx - c.cx) * c.zoom + c.viewW / 2, y: (wy - c.cy) * c.zoom + c.viewH / 2 };
}

/** Zoom by `factor` keeping the world point under the screen position fixed (cursor zoom). */
export function zoomAt(c: CameraState, sx: number, sy: number, factor: number): CameraState {
  const before = screenToWorld(c, sx, sy);
  const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, c.zoom * factor));
  const next = { ...c, zoom };
  const after = screenToWorld(next, sx, sy);
  return clampCamera({ ...next, cx: next.cx + before.x - after.x, cy: next.cy + before.y - after.y });
}

/** Pan by a screen-space drag delta (content follows the pointer). */
export function panByScreen(c: CameraState, dx: number, dy: number): CameraState {
  return clampCamera({ ...c, cx: c.cx - dx / c.zoom, cy: c.cy - dy / c.zoom });
}

/**
 * Keyboard / edge-scroll movement: `dir` components in −1…1, `speed` in screen pixels per second,
 * so perceived speed is the same at every zoom level.
 */
export function moveBy(c: CameraState, dirX: number, dirY: number, speed: number, dtMs: number): CameraState {
  const len = Math.hypot(dirX, dirY);
  if (len === 0) return c;
  const d = (speed * dtMs) / 1000 / c.zoom / Math.max(1, len);
  return clampCamera({ ...c, cx: c.cx + dirX * d, cy: c.cy + dirY * d });
}

export function centerOn(c: CameraState, x: number, y: number): CameraState {
  return clampCamera({ ...c, cx: x, cy: y });
}

export function resize(c: CameraState, viewW: number, viewH: number): CameraState {
  return clampCamera({ ...c, viewW, viewH });
}

/** Visible tile rectangle, expanded by `pad` tiles, clipped to the map. */
export function visibleTiles(c: CameraState, pad = 1) {
  const tl = screenToWorld(c, 0, 0);
  const br = screenToWorld(c, c.viewW, c.viewH);
  return {
    x0: Math.max(0, Math.floor(tl.x) - pad),
    y0: Math.max(0, Math.floor(tl.y) - pad),
    x1: Math.min(c.mapW - 1, Math.ceil(br.x) + pad),
    y1: Math.min(c.mapH - 1, Math.ceil(br.y) + pad),
  };
}

/** Direction for edge scrolling when the pointer is within `edge` px of the viewport border. */
export function edgeScrollDir(c: CameraState, px: number, py: number, edge = 14) {
  if (px < 0 || py < 0 || px > c.viewW || py > c.viewH) return { x: 0, y: 0 };
  return {
    x: px < edge ? -1 : px > c.viewW - edge ? 1 : 0,
    y: py < edge ? -1 : py > c.viewH - edge ? 1 : 0,
  };
}
