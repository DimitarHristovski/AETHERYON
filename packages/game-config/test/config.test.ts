import { describe, expect, it } from "vitest";
import { civilizations, resources } from "../src/index";

describe("game config", () => {
  it("defines the foundational resources plus one racial resource per race", () => {
    expect(resources.filter((r) => !r.race)).toHaveLength(12);
    expect(resources.filter((r) => r.race)).toHaveLength(12);
    expect(resources.find((r) => r.id === "population")?.kind).toBe("capacity");
  });

  it("starts Valdoria with a Town Hall, five workers and two scouts", () => {
    const v = civilizations.valdoria!;
    expect(v.start.building).toBe("town-hall");
    expect(v.start.units).toEqual([
      { unit: "worker", count: 5 },
      { unit: "scout", count: 2 },
    ]);
  });
});
