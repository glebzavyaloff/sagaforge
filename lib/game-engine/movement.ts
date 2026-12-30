/**
 * Deterministic tactical-grid movement for D&D 5e (2014).
 *
 * One square represents 5 feet. Diagonal movement costs 5 feet, as in the
 * standard 5e grid rule. The optional DMG alternating-diagonal rule is not
 * enabled here. The AI may propose a path; this module validates it.
 */

export type Point = { x: number; y: number };
export type Terrain = "normal" | "difficult" | "blocked";

export type BattleMap = {
  width: number;
  height: number;
  terrain?: Record<string, Terrain>;
  occupied?: Point[];
};

export type MovementResult = {
  legal: boolean;
  cost: number;
  reason?:
    | "invalid_map"
    | "invalid_movement"
    | "out_of_bounds"
    | "not_adjacent"
    | "blocked"
    | "occupied"
    | "insufficient_movement";
};

export type MovementPathResult = MovementResult & { path?: Point[] };

export type MovementOptions = { ignoreOccupied?: boolean };

const keyOf = ({ x, y }: Point) => `${x},${y}`;
const samePoint = (a: Point, b: Point) => a.x === b.x && a.y === b.y;

function validMap(map: BattleMap): boolean {
  return Number.isInteger(map.width) && map.width > 0 &&
    Number.isInteger(map.height) && map.height > 0;
}

function validMovement(value: number): boolean {
  return Number.isInteger(value) && value >= 0;
}

function inBounds(point: Point, map: BattleMap): boolean {
  return Number.isInteger(point.x) && Number.isInteger(point.y) &&
    point.x >= 0 && point.y >= 0 && point.x < map.width && point.y < map.height;
}

function terrainAt(point: Point, map: BattleMap): Terrain {
  return map.terrain?.[keyOf(point)] ?? "normal";
}

function stepCost(point: Point, map: BattleMap): number {
  return terrainAt(point, map) === "difficult" ? 10 : 5;
}

function isOccupied(point: Point, map: BattleMap): boolean {
  return (map.occupied ?? []).some((cell) => samePoint(cell, point));
}

/**
 * A diagonal step cannot squeeze through a corner where both orthogonal
 * neighbouring cells are blocked by terrain.
 */
function cutsBlockedCorner(from: Point, to: Point, map: BattleMap): boolean {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (dx === 0 || dy === 0) return false;
  const horizontal = { x: from.x + dx, y: from.y };
  const vertical = { x: from.x, y: from.y + dy };
  return terrainAt(horizontal, map) === "blocked" &&
    terrainAt(vertical, map) === "blocked";
}

function validateMapAndMovement(map: BattleMap, maxMovement: number): MovementResult | null {
  if (!validMap(map)) return { legal: false, cost: 0, reason: "invalid_map" };
  if (!validMovement(maxMovement)) return { legal: false, cost: 0, reason: "invalid_movement" };
  return null;
}

/** Returns the cost of a supplied path, or the first rule that makes it illegal. */
export function getMovementCost(
  path: Point[],
  map: BattleMap,
  maxMovement: number,
  options: MovementOptions = {},
): MovementResult {
  const invalid = validateMapAndMovement(map, maxMovement);
  if (invalid) return invalid;
  if (!Array.isArray(path)) return { legal: false, cost: 0, reason: "out_of_bounds" };
  if (path.length === 0) return { legal: true, cost: 0 };
  if (!inBounds(path[0], map)) return { legal: false, cost: 0, reason: "out_of_bounds" };

  let cost = 0;
  for (let i = 1; i < path.length; i += 1) {
    const previous = path[i - 1];
    const current = path[i];
    if (!inBounds(current, map)) return { legal: false, cost, reason: "out_of_bounds" };

    const dx = Math.abs(current.x - previous.x);
    const dy = Math.abs(current.y - previous.y);
    if (dx > 1 || dy > 1 || (dx === 0 && dy === 0)) {
      return { legal: false, cost, reason: "not_adjacent" };
    }
    if (terrainAt(current, map) === "blocked" || cutsBlockedCorner(previous, current, map)) {
      return { legal: false, cost, reason: "blocked" };
    }
    if (!options.ignoreOccupied && isOccupied(current, map)) {
      return { legal: false, cost, reason: "occupied" };
    }

    cost += stepCost(current, map);
    if (cost > maxMovement) {
      return { legal: false, cost, reason: "insufficient_movement" };
    }
  }
  return { legal: true, cost };
}

