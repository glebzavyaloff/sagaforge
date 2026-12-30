import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/currentUser";
import { getCampaignMembership, getGameSessionCombatantContext } from "@/lib/db/gameSessions";
import { endGameTurnAtomic } from "@/lib/db/gameSessions";
import { createServerClient } from "@/lib/supabase/server";


const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function postgresCode(error: unknown): string | null {
  return error && typeof error === "object" && "code" in error && typeof error.code === "string" ? error.code : null;
}
function mapError(error: unknown) {
  switch (postgresCode(error)) {
    case "40001": return { status: 409, message: "Игровое состояние изменилось. Обнови сессию." };
    case "42501": return { status: 403, message: "Недостаточно прав для этого действия." };
    case "P0002": return { status: 404, message: "Сессия или участник не найдены." };
    case "55000": return { status: 409, message: "Бой уже начат или сессия неактивна." };
    case "22023": return { status: 400, message: "Недостаточно участников или некорректные данные инициативы." };
    default: return null;
  }
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ sessionId: string }> },
) {
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Не авторизован" }, { status: 401 });
    const { sessionId } = await params;
    if (!UUID_PATTERN.test(sessionId)) return NextResponse.json({ error: "Некорректный ID сессии" }, { status: 400 });

    let body: unknown;
    try { body = await req.json(); } catch { return NextResponse.json({ error: "Некорректный JSON" }, { status: 400 }); }
    if (!body || typeof body !== "object" || Array.isArray(body)) return NextResponse.json({ error: "Тело запроса должно быть объектом" }, { status: 400 });
    const expectedVersion = (body as Record<string, unknown>).expectedVersion;
    if (typeof expectedVersion !== "number" || !Number.isSafeInteger(expectedVersion) || expectedVersion < 0) {
      return NextResponse.json({ error: "expectedVersion должен быть неотрицательным целым числом" }, { status: 400 });
    }
    const session = await getGameSessionCombatantContext(sessionId);
    if (!session) return NextResponse.json({ error: "Сессия не найдена" }, { status: 404 });
    if (session.status !== "active") return NextResponse.json({ error: "Сессия неактивна" }, { status: 409 });
    if (session.state_version !== expectedVersion) return NextResponse.json({ error: "Версия сессии устарела" }, { status: 409 });
    const membership = await getCampaignMembership(session.campaign_id, user.id);
    if (!membership) return NextResponse.json({ error: "Нет доступа к сессии" }, { status: 403 });

    if (session.mode === "combat" && session.active_combatant_id) {
      const db = createServerClient();
      const { data: active, error: activeError } = await db.from("game_combatants")
        .select("id,entity_type,stat_block,resources")
        .eq("id", session.active_combatant_id).eq("session_id", sessionId).maybeSingle();
      if (activeError) throw activeError;
      if (active?.entity_type === "player" && Number(active.stat_block?.hitPoints) === 0) {
        const deathState = active.resources?.death_saves as Record<string, unknown> | undefined;
        if (deathState?.status !== "stable" && deathState?.status !== "dead") {
          const turnKey = `${session.current_round ?? 1}:${session.current_turn_index ?? 0}:${active.id}`;
          if (active.resources?.death_save_turn_key !== turnKey) {
            return NextResponse.json({ error: "Перед завершением хода необходимо выполнить спасбросок от смерти." }, { status: 409 });
          }
        }
      }
    }

    const result = await endGameTurnAtomic({ sessionId, expectedVersion, actorUserId: user.id });
    return NextResponse.json({ data: result });
  } catch (error) {
    const mapped = mapError(error);
    if (mapped) return NextResponse.json({ error: mapped.message }, { status: mapped.status });
    console.error("POST end game turn failed:", error);
    return NextResponse.json({ error: "Не удалось завершить ход" }, { status: 500 });
  }
}
