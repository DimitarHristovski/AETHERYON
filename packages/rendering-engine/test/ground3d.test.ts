import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { Kind, Position, type Entity } from "@aetheryon/game-engine";
import { GameSession, type GameSetup } from "@aetheryon/simulation";
import { GameController } from "../src/controller";
import { GroundCamera, GroundLayer, LAND_CHUNK, MAX_DIST } from "../src/ground3d";
import { buildingModel, creatureModel, unitModel, wallModel } from "../src/models3d";
import { localDriver } from "../src/renderer";

const setup: GameSetup = { map: { seed: "ground3d", size: 64 }, players: [{ kingdom: "valdoria", controller: "human" }], sandbox: true };
const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 1000);
camera.position.set(32, 40, 60);
camera.lookAt(32, 0, 32);
camera.updateMatrixWorld();

function layerOf(session = new GameSession(setup), surroundings?: ConstructorParameters<typeof GroundLayer>[2]) {
  const layer = new GroundLayer(session, 0, surroundings);
  layer.build();
  const scene = new THREE.Scene();
  scene.add(layer.group);
  scene.updateMatrixWorld(true);
  return { session, layer, scene };
}

describe("the ground layer", () => {
  it("builds the land from the map: a vertex per tile corner, heights from elevation, water below its surface", () => {
    const { session, layer } = layerOf();
    const W = session.map.width;
    const H = session.map.height;
    expect(layer.heights).toHaveLength((W + 1) * (H + 1));
    expect(layer.terrainMesh).not.toBeNull();
    expect((layer.terrainMesh!.geometry as THREE.BufferGeometry).attributes.position!.count).toBe((W + 1) * (H + 1));
    for (const h of layer.heights) expect(Number.isFinite(h)).toBe(true);
    // Bilinear heights between corners.
    const a = layer.heightAt(10, 10);
    const b = layer.heightAt(11, 10);
    expect(layer.heightAt(10.5, 10)).toBeCloseTo((a + b) / 2, 5);
  });

  it("shows every building, unit and creature of the session as a model, and keeps them in step", () => {
    const { session, layer } = layerOf();
    layer.update(16, camera, new Set());
    const shown = session.world.query(Kind, Position).length;
    expect(layer.shownCount()).toBe(shown);
    // A worker that walks is moved; its model follows.
    session.execute({ type: "set-economy", player: 0, autoAssign: true });
    for (let i = 0; i < 60; i++) {
      layer.snapshotPositions();
      session.step();
    }
    layer.update(16, camera, new Set());
    const unit = session.world.query(Kind, Position).find((e) => session.world.get(e, Kind)!.category === "unit")!;
    const p = session.world.get(unit, Position)!;
    const obj = layer.group.children.find((c) => c.userData.entity === unit)!;
    expect(obj.position.x).toBeCloseTo(p.x / 1000, 0);
    expect(obj.position.z).toBeCloseTo(p.y / 1000, 0);
  });

  it("lets the fallen fall and settle on the ground, then fade away", () => {
    const { session, layer } = layerOf();
    layer.update(16, camera, new Set());
    const victim = session.world.query(Kind, Position).find((e) => session.world.get(e, Kind)!.category === "unit")!;
    session.world.destroy(victim);
    layer.update(16, camera, new Set());
    expect(layer.bodies.length).toBe(1);
    const body = layer.bodies[0]!;
    for (let i = 0; i < 200 && !body.settled; i++) layer.stepBodies(16);
    expect(body.settled).toBe(true);
    const ground = Math.max(0, layer.heightAt(body.obj.position.x, body.obj.position.z));
    expect(body.obj.position.y).toBeCloseTo(ground, 3);
    for (let i = 0; i < 400; i++) layer.stepBodies(16);
    expect(layer.bodies.length).toBe(0);
  });

  it("collapses a destroyed building into debris and dust", () => {
    const { session, layer } = layerOf();
    layer.update(16, camera, new Set());
    const hall = session.world.query(Kind, Position).find((e) => session.world.get(e, Kind)!.category === "building")!;
    session.world.destroy(hall);
    layer.update(16, camera, new Set());
    expect(layer.bodies.length).toBeGreaterThan(10);
    expect(layer.bodies.some((b) => b.dust)).toBe(true);
    // Debris flies up and out before falling back.
    const before = layer.bodies.filter((b) => !b.dust).map((b) => b.obj.position.y);
    layer.stepBodies(50);
    const after = layer.bodies.filter((b) => !b.dust).map((b) => b.obj.position.y);
    expect(after.some((y, i) => y > before[i]!)).toBe(true);
  });

  it("flies arrows in arcs that rise and come down to the mark", () => {
    const mid = GroundLayer.arc(1, 1, 12, 0.5, "arrow");
    expect(mid).toBeGreaterThan(GroundLayer.arc(1, 1, 12, 0.1, "arrow"));
    expect(GroundLayer.arc(1, 1, 12, 0, "arrow")).toBe(1);
    expect(GroundLayer.arc(1, 2, 12, 1, "arrow")).toBe(2);
    // Bolts fly flatter than arrows.
    expect(GroundLayer.arc(0, 0, 12, 0.5, "bolt")).toBeLessThan(mid);
  });

  it("picks the land and the models under a ray", () => {
    const { session, layer } = layerOf();
    layer.update(16, camera, new Set());
    const ray = new THREE.Raycaster(new THREE.Vector3(20.5, 50, 20.5), new THREE.Vector3(0, -1, 0));
    const hit = layer.pick(ray)!;
    expect(hit.wx).toBeCloseTo(20.5, 3);
    expect(hit.wy).toBeCloseTo(20.5, 3);
    const unit = session.world.query(Kind, Position).find((e) => session.world.get(e, Kind)!.category === "unit")!;
    const p = session.world.get(unit, Position)!;
    const down = new THREE.Raycaster(new THREE.Vector3(p.x / 1000, 30, p.y / 1000), new THREE.Vector3(0, -1, 0));
    expect(layer.pick(down)?.entity).toBe(unit);
  });

  it("blends into the land around it when given surroundings, and can be placed anywhere at any scale", () => {
    const { session, layer, scene } = layerOf(undefined, { ring: 20, sample: () => ({ h: 5, color: 0x6f9a4a }) });
    const W = session.map.width;
    // Far out the ring reaches the land around; at the map's edge it meets the map.
    expect(layer.heightAt(W + 19, 10)).toBeCloseTo(5, 1);
    expect(layer.heightAt(W + 0.001, 10)).toBeCloseTo(Math.max(0, layer.heightAt(W, 10)), 1);
    // Placed small and far away (as on the globe), picking still answers in tiles.
    layer.group.position.set(100, 0, 0);
    layer.group.scale.setScalar(0.001);
    scene.updateMatrixWorld(true);
    const hit = layer.pick(new THREE.Raycaster(new THREE.Vector3(100 + 0.0105, 1, 0.0105), new THREE.Vector3(0, -1, 0)))!;
    expect(hit.wx).toBeCloseTo(10.5, 1);
    expect(hit.wy).toBeCloseTo(10.5, 1);
  });
});

