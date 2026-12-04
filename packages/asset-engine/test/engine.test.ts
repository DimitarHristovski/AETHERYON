import { describe, expect, it } from "vitest";
import { kingdoms } from "@aetheryon/lore";
import {
  assetKey,
  buildPrompt,
  catalog,
  findBannedTerms,
  PromptError,
  RARITIES,
  slotsByGroup,
} from "../src/index";

describe("catalog", () => {
  it("defines exactly 101 foundational slots per subrace", () => {
    expect(catalog).toHaveLength(101);
    expect(catalog.length * kingdoms.length).toBe(14_544);
  });

  it("matches the required per-group quantities", () => {
    const counts = Object.fromEntries(Object.entries(slotsByGroup).map(([g, s]) => [g, s.length]));
    expect(counts).toEqual({
      buildings: 16, civilians: 6, military: 12, wildlife: 8, "magical-creatures": 12, mounts: 6,
      "legendary-creatures": 3, bosses: 3, weapons: 12, armor: 6, royals: 4, artifacts: 6, siege: 4, heraldry: 3,
    });
  });

  it("has unique slot keys within each group", () => {
    const keys = catalog.map((s) => `${s.group}/${s.key}`);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("prompt engine", () => {
  it("builds a clean prompt for every slot of every subrace (14,544 prompts)", () => {
    for (const k of kingdoms) {
      for (const s of catalog) {
        const r = buildPrompt({ kingdom: k.slug, group: s.group, slot: s.key });
        expect(findBannedTerms(r.prompt)).toEqual([]);
        expect(r.prompt).toContain(k.name);
      }
    }
  });

  it("is deterministic", () => {
    const a = buildPrompt({ kingdom: "valdoria", group: "buildings", slot: "castle", tier: 3 });
    const b = buildPrompt({ kingdom: "valdoria", group: "buildings", slot: "castle", tier: 3 });
    expect(a).toEqual(b);
  });

  it("produces different prompts for different subraces of the same race", () => {
    const high = buildPrompt({ kingdom: "aelthalas", group: "buildings", slot: "house" }).prompt;
    const frost = buildPrompt({ kingdom: "isilvar", group: "buildings", slot: "house" }).prompt;
    expect(high).not.toEqual(frost);
    expect(frost).toContain("enchanted ice");
    expect(high).toContain("white marble");
  });

  it("differentiates all five building tiers", () => {
    const prompts = [1, 2, 3, 4, 5].map(
      (tier) => buildPrompt({ kingdom: "valdoria", group: "buildings", slot: "castle", tier }).prompt,
    );
    expect(new Set(prompts).size).toBe(5);
  });

  it("applies cultural adaptations of generic slots", () => {
    expect(buildPrompt({ kingdom: "ossuaria", group: "buildings", slot: "farm" }).label).toBe("Soul sanctuary");
    expect(buildPrompt({ kingdom: "sylvarion", group: "buildings", slot: "farm" }).label).toBe("Living garden");
    expect(buildPrompt({ kingdom: "valdoria", group: "buildings", slot: "farm" }).label).toBe("Farm or food production");
  });

  it("rejects tiers and rarities on slots that do not support them", () => {
    expect(() => buildPrompt({ kingdom: "valdoria", group: "civilians", slot: "merchant", tier: 2 })).toThrow(PromptError);
    expect(() => buildPrompt({ kingdom: "valdoria", group: "buildings", slot: "castle", rarity: "epic" })).toThrow(PromptError);
    for (const rarity of RARITIES) {
      expect(() => buildPrompt({ kingdom: "valdoria", group: "weapons", slot: "sword", rarity })).not.toThrow();
    }
  });

  it("refuses authored descriptions containing modern technology", () => {
    expect(() =>
      buildPrompt({
        kingdom: "grizzleport",
        group: "magical-creatures",
        slot: "magical-creatures-01",
        entityName: "Brass Whirligig",
        entityDescription: "a clockwork robot powered by a steam engine",
      }),
    ).toThrow(/robot, engine/);
  });

  it("includes race-specific clichés to avoid in the negative prompt", () => {
    expect(buildPrompt({ kingdom: "infernak", group: "military", slot: "assassin" }).negativePrompt).toContain(
      "every demon red and horned",
    );
  });
});

describe("guard", () => {
  it("matches whole words only", () => {
    expect(findBannedTerms("a carved scabbard and a cart")).toEqual([]);
    expect(findBannedTerms("a Gun and a ROBOT")).toEqual(["gun", "robot"]);
  });
});

describe("asset keys", () => {
  it("builds the canonical storage layout", () => {
    expect(
      assetKey({ race: "Humans", subrace: "Imperial Humans", group: "buildings", slot: "castle", tier: 1, version: 3, ext: "webp" }),
    ).toBe("humans/imperial-humans/buildings/castle/tier-01/v3.webp");
    expect(
      assetKey({ race: "elves", subrace: "Frost Elves", group: "magical-creatures", slot: "magical-creatures-02", view: "Top Down", version: 1, ext: "png" }),
    ).toBe("elves/frost-elves/magical-creatures/magical-creatures-02/top-down/v1.png");
  });

  it("rejects invalid tiers and versions", () => {
    expect(() => assetKey({ race: "a", subrace: "b", group: "buildings", slot: "c", tier: 6, version: 1, ext: "png" })).toThrow();
    expect(() => assetKey({ race: "a", subrace: "b", group: "buildings", slot: "c", version: 0, ext: "png" })).toThrow();
  });
});

describe("prompt wording", () => {
  it("uses the right article and capitalises sentences", () => {
    const p = buildPrompt({ kingdom: "isilvar", group: "wildlife", slot: "wildlife-01" }).prompt;
    expect(p).toContain("an elf kingdom of Quelvaris");
    expect(p).toContain(". Entire body including tail and wings visible from above");
    expect(buildPrompt({ kingdom: "valdoria", group: "civilians", slot: "merchant" }).prompt).toContain("a human kingdom");
  });
});

describe("camera purpose", () => {
  it("defaults to strict top-down gameplay sprites", () => {
    const r = buildPrompt({ kingdom: "valdoria", group: "buildings", slot: "castle", tier: 1 });
    expect(r.purpose).toBe("gameplay");
    expect(r.prompt).toContain("strict 90-degree top-down");
    expect(r.prompt).not.toContain("isometric");
    expect(r.negativePrompt).toContain("isometric view");
  });

  it("keeps angled views for concept art only, clearly labelled", () => {
    const r = buildPrompt({ kingdom: "valdoria", group: "buildings", slot: "castle", purpose: "concept" });
    expect(r.prompt).toContain("isometric");
    expect(r.prompt).toContain("Concept reference art only");
  });

  it("supports eight facings for unit and creature sprites only", () => {
    const facings = ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"] as const;
    const prompts = facings.map((direction) => buildPrompt({ kingdom: "valdoria", group: "military", slot: "spear-warrior", direction }).prompt);
    expect(new Set(prompts).size).toBe(8);
    expect(() => buildPrompt({ kingdom: "valdoria", group: "buildings", slot: "castle", direction: "north" })).toThrow(PromptError);
    expect(() => buildPrompt({ kingdom: "valdoria", group: "military", slot: "assassin", purpose: "concept", direction: "east" })).toThrow(PromptError);
  });
});
