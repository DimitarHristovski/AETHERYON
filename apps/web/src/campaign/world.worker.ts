/// <reference lib="webworker" />
/**
 * Generates the planet off the main thread (a few seconds of work) and returns the world's data
 * and the renderer's textures. The large arrays are transferred, not copied.
 */
import { assessFounding, generateWorld, type World } from "@aetheryon/world-engine";
import { FOUNDING_PATHS } from "./format";
import { buildPlanetData } from "./planetData";

export type CampaignWorld = Omit<World, "cells"> & { cells: Pick<World["cells"], "territory" | "province" | "kingdom"> };
export type WorldWorkerResult = {
  world: CampaignWorld;
  planet: ReturnType<typeof buildPlanetData>;
  /** Map positions for flying to each kingdom (its label position). */
  kingdomCentres: { x: number; y: number }[];
  /** Per territory: 0 = cannot be chosen, otherwise 1 + the index of its founding path. */
  eligibility: Uint8Array;
  ms: number;
};

self.onmessage = (e: MessageEvent<{ seed: string }>) => {
  const t0 = performance.now();
  const world = generateWorld({ seed: e.data.seed });
  const planet = buildPlanetData(world);
  const { territory, province, kingdom } = world.cells;
  const eligibility = Uint8Array.from(world.territories, (t) => {
    const a = assessFounding(world, t.id);
    return a.path ? 1 + FOUNDING_PATHS.indexOf(a.path) : 0;
  });
  const kingdomCentres = planet.labels.filter((l) => l.level === "kingdom").map((l) => ({ x: l.x, y: l.y }));
  const result: WorldWorkerResult = { world: { ...world, cells: { territory, province, kingdom } }, planet, kingdomCentres, eligibility, ms: Math.round(performance.now() - t0) };
  (self as unknown as Worker).postMessage(result, [planet.color.buffer, planet.relief!.buffer, planet.biome!.buffer, planet.people!.buffer, planet.ids.buffer, planet.realm.buffer, planet.palette.buffer, territory.buffer, province.buffer, kingdom.buffer, eligibility.buffer]);
};
