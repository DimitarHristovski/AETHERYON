import { describe, expect, it } from "vitest";
import * as publicLore from "../src/index";
import { aevaryn, aevarynVisual, divineOrders, vaelUnar } from "../src/restricted/index";
import { visualFiles } from "../src/visual-index";

const publicDump = JSON.stringify({
  races: publicLore.races,
  languages: publicLore.languages,
  continents: publicLore.continents,
  visual: visualFiles,
});

describe("restricted divine lore", () => {
  it("never appears in the public world export", () => {
    for (const secret of [
      "Aevyra",
      "Aevaryn",
      "Aevareth",
      "Elar'Aevon",
      "Vael'Unar",
      "Silent Dominion",
      ...divineOrders.map((o) => o.name),
    ]) {
      expect(publicDump).not.toContain(secret);
    }
  });

  it("keeps Aevyra off the public map and the Aevaryn unplayable", () => {
    expect(aevaryn.homeland.onPublicMap).toBe(false);
    expect(aevaryn.playableAtCreation).toBe(false);
    expect(publicLore.continents.some((c) => c.slug === "aevyra")).toBe(false);
  });

  it("leaves Vael'Unar's unknowns unrevealed and his role unlocked", () => {
    for (const fact of [vaelUnar.domain, vaelUnar.age, vaelUnar.power, vaelUnar.origin]) {
      expect(fact.revealed).toBe(false);
    }
    expect(vaelUnar.divineOrder).toBeNull();
    expect(vaelUnar.gameplay.summonable).toBe(false);
    expect(vaelUnar.gameplay.recruitableAsCompanion).toBe(false);
    expect(vaelUnar.gameplay.showPowerLevel).toBe(false);
    expect(vaelUnar.visibility).toBe("sealed");
  });
});

describe("sealed visual direction", () => {
  it("keeps Aevaryn visual direction out of public visual profiles", () => {
    expect(publicDump).not.toContain(aevarynVisual.essence);
    expect(Object.keys(aevarynVisual.orders)).toHaveLength(12);
  });
});
