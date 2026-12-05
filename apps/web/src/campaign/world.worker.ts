/// <reference lib="webworker" />
/**
 * Generates the planet off the main thread (a few seconds of work) and returns the world's data
 * and the renderer's textures. The large arrays are transferred, not copied.
 */
import { generateWorld, type World } from "@aetheryon/world-engine";
import { buildPlanetData } from "./planetData";

export type CampaignWorld = Omit<World, "cells"> & { cells: Pick<World["cells"], "territory" | "province" | "kingdom"> };
export type WorldWorkerResult = {
  world: CampaignWorld;
  planet: ReturnType<typeof buildPlanetData>;
  /** Map positions for flying to each kingdom (its label position). */
  kingdomCentres: { x: number; y: number }[];
  ms: number;
};

self.onmessage = (e: MessageEvent<{ seed: string }>) => {
  const t0 = performance.now();
  const world = generateWorld({ seed: e.data.seed });
  const planet = buildPlanetData(world);
  const { territory, province, kingdom } = world.cells;
  const kingdomCentres = planet.labels.filter((l) => l.level === "kingdom").map((l) => ({ x: l.x, y: l.y }));
  const result: WorldWorkerResult = { world: { ...world, cells: { territory, province, kingdom } }, planet, kingdomCentres, ms: Math.round(performance.now() - t0) };
  (self as unknown as Worker).postMessage(result, [planet.color.buffer, planet.ids.buffer, planet.realm.buffer, planet.palette.buffer, territory.buffer, province.buffer, kingdom.buffer]);
};
