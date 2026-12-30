import { describe, expect, it } from "vitest";
import {
  getGameMapCellCount,
  MAX_GAME_MAP_DIMENSION,
  MIN_GAME_MAP_DIMENSION,
  parseGameMapDimensions,
} from "@/lib/game-engine/map-dimensions";

describe("game map dimensions", () => {
  it("accepts rectangular maps and returns normalized dimensions", () => {
    expect(parseGameMapDimensions(30, 20)).toEqual({ width: 30, height: 20 });
    expect(getGameMapCellCount(parseGameMapDimensions(30, 20))).toBe(600);
  });

  it("accepts the supported minimum and maximum dimensions", () => {
    expect(parseGameMapDimensions(MIN_GAME_MAP_DIMENSION, MIN_GAME_MAP_DIMENSION)).toEqual({ width: 1, height: 1 });
    expect(parseGameMapDimensions(MAX_GAME_MAP_DIMENSION, MAX_GAME_MAP_DIMENSION)).toEqual({ width: 200, height: 200 });
  });

  it.each([
    [0, 20], [20, 0], [201, 20], [20, 201], [-1, 20], [20, -1],
    [1.5, 20], [20, 1.5], ["20", 20], [20, "20"], [Number.NaN, 20],
  ])("rejects invalid dimensions %s×%s", (width, height) => {
    expect(() => parseGameMapDimensions(width, height)).toThrow("Размеры карты");
  });
});
