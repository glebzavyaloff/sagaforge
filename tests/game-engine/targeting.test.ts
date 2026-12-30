import { describe, expect, it } from "vitest";
import {
  getGridDistance,
  getLineCells,
  getRadiusAreaCells,
  hasLineOfSight,
  validateTarget,
} from "../../lib/game-engine/targeting";
import type { BattleMap } from "../../lib/game-engine/movement";

const map: BattleMap = { width: 10, height: 10 };

describe("grid targeting", () => {
  it("uses 5 feet for each diagonal square", () => {
    expect(getGridDistance({ x: 1, y: 1 }, { x: 4, y: 5 })).toBe(20);
  });

  it("rejects non-integer grid coordinates", () => {
    expect(() => getGridDistance({ x: 0.5, y: 0 }, { x: 1, y: 1 })).toThrow();
  });

  it("lists only intermediate cells on a line", () => {
    expect(getLineCells({ x: 0, y: 0 }, { x: 3, y: 0 })).toEqual([
      { x: 1, y: 0 }, { x: 2, y: 0 },
    ]);
  });

  it("blocks line of sight through blocked terrain", () => {
    const blockedMap: BattleMap = { ...map, terrain: { "2,1": "blocked" } };
    expect(hasLineOfSight(blockedMap, { x: 0, y: 1 }, { x: 4, y: 1 })).toBe(false);
    expect(hasLineOfSight(map, { x: 0, y: 1 }, { x: 4, y: 1 })).toBe(true);
  });

  it("validates numeric range, touch and self targeting", () => {
    expect(validateTarget(map, { x: 1, y: 1 }, { x: 4, y: 1 }, 15).legal).toBe(true);
    expect(validateTarget(map, { x: 1, y: 1 }, { x: 5, y: 1 }, 15)).toMatchObject({
      legal: false, reason: "out_of_range", distance: 20,
    });
    expect(validateTarget(map, { x: 1, y: 1 }, { x: 2, y: 2 }, "touch").legal).toBe(true);
    expect(validateTarget(map, { x: 1, y: 1 }, { x: 2, y: 2 }, "self").legal).toBe(false);
    expect(validateTarget(map, { x: 1, y: 1 }, { x: 1, y: 1 }, "self").legal).toBe(true);
  });

  it("can skip line-of-sight checks when explicitly requested", () => {
    const blockedMap: BattleMap = { ...map, terrain: { "2,1": "blocked" } };
    expect(validateTarget(blockedMap, { x: 0, y: 1 }, { x: 4, y: 1 }, 30).legal).toBe(false);
    expect(validateTarget(blockedMap, { x: 0, y: 1 }, { x: 4, y: 1 }, 30, {
      requireLineOfSight: false,
    }).legal).toBe(true);
  });

  it("returns cells within a radius, clipped to map bounds", () => {
    expect(getRadiusAreaCells({ x: 0, y: 0 }, 5, map)).toEqual([
      { x: 0, y: 0 }, { x: 1, y: 0 },
      { x: 0, y: 1 }, { x: 1, y: 1 },
    ]);
  });
});
