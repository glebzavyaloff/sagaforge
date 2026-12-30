export const MIN_GAME_MAP_DIMENSION = 1;
export const MAX_GAME_MAP_DIMENSION = 200;

export interface GameMapDimensions {
  width: number;
  height: number;
}

/** Validate map dimensions at the API boundary before persisting a session. */
export function parseGameMapDimensions(width: unknown, height: unknown): GameMapDimensions {
  if (
    typeof width !== "number" || !Number.isSafeInteger(width) ||
    width < MIN_GAME_MAP_DIMENSION || width > MAX_GAME_MAP_DIMENSION ||
    typeof height !== "number" || !Number.isSafeInteger(height) ||
    height < MIN_GAME_MAP_DIMENSION || height > MAX_GAME_MAP_DIMENSION
  ) {
    throw new Error(`Размеры карты должны быть целыми числами от ${MIN_GAME_MAP_DIMENSION} до ${MAX_GAME_MAP_DIMENSION}`);
  }

  return { width, height };
}

export function getGameMapCellCount(dimensions: GameMapDimensions): number {
  return dimensions.width * dimensions.height;
}
