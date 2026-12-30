export interface ApiErrorResponse {
  status: number;
  message: string;
}

function postgresErrorCode(error: unknown): string | null {
  if (!error || typeof error !== "object" || !("code" in error)) return null;
  return typeof error.code === "string" ? error.code : null;
}

/** Maps known PostgreSQL errors from the atomic combatant RPC to safe HTTP responses. */
export function mapCombatantDatabaseError(error: unknown): ApiErrorResponse | null {
  switch (postgresErrorCode(error)) {
    case "40001":
      return { status: 409, message: "Игровая сессия уже изменилась. Обнови её и повтори добавление." };
    case "42501":
      return { status: 403, message: "Добавлять боевых участников может только мастер" };
    case "P0002":
      return { status: 404, message: "Игровая сессия не найдена" };
    case "55000":
      return { status: 409, message: "Игровая сессия не активна" };
    case "23505":
      return { status: 409, message: "Клетка карты уже занята или участник уже добавлен" };
    case "22023":
    case "22003":
    case "22P02":
      return { status: 400, message: "Некорректные данные боевого участника" };
    default:
      return null;
  }
}
