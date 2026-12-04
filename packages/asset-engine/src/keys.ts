import type { AssetGroup } from "./catalog";

export const slugify = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

export type AssetKeyInput = {
  race: string;
  subrace: string;
  group: AssetGroup;
  slot: string;
  tier?: number;
  view?: string;
  version: number;
  ext: "png" | "webp" | "avif" | "json";
};

/** Object-storage key for an asset file. The only place asset paths are assembled. */
export function assetKey(i: AssetKeyInput): string {
  if (!Number.isInteger(i.version) || i.version < 1) throw new Error("version must be a positive integer");
  if (i.tier !== undefined && (i.tier < 1 || i.tier > 5)) throw new Error("tier must be 1–5");
  return [
    slugify(i.race),
    slugify(i.subrace),
    i.group,
    i.slot,
    i.tier ? `tier-0${i.tier}` : null,
    i.view ? slugify(i.view) : null,
    `v${i.version}.${i.ext}`,
  ]
    .filter(Boolean)
    .join("/");
}
