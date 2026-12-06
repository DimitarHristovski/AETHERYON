import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { aboveHorizon, buildTile, exaggeration, faceDir, MAX_LEVEL, rootTiles, selectTiles, shouldSplit, TerrainModel, TILE_SEGMENTS, TileNode } from "../src/globe-terrain";

const W = 288;
const H = 144;
/** A small planet: land in the eastern half rising to a ridge, sea in the west, a river line. */
function planet() {
  const relief = new Uint8Array(W * H);
  const realm = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      if (x < W / 2) continue;
      relief[y * W + x] = Math.min(255, 20 + Math.abs(x - (W * 3) / 4) < 10 ? 240 : 60);
      if (y === H / 2) realm[(y * W + x) * 4 + 3] = 255;
    }
  return new TerrainModel({ width: W, height: H, relief, realm, radiusKm: 2899 });
}
const model = planet();
const dirOfCell = (x: number, y: number) => {
  const lon = (x / W - 0.5) * Math.PI * 2;
  const lat = (0.5 - y / H) * Math.PI;
  return new THREE.Vector3(Math.cos(lat) * Math.sin(lon), Math.sin(lat), Math.cos(lat) * Math.cos(lon));
};

describe("the cube-sphere", () => {
  it("maps every face point to a unit direction, faces meeting at their edges", () => {
    for (let f = 0; f < 6; f++)
      for (const [s, t] of [[-1, -1], [0, 0], [1, 0.5], [0.3, -0.7]] as const) expect(faceDir(f, s, t).length()).toBeCloseTo(1, 10);
    // +Z face's right edge is the +X face's left edge.
    expect(faceDir(4, 1, 0.2).distanceTo(faceDir(0, -1, 0.2))).toBeLessThan(1e-9);
  });

  it("covers the globe with six roots that split into four, each a quarter the size", () => {
    const roots = rootTiles();
    expect(roots).toHaveLength(6);
    const kids = roots[0]!.split();
    expect(kids).toHaveLength(4);
    for (const k of kids) {
      expect(k.level).toBe(1);
      expect(k.radius).toBeLessThan(roots[0]!.radius * 0.7);
    }
    expect(new Set(kids.map((k) => k.key)).size).toBe(4);
  });

  it("splits near the camera only, never past the deepest level, and culls beyond the horizon", () => {
    const n = new TileNode(4, 3, 4, 4);
    expect(shouldSplit(n, n.centre.clone().multiplyScalar(1.001))).toBe(true);
    expect(shouldSplit(n, n.centre.clone().multiplyScalar(3))).toBe(false);
    expect(shouldSplit(new TileNode(4, MAX_LEVEL, 0, 0), new TileNode(4, MAX_LEVEL, 0, 0).centre)).toBe(false);
    const far = new TileNode(5, 3, 4, 4); // the opposite face
    expect(aboveHorizon(far, n.centre.clone().multiplyScalar(1.01))).toBe(false);
    expect(aboveHorizon(n, n.centre.clone().multiplyScalar(1.01))).toBe(true);
  });

  it("selects finer tiles as the camera comes down, never a tile with its children", () => {
    const roots = rootTiles();
    const build = (t: TileNode) => {
      t.mesh = new THREE.Mesh(buildTile(model, t).geometry);
    };
    for (const r of roots) build(r);
    const deepest = (alt: number) => {
      const eye = dirOfCell(220, 50).multiplyScalar(1 + alt);
      let draw: TileNode[] = [];
      for (let f = 0; f < 40; f++) {
        const want: TileNode[] = [];
        draw = selectTiles(roots, eye, f, (n) => want.push(n));
        if (want.length === 0) break;
        for (const n of want.slice(0, 60)) build(n);
      }
      // No drawn tile is the ancestor of another drawn tile.
      const keys = new Set(draw.map((d) => d.key));
      for (const d of draw)
        for (const c of d.children ?? []) expect(keys.has(c.key)).toBe(false);
      return Math.max(...draw.map((d) => d.level));
    };
    const orbit = deepest(2);
    const low = deepest(0.001);
    expect(low).toBeGreaterThan(orbit);
  });
});

describe("the terrain model", () => {
  it("puts the sea below zero and the land above it, highest on the ridge", () => {
    expect(model.heightM(dirOfCell(40, 40))).toBeLessThan(0);
    const plain = model.heightM(dirOfCell(160, 30));
    const ridge = model.heightM(dirOfCell(216, 30));
    expect(plain).toBeGreaterThan(0);
    expect(ridge).toBeGreaterThan(plain);
  });

  it("is the same everywhere it is asked, with more detail for finer tiles", () => {
    const d = dirOfCell(200, 40.3);
    expect(model.heightM(d)).toBe(model.heightM(d.clone()));
    expect(model.heightM(d, 50)).not.toBe(model.heightM(d, 0));
  });

  it("carves valleys along rivers", () => {
    const onRiver = model.heightM(dirOfCell(180.5, H / 2 + 0.5));
    const beside = model.heightM(dirOfCell(180.5, H / 2 - 3.5));
    expect(onRiver).toBeLessThan(beside);
  });

  it("exaggerates relief from orbit and less near the ground", () => {
    expect(exaggeration(0)).toBeGreaterThan(30);
    expect(exaggeration(MAX_LEVEL)).toBeLessThan(2);
  });
});

describe("tiles", () => {
  it("are grids with skirts, relative to their centre, carrying directions and heights", () => {
    const node = new TileNode(0, 6, 20, 30);
    const { geometry, origin } = buildTile(model, node);
    const N = TILE_SEGMENTS + 1;
    expect(geometry.attributes.position!.count).toBe(N * N + 4 * N);
    expect(geometry.attributes.dir!.count).toBe(geometry.attributes.position!.count);
    expect(geometry.attributes.elev!.count).toBe(geometry.attributes.position!.count);
    expect(origin.length()).toBeCloseTo(1, 6);
    // Local coordinates stay small (precision), and nothing is NaN.
    const p = geometry.attributes.position!.array as Float32Array;
    for (const v of p) {
      expect(Number.isFinite(v)).toBe(true);
      expect(Math.abs(v)).toBeLessThan(node.radius * 3);
    }
  });

  it("face outwards", () => {
    const { geometry, origin } = buildTile(model, new TileNode(2, 4, 5, 9));
    const n = geometry.attributes.normal!;
    // The normal at the tile's middle vertex points away from the planet's centre.
    const mid = Math.floor((TILE_SEGMENTS + 1) * (TILE_SEGMENTS + 1) / 2);
    expect(new THREE.Vector3(n.getX(mid), n.getY(mid), n.getZ(mid)).dot(origin)).toBeGreaterThan(0.5);
  });
});
