import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/currentUser";
import { createServerClient } from "@/lib/supabase/server";
import { endGameTurnAtomic, finishGameCombatIfNoHostilesAtomic } from "@/lib/db/gameSessions";
import { parseCombatantStateUpdate } from "@/lib/game-engine/combatant-state";
import { isCombatantHostile } from "@/lib/game-engine/combatant-status";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function mapError(error: unknown) {
  const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
  const errors: Record<string, { status: number; message: string }> = {
    "40001": { status: 409, message: "Игровое состояние изменилось. Обнови сессию." },
    "42501": { status: 403, message: "Изменять состояние участников может только мастер." },
    P0002: { status: 404, message: "Сессия или участник не найдены." },
    "55000": { status: 409, message: "Игровая сессия неактивна." },
    "22023": { status: 400, message: "Некорректные данные состояния участника." },
  };
  return errors[code] ?? null;
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ sessionId: string; combatantId: string }> },
) {
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Не авторизован" }, { status: 401 });

    const { sessionId, combatantId } = await params;
    if (!UUID.test(sessionId) || !UUID.test(combatantId)) {
      return NextResponse.json({ error: "Некорректный ID сессии или участника" }, { status: 400 });
    }

    let body: unknown;
    try { body = await req.json(); }
    catch { return NextResponse.json({ error: "Некорректный JSON" }, { status: 400 }); }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "Тело запроса должно быть объектом" }, { status: 400 });
    }

    const input = body as Record<string, unknown>;
    const expectedVersion = input.expectedVersion;
    if (!Number.isSafeInteger(expectedVersion) || (expectedVersion as number) < 0) {
      return NextResponse.json({ error: "expectedVersion должен быть неотрицательным целым числом" }, { status: 400 });
    }

    const db = createServerClient();
    const { data: session, error: sessionError } = await db
      .from("game_sessions")
      .select("id,campaign_id,status,state_version,mode,active_combatant_id")
      .eq("id", sessionId)
      .maybeSingle();
    if (sessionError) throw sessionError;
    if (!session) return NextResponse.json({ error: "Сессия не найдена" }, { status: 404 });
    if (session.status !== "active") return NextResponse.json({ error: "Сессия неактивна" }, { status: 409 });
    if (session.state_version !== expectedVersion) return NextResponse.json({ error: "Версия сессии устарела" }, { status: 409 });

    const { data: membership, error: membershipError } = await db
      .from("campaign_members")
      .select("role")
      .eq("campaign_id", session.campaign_id)
      .eq("user_id", user.id)
      .maybeSingle();
    if (membershipError) throw membershipError;
    if (!membership) return NextResponse.json({ error: "Нет доступа к игровой сессии" }, { status: 403 });
    if (membership.role !== "master") return NextResponse.json({ error: "Изменять HP и состояния может только мастер" }, { status: 403 });

    const { data: combatant, error: combatantError } = await db
      .from("game_combatants")
      .select("id,entity_type,stat_block,resources")
      .eq("session_id", sessionId)
      .eq("id", combatantId)
      .maybeSingle();
    if (combatantError) throw combatantError;
    if (!combatant) return NextResponse.json({ error: "Участник не найден" }, { status: 404 });

    const maxHitPoints = combatant.stat_block?.maxHitPoints;
    let update;
    try { update = parseCombatantStateUpdate(input, maxHitPoints); }
    catch (error) {
      return NextResponse.json({ error: error instanceof Error ? error.message : "Некорректное состояние" }, { status: 400 });
    }

    const { data, error } = await db.rpc("update_game_combatant_state_atomic", {
      p_session_id: sessionId,
      p_combatant_id: combatantId,
      p_expected_version: expectedVersion,
      p_actor_user_id: user.id,
      p_hit_points: update.hitPoints,
      p_temporary_hit_points: update.temporaryHitPoints,
      p_conditions: update.conditions,
    });
    if (error) throw error;

    // Defeated monsters/NPCs immediately yield the turn. Player characters at
    // 0 HP remain in initiative so their death-saving-throw turn is preserved.
    let turn = null;
    let combatEnd = null;
    if (session.mode === "combat" && update.hitPoints === 0 && isCombatantHostile({
      entityType: combatant.entity_type,
      hitPoints: update.hitPoints,
      combatSide: combatant.resources?.combat_side,
    })) {
      combatEnd = await finishGameCombatIfNoHostilesAtomic({
        sessionId, expectedVersion: Number(data.state_version), actorUserId: user.id,
      });
    }
    if (!combatEnd?.combat_ended && session.mode === "combat" && session.active_combatant_id === combatantId
      && combatant.entity_type !== "player" && update.hitPoints === 0) {
      turn = await endGameTurnAtomic({
        sessionId,
        expectedVersion: Number(combatEnd?.state_version ?? data.state_version),
        actorUserId: user.id,
      });
    }
    return NextResponse.json({ data: { ...data, ...(turn ? { turn } : {}), ...(combatEnd ? { combatEnd } : {}) } });
  } catch (error) {
    const mapped = mapError(error);
    if (mapped) return NextResponse.json({ error: mapped.message }, { status: mapped.status });
    console.error("POST combatant state update failed:", error);
    return NextResponse.json({ error: "Не удалось обновить состояние участника" }, { status: 500 });
  }
}
