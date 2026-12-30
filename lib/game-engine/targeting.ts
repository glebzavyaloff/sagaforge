/**
 * Grid range and line-of-sight validation for SagaForge Engine.
 * Baseline: D&D 5e (2014), 5-foot tactical squares.
 * This module handles single-cell tokens; Large+ footprint rules are not included yet.
 */
import type { BattleMap, Point } from "./movement";

export type TargetRange = number | "touch" | "self";

export type TargetValidation =
  | { legal: true; distance: number }
  | {
      legal: false;
      distance: number;
      reason: "out_of_bounds" | "out_of_range" | "line_of_sight_blocked" | "invalid_range";
    };

const keyOf = (point: Point): string => `${point.x},${point.y}`;

function isInside(point: Point, map: BattleMap): boolean {
  return Number.isInteger(point.x) && Number.isInteger(point.y) &&
    point.x >= 0 && point.y >= 0 && point.x < map.width && point.y < map.height;
}

/**
 * Distance between two single-cell spaces using the 5e grid convention:
 * each diagonal square costs 5 feet (no alternating 5/10-foot diagonals).
 */
export function getGridDistance(from: Point, to: Point): number {
  if (![from.x, from.y, to.x, to.y].every(Number.isInteger)) {
    throw new RangeError("Grid coordinates must be integers");
  }
  return Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y)) * 5;
}

/**
 * Returns intermediate grid cells crossed by a line using Bresenham's algorithm.
 * The origin and destination cells are excluded from the result.
 */
export function getLineCells(from: Point, to: Point): Point[] {
  if (![from.x, from.y, to.x, to.y].every(Number.isInteger)) {
    throw new RangeError("Grid coordinates must be integers");
  }

  const cells: Point[] = [];
  let x = from.x;
  let y = from.y;
  const dx = Math.abs(to.x - from.x);
  const dy = Math.abs(to.y - from.y);
  const sx = from.x < to.x ? 1 : -1;
  const sy = from.y < to.y ? 1 : -1;
  let error = dx - dy;

  while (x !== to.x || y !== to.y) {
    const twiceError = 2 * error;
    if (twiceError > -dy) {
      error -= dy;
      x += sx;
    }
    if (twiceError < dx) {
      error += dx;
      y += sy;
    }
    if (x === to.x && y === to.y) break;
    cells.push({ x, y });
  }
  return cells;
}

/** Checks whether an intermediate blocked terrain cell obstructs a straight line. */
export function hasLineOfSight(map: BattleMap, from: Point, to: Point): boolean {
  if (!isInside(from, map) || !isInside(to, map)) return false;
  return getLineCells(from, to).every((cell) => map.terrain?.[keyOf(cell)] !== "blocked");
}

/**
 * Validates range and (by default) line of sight for a selected target.
 * `self` only permits the caster's own cell; `touch` permits an adjacent cell.
 */
export function validateTarget(
  map: BattleMap,
  origin: Point,
  target: Point,
  range: TargetRange,
  options: { requireLineOfSight?: boolean } = {},
): TargetValidation {
  if (!isInside(origin, map) || !isInside(target, map)) {
    return { legal: false, distance: 0, reason: "out_of_bounds" };
  }

  const distance = getGridDistance(origin, target);
  if (range === "self") {
    if (distance !== 0) return { legal: false, distance, reason: "out_of_range" };
  } else if (range === "touch") {
    if (distance > 5) return { legal: false, distance, reason: "out_of_range" };
  } else {
    if (!Number.isFinite(range) || range < 0) {
      return { legal: false, distance, reason: "invalid_range" };
    }
    if (distance > range) return { legal: false, distance, reason: "out_of_range" };
  }

  if (options.requireLineOfSight !== false && !hasLineOfSight(map, origin, target)) {
    return { legal: false, distance, reason: "line_of_sight_blocked" };
  }

  return { legal: true, distance };
}

/** Returns all map cells whose grid distance from the center is within a radius. */
export function getRadiusAreaCells(center: Point, radiusFeet: number, map: BattleMap): Point[] {
  if (!Number.isFinite(radiusFeet) || radiusFeet < 0) {
    throw new RangeError("Area radius must be a non-negative number");
  }
  if (!isInside(center, map)) return [];

  const radiusInSquares = Math.floor(radiusFeet / 5);
  const cells: Point[] = [];
  const minX = Math.max(0, center.x - radiusInSquares);
  const maxX = Math.min(map.width - 1, center.x + radiusInSquares);
  const minY = Math.max(0, center.y - radiusInSquares);
  const maxY = Math.min(map.height - 1, center.y + radiusInSquares);

  for (let y = minY; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      const point = { x, y };
      if (getGridDistance(center, point) <= radiusFeet) cells.push(point);
    }
  }
  return cells;
}
