import { z } from "zod";
import { Civilization, ResourceDef } from "./schema";
import resourcesJson from "../content/resources.json";
import valdoriaJson from "../content/civilizations/valdoria.json";

export * from "./schema";

export const resources = z.array(ResourceDef).parse(resourcesJson);

function loadCivilization(raw: unknown): Civilization {
  const civ = Civilization.parse(raw);
  const resIds = new Set(resources.map((r) => r.id));
  const check = (where: string, cost: Record<string, number>) => {
    for (const k of Object.keys(cost)) if (!resIds.has(k)) throw new Error(`${civ.kingdom} ${where}: unknown resource ${k}`);
  };
  check("startingResources", civ.startingResources);
  for (const b of civ.buildings) check(`building ${b.id}`, b.cost);
  for (const u of civ.units) check(`unit ${u.id}`, u.cost);
  if (!civ.buildings.some((b) => b.id === civ.start.building)) throw new Error(`${civ.kingdom}: unknown start building`);
  for (const s of civ.start.units) if (!civ.units.some((u) => u.id === s.unit)) throw new Error(`${civ.kingdom}: unknown start unit ${s.unit}`);
  if (!resources.some((r) => r.id === civ.racialResource)) throw new Error(`${civ.kingdom}: unknown racial resource`);
  return civ;
}

/** Playable civilizations. The first playable version ships Valdoria only. */
export const civilizations: Record<string, Civilization> = {
  valdoria: loadCivilization(valdoriaJson),
};

export const getCivilization = (kingdom: string) => civilizations[kingdom];