describe("the land around", () => {
  // Land that goes on for ever: sea to the far west, woods to the east, rising gently northwards.
  const world = { ring: 20, sample: (x: number, y: number) => (x < -400 ? { h: -0.55, color: 0x1f5c80, sea: true } : { h: 2 - y * 0.01, color: 0x3f7a3a, wood: x > 200 ? 0.6 : 0, cold: false }) };

  it("streams in about the camera wherever it goes, lets far land go, and cuts the globe away under what is built", () => {
    const { layer } = layerOf(undefined, world);
    expect(layer.landBox).toBeNull();
    for (let i = 0; i < 400 && layer.streamAround(32, 32, 3, 1000); i++);
    expect(layer.landStats().chunks).toBe(49);
    const [x0, y0, x1, y1] = layer.landBox!;
    expect(x0).toBeLessThanOrEqual(32 - 3 * LAND_CHUNK);
    expect(x1).toBeGreaterThanOrEqual(32 + 3 * LAND_CHUNK);
    expect(y1 - y0).toBe(x1 - x0);
    // Far away (well past the map), the land is there too, and the old land is let go.
    for (let i = 0; i < 400 && layer.streamAround(3000, -2000, 3, 1000); i++);
    expect(layer.landStats().chunks).toBe(49);
    expect(layer.landBox![0]).toBeGreaterThan(2000);
    expect(layer.heightAt(3000, -2000)).toBeCloseTo(2 + 20, 5);
  });

  it("stands woods where the world is wooded and none where it is open", () => {
    const { layer } = layerOf(undefined, world);
    for (let i = 0; i < 400 && layer.streamAround(-100, 32, 2, 1000); i++);
    expect(layer.landStats().trees).toBe(0);
    for (let i = 0; i < 400 && layer.streamAround(600, 32, 2, 1000); i++);
    expect(layer.landStats().trees).toBeGreaterThan(1000);
  });

  it("fills the land with what the world has there: hamlets and fields where people live, shrubs, rocks and herds", () => {
    const settled = { ring: 20, sample: () => ({ h: 1, color: 0x7fa650, wood: 0.1, shrub: 0.3, rock: 0.2, herd: 0xe8e2d4, people: 1 }) };
    const { layer } = layerOf(undefined, settled);
    for (let i = 0; i < 400 && layer.streamAround(32, 32, 3, 1000); i++);
    const life = layer.landStats();
    expect(life.houses).toBeGreaterThan(40);
    expect(life.fields).toBeGreaterThan(20);
    expect(life.shrubs).toBeGreaterThan(1000);
    expect(life.rocks).toBeGreaterThan(100);
    expect(life.beasts).toBeGreaterThan(10);
    // Empty land has no hamlets, and the sea holds nothing at all.
    const wild = layerOf(undefined, { ring: 20, sample: () => ({ h: 1, color: 0x7fa650, shrub: 0.3 }) }).layer;
    for (let i = 0; i < 400 && wild.streamAround(32, 32, 2, 1000); i++);
    expect(wild.landStats().houses).toBe(0);
    const sea = layerOf(undefined, { ring: 20, sample: () => ({ h: -1, color: 0x1f5c80, sea: true, shrub: 1, rock: 1, wood: 1, people: 1, herd: 1 }) }).layer;
    for (let i = 0; i < 400 && sea.streamAround(32, 32, 2, 1000); i++);
    const none = sea.landStats();
    expect(none.trees + none.shrubs + none.rocks + none.houses + none.beasts).toBe(0);
  });

  it("lets the camera travel past the map as far as it may roam, over land below the flat of the map", () => {
    const { layer } = layerOf(undefined, { ring: 20, sample: () => ({ h: -30, color: 0x7fa650 }) });
    const rig = new GroundCamera({ x: 10, y: 10, dist: 40, yaw: 0, pitch: 0.9 });
    rig.roam = 500;
    rig.goal = { x: 400, y: -300, dist: 40, yaw: 0, pitch: 0.9 };
    let pose = rig.step(16, layer);
    for (let i = 0; i < 400; i++) pose = rig.step(16, layer);
    expect(rig.view.x).toBeCloseTo(400, 0);
    expect(rig.view.y).toBeCloseTo(-300, 0);
    // The land there lies below the map's level and the camera looks at it, not at the map's level.
    expect(pose.target.y).toBeCloseTo(-30, 3);
  });
});

