import { describe, expect, it } from "vitest";
import { ContentError, continents, kingdoms, languages, loadWorld, races } from "../src/index";
import humans from "../content/races/humans.json";
import langs from "../content/languages.json";

describe("world content", () => {
  it("has 12 races, 12 continents and 144 kingdoms", () => {
    expect(races).toHaveLength(12);
    expect(continents).toHaveLength(12);
    expect(kingdoms).toHaveLength(144);
  });

  it("gives every race exactly twelve kingdoms with unique subraces", () => {
    for (const r of races) {
      expect(r.kingdoms).toHaveLength(12);
      expect(new Set(r.kingdoms.map((k) => k.subrace)).size).toBe(12);
    }
  });

  it("defines the Common Tongue plus one ancestral language per race", () => {
    expect(languages.find((l) => l.slug === "common-tongue")?.race).toBeNull();
    for (const r of races) expect(languages.some((l) => l.name === r.language)).toBe(true);
  });

  it("varies terrain within each continent so none is homogeneous", () => {
    for (const r of races) {
      expect(new Set(r.kingdoms.map((k) => k.terrain)).size).toBeGreaterThanOrEqual(4);
    }
  });

  it("rejects duplicate capitals across kingdoms", () => {
    const copy = structuredClone(humans);
    copy.kingdoms[1]!.capital = copy.kingdoms[0]!.capital;
    const others = races.filter((r) => r.slug !== "humans");
    expect(() => loadWorld({ races: [copy, ...others], languages: langs })).toThrow(ContentError);
  });

  it("rejects a kingdom marked complete without its culture block", () => {
    const copy = structuredClone(humans) as { kingdoms: Array<Record<string, unknown>> };
    copy.kingdoms[1]!.detail = "complete";
    const others = races.filter((r) => r.slug !== "humans");
    expect(() => loadWorld({ races: [copy, ...others], languages: langs })).toThrow();
  });
});