/** Lists all cells reachable this turn, ordered by y then x for stable UI output. */
export function getReachableCells(
  start: Point,
  map: BattleMap,
  maxMovement: number,
  options: MovementOptions = {},
): Point[] {
  if (validateMapAndMovement(map, maxMovement) || !inBounds(start, map)) return [];

  const queue: Array<{ point: Point; cost: number }> = [{ point: start, cost: 0 }];
  const bestCost = new Map<string, number>([[keyOf(start), 0]]);
  const directions = [
    [-1, -1], [0, -1], [1, -1],
    [-1, 0],             [1, 0],
    [-1, 1],  [0, 1],  [1, 1],
  ];

  for (let cursor = 0; cursor < queue.length; cursor += 1) {
    const current = queue[cursor];
    for (const [dx, dy] of directions) {
      const next = { x: current.point.x + dx, y: current.point.y + dy };
      if (!inBounds(next, map) || terrainAt(next, map) === "blocked") continue;
      if (cutsBlockedCorner(current.point, next, map)) continue;
      if (!options.ignoreOccupied && isOccupied(next, map)) continue;

      const nextCost = current.cost + stepCost(next, map);
      const key = keyOf(next);
      if (nextCost > maxMovement || nextCost >= (bestCost.get(key) ?? Infinity)) continue;
      bestCost.set(key, nextCost);
      queue.push({ point: next, cost: nextCost });
    }
  }

  return [...bestCost.entries()]
    .filter(([, cost]) => cost > 0)
    .map(([key]) => {
      const [x, y] = key.split(",").map(Number);
      return { x, y };
    })
    .sort((a, b) => a.y - b.y || a.x - b.x);
}

/** Finds a least-cost legal path to a destination using deterministic tie-breaking. */
export function findMovementPath(
  start: Point,
  destination: Point,
  map: BattleMap,
  maxMovement: number,
  options: MovementOptions = {},
): MovementPathResult {
  const invalid = validateMapAndMovement(map, maxMovement);
  if (invalid) return invalid;
  if (!inBounds(start, map) || !inBounds(destination, map)) {
    return { legal: false, cost: 0, reason: "out_of_bounds" };
  }
  if (samePoint(start, destination)) return { legal: true, cost: 0, path: [start] };
  if (terrainAt(destination, map) === "blocked") return { legal: false, cost: 0, reason: "blocked" };
  if (!options.ignoreOccupied && isOccupied(destination, map)) {
    return { legal: false, cost: 0, reason: "occupied" };
  }

  const queue: Array<{ point: Point; cost: number; path: Point[] }> = [
    { point: start, cost: 0, path: [start] },
  ];
  const bestCost = new Map<string, number>([[keyOf(start), 0]]);
  const directions = [
    [-1, -1], [0, -1], [1, -1],
    [-1, 0],             [1, 0],
    [-1, 1],  [0, 1],  [1, 1],
  ];

  while (queue.length > 0) {
    queue.sort((a, b) => a.cost - b.cost ||
      a.point.y - b.point.y || a.point.x - b.point.x);
    const current = queue.shift()!;
    if (current.cost !== bestCost.get(keyOf(current.point))) continue;
    if (samePoint(current.point, destination)) {
      return { legal: true, cost: current.cost, path: current.path };
    }
    for (const [dx, dy] of directions) {
      const next = { x: current.point.x + dx, y: current.point.y + dy };
      if (!inBounds(next, map) || terrainAt(next, map) === "blocked") continue;
      if (cutsBlockedCorner(current.point, next, map)) continue;
      if (!options.ignoreOccupied && isOccupied(next, map)) continue;

      const nextCost = current.cost + stepCost(next, map);
      const key = keyOf(next);
      if (nextCost > maxMovement || nextCost >= (bestCost.get(key) ?? Infinity)) continue;
      bestCost.set(key, nextCost);
      queue.push({ point: next, cost: nextCost, path: [...current.path, next] });
    }
  }

  return { legal: false, cost: 0, reason: "insufficient_movement" };
}
