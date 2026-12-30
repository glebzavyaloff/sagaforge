import { describe, expect, it } from "vitest";
import {
  findMovementPath,
  getMovementCost,
  getReachableCells,
  type BattleMap,
} from "@/lib/game-engine/movement";

const map: BattleMap = { width: 5, height: 5 };

describe("game engine movement", () => {
  it("charges 5 feet for each normal square, including diagonals", () => {
    expect(getMovementCost([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 1 }], map, 30))
      .toEqual({ legal: true, cost: 10 });
  });

  it("charges 10 feet to enter difficult terrain", () => {
    const terrainMap: BattleMap = { ...map, terrain: { "1,0": "difficult" } };
    expect(getMovementCost([{ x: 0, y: 0 }, { x: 1, y: 0 }], terrainMap, 30))
      .toEqual({ legal: true, cost: 10 });
  });

  it("rejects blocked and occupied cells", () => {
    const blockedMap: BattleMap = { ...map, terrain: { "1,0": "blocked" } };
    expect(getMovementCost([{ x: 0, y: 0 }, { x: 1, y: 0 }], blockedMap, 30).reason).toBe("blocked");
    const occupiedMap: BattleMap = { ...map, occupied: [{ x: 1, y: 0 }] };
    expect(getMovementCost([{ x: 0, y: 0 }, { x: 1, y: 0 }], occupiedMap, 30).reason).toBe("occupied");
  });

  it("rejects a path that exceeds the creature's movement", () => {
    expect(getMovementCost([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }], map, 5))
      .toMatchObject({ legal: false, reason: "insufficient_movement" });
  });

  it("rejects non-adjacent steps and coordinates outside the map", () => {
    expect(getMovementCost([{ x: 0, y: 0 }, { x: 2, y: 0 }], map, 30).reason).toBe("not_adjacent");
    expect(getMovementCost([{ x: 0, y: 0 }, { x: 5, y: 0 }], map, 30).reason).toBe("out_of_bounds");
  });

  it("returns cells reachable within movement", () => {
    const reachable = getReachableCells({ x: 2, y: 2 }, map, 5);
    expect(reachable).toHaveLength(8);
    expect(reachable).toContainEqual({ x: 1, y: 1 });
    expect(reachable).not.toContainEqual({ x: 0, y: 0 });
  });

  it("does not allow diagonal movement through a fully blocked corner", () => {
    const cornerMap: BattleMap = {
      width: 3,
      height: 3,
      terrain: { "1,0": "blocked", "0,1": "blocked" },
    };
    expect(getMovementCost([{ x: 0, y: 0 }, { x: 1, y: 1 }], cornerMap, 30))
      .toMatchObject({ legal: false, reason: "blocked" });
  });

  it("rejects invalid map dimensions and movement budgets", () => {
    expect(getMovementCost([{ x: 0, y: 0 }], { width: 0, height: 5 }, 30).reason)
      .toBe("invalid_map");
    expect(getReachableCells({ x: 0, y: 0 }, map, -5)).toEqual([]);
  });

  it("finds a least-cost path and avoids difficult terrain when cheaper", () => {
    const terrainMap: BattleMap = {
      width: 3,
      height: 2,
      terrain: { "1,0": "difficult" },
    };
    const result = findMovementPath({ x: 0, y: 0 }, { x: 2, y: 0 }, terrainMap, 20);
    expect(result.legal).toBe(true);
    expect(result.cost).toBe(10);
    expect(result.path).toEqual([
      { x: 0, y: 0 },
      { x: 1, y: 1 },
      { x: 2, y: 0 },
    ]);
  });

  it("returns a clear failure when destination is occupied", () => {
    const occupiedMap: BattleMap = { ...map, occupied: [{ x: 1, y: 0 }] };
    expect(findMovementPath({ x: 0, y: 0 }, { x: 1, y: 0 }, occupiedMap, 30))
      .toMatchObject({ legal: false, reason: "occupied" });
  });
});