describe("the ground camera", () => {
  it("eases towards its goal, stays above the land and within the map", () => {
    const { layer } = layerOf();
    const rig = new GroundCamera({ x: 10, y: 10, dist: 40, yaw: 0, pitch: 0.9 });
    rig.goal = { x: 999, y: -5, dist: 5000, yaw: 0, pitch: 0.9 };
    let pose = rig.step(16, layer);
    for (let i = 0; i < 400; i++) pose = rig.step(16, layer);
    expect(rig.view.x).toBeCloseTo(layer.session.map.width, 0);
    expect(rig.view.y).toBeCloseTo(0, 0);
    expect(rig.view.dist).toBeCloseTo(MAX_DIST, 0);
    expect(pose.eye.y).toBeGreaterThan(layer.heightAt(pose.eye.x, pose.eye.z));
  });

  it("pans in the direction the view faces", () => {
    const rig = new GroundCamera({ x: 10, y: 10, dist: 40, yaw: 0, pitch: 0.9 });
    rig.pan(0, -1, 1); // forward, looking north
    expect(rig.goal.y).toBeLessThan(10);
    rig.goal = { x: 10, y: 10, dist: 40, yaw: Math.PI / 2, pitch: 0.9 };
    rig.pan(0, -1, 1); // forward, looking west
    expect(rig.goal.x).toBeLessThan(10);
  });
});

