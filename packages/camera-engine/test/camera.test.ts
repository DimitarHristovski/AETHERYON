import { describe, expect, it } from "vitest";
import {
  centerOn,
  createCamera,
  EDGE_MARGIN,
  edgeScrollDir,
  MAX_ZOOM,
  MIN_ZOOM,
  moveBy,
  panByScreen,
  screenToWorld,
  visibleTiles,
  worldToScreen,
  zoomAt,
} from "../src/index";

const cam = () => createCamera(128, 128, 1200, 800, 24);

describe("top-down camera", () => {
  it("round-trips screen and world coordinates", () => {
    const c = cam();
    const w = screenToWorld(c, 317, 211);
    const s = worldToScreen(c, w.x, w.y);
    expect(s.x).toBeCloseTo(317);
    expect(s.y).toBeCloseTo(211);
  });

  it("keeps the point under the cursor fixed when zooming", () => {
    const c = centerOn(cam(), 60, 60);
    const before = screenToWorld(c, 900, 300);
    const z = zoomAt(c, 900, 300, 1.5);
    const after = screenToWorld(z, 900, 300);
    expect(after.x).toBeCloseTo(before.x, 5);
    expect(after.y).toBeCloseTo(before.y, 5);
  });

  it("clamps zoom and keeps the view inside the map plus margin", () => {
    expect(zoomAt(cam(), 0, 0, 1000).zoom).toBe(MAX_ZOOM);
    expect(zoomAt(cam(), 0, 0, 0.0001).zoom).toBe(MIN_ZOOM);
    const far = panByScreen(cam(), 1e6, 1e6);
    const tl = screenToWorld(far, 0, 0);
    expect(tl.x).toBeGreaterThanOrEqual(-EDGE_MARGIN - 1e-9);
    expect(tl.y).toBeGreaterThanOrEqual(-EDGE_MARGIN - 1e-9);
  });

  it("centres a map that is smaller than the viewport", () => {
    const c = createCamera(32, 32, 1600, 1200, 8);
    expect(centerOn(c, 0, 0).cx).toBe(16);
  });

  it("moves at the same on-screen speed at any zoom", () => {
    const near = centerOn({ ...cam(), zoom: 48 }, 64, 64);
    const far = centerOn({ ...cam(), zoom: 12 }, 64, 64);
    const dNear = (moveBy(near, 1, 0, 600, 100).cx - near.cx) * near.zoom;
    const dFar = (moveBy(far, 1, 0, 600, 100).cx - far.cx) * far.zoom;
    expect(dNear).toBeCloseTo(60);
    expect(dFar).toBeCloseTo(60);
  });

  it("reports visible tiles and edge-scroll directions", () => {
    const c = centerOn(cam(), 64, 64);
    const v = visibleTiles(c, 0);
    expect(v.x1 - v.x0).toBeGreaterThanOrEqual(Math.floor(1200 / 24));
    expect(edgeScrollDir(c, 2, 400)).toEqual({ x: -1, y: 0 });
    expect(edgeScrollDir(c, 1199, 799)).toEqual({ x: 1, y: 1 });
    expect(edgeScrollDir(c, 600, 400)).toEqual({ x: 0, y: 0 });
  });
});