describe("models", () => {
  it("give buildings their footprint, joined walls and gates", () => {
    const house = buildingModel({ id: "house", category: "residential", w: 2, h: 2, race: "humans", color: 0xff0000, tier: 0 });
    const box = new THREE.Box3().setFromObject(house);
    expect(box.max.x - box.min.x).toBeLessThanOrEqual(2.3);
    expect(box.max.y).toBeGreaterThan(0.8);
    const lone = new THREE.Box3().setFromObject(wallModel("humans", 0, true));
    const joined = new THREE.Box3().setFromObject(wallModel("humans", 1 | 4, true));
    expect(joined.max.x - joined.min.x).toBeGreaterThan(lone.max.x - lone.min.x);
    const gate = buildingModel({ id: "gate", category: "defensive", w: 1, h: 1, color: 0, gate: true, tier: 0 });
    expect(gate.children.length).toBeGreaterThan(2);
  });

  it("dress units by their role and size them by their race", () => {
    const troll = unitModel(["infantry"], "trolls", 0xff0000);
    const goblin = unitModel(["infantry"], "goblins", 0xff0000);
    expect(troll.height).toBeGreaterThan(goblin.height);
    expect(unitModel(["cavalry"], "humans", 0).legs).toHaveLength(4);
    expect(unitModel(["siege"], "humans", 0).legs).toHaveLength(0);
  });

  it("give creatures four legs or two wings, sized by their kind", () => {
    const bear = creatureModel({ name: "Cave Bear", size: "large", movement: "ground", tags: [] });
    const hare = creatureModel({ name: "Snow Hare", size: "small", movement: "ground", tags: [] });
    const owl = creatureModel({ name: "Snow Owl", size: "small", movement: "flying", tags: [] });
    expect(bear.legs).toHaveLength(4);
    expect(owl.flying).toBe(true);
    expect(owl.legs).toHaveLength(2);
    expect(bear.height).toBeGreaterThan(hare.height);
  });
});

describe("the shared controller", () => {
  it("selects by click and box, and gives right-click orders through the driver", () => {
    const session = new GameSession(setup);
    const sent: string[] = [];
    const driver = { ...localDriver(session), submit: (c: Parameters<ReturnType<typeof localDriver>["submit"]>[0]) => (sent.push(c.type), session.execute(c)) };
    const notes: string[] = [];
    const ctl = new GameController(session, driver, 0, { onCommand: (_ok, m) => notes.push(m) }, () => {});
    const units = session.world.query(Kind, Position).filter((e) => session.world.get(e, Kind)!.category === "unit");
    const first = units[0]!;
    const p = session.world.get(first, Position)!;
    ctl.leftClick(p.x / 1000, p.y / 1000, false, false, () => true);
    expect(ctl.getSelection()).toEqual([first]);
    // A box over soldiers and workers selects the soldiers.
    ctl.selectBox((e: Entity) => units.includes(e), false);
    const soldiers = units.filter((e) => session.describe(e)?.name && session.unitDef(e)?.tags.some((t) => t !== "civilian"));
    expect(ctl.getSelection().length).toBeGreaterThan(0);
    expect(ctl.getSelection().length).toBeLessThanOrEqual(soldiers.length || units.length);
    ctl.contextOrder(p.x / 1000 + 6, p.y / 1000 + 6);
    expect(sent.some((t) => t === "move" || t === "order")).toBe(true);
    expect(notes.at(-1)).toBe("Moving");
  });
});
