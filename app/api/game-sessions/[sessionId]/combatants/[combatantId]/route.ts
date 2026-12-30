import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/currentUser";
import { getCampaignMembership, getGameSessionCombatantContext, removeGameCombatantAtomic, finishGameCombatIfNoHostilesAtomic } from "@/lib/db/gameSessions";
import { createServerClient } from "@/lib/supabase/server";
import { isCombatantHostile } from "@/lib/game-engine/combatant-status";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ sessionId: string; combatantId: string }> },
) {
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Не авторизован" }, { status: 401 });
    const { sessionId, combatantId } = await params;
    if (!UUID.test(sessionId) || !UUID.test(combatantId)) {
      return NextResponse.json({ error: "Некорректный ID сессии или участника" }, { status: 400 });
    }
    const session = await getGameSessionCombatantContext(sessionId);
    if (!session) return NextResponse.json({ error: "Сессия не найдена" }, { status: 404 });
    if (session.status !== "active") return NextResponse.json({ error: "Сессия неактивна" }, { status: 409 });
    const membership = await getCampaignMembership(session.campaign_id, user.id);
    if (!membership || membership.role !== "master") {
      return NextResponse.json({ error: "Убирать участников может только мастер" }, { status: 403 });
    }
    let body: unknown;
    try { body = await _req.json(); } catch { return NextResponse.json({ error: "Некорректный JSON" }, { status: 400 }); }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "Тело запроса должно быть объектом" }, { status: 400 });
    }
    const expectedVersion = (body as Record<string, unknown>).expectedVersion;
    if (!Number.isSafeInteger(expectedVersion) || (expectedVersion as number) < 0) {
      return NextResponse.json({ error: "expectedVersion должен быть неотрицательным целым числом" }, { status: 400 });
    }
    if (expectedVersion !== session.state_version) {
      return NextResponse.json({ error: "Игровая сессия уже изменилась. Обнови её." }, { status: 409 });
    }
    const db = createServerClient();
    const { data: target, error: targetError } = await db.from("game_combatants")
      .select("entity_type,resources,stat_block").eq("session_id", sessionId).eq("id", combatantId).maybeSingle();
    if (targetError) throw targetError;
    const data = await removeGameCombatantAtomic({ sessionId, combatantId, expectedVersion: expectedVersion as number, actorUserId: user.id });
    let combatEnd = null;
    if (target && session.mode === "combat" && isCombatantHostile({
      entityType: target.entity_type,
      hitPoints: Number(target.stat_block?.hitPoints ?? 0),
      combatSide: target.resources?.combat_side,
    })) {
      combatEnd = await finishGameCombatIfNoHostilesAtomic({
        sessionId, expectedVersion: Number(data.state_version), actorUserId: user.id,
      });
    }
    return NextResponse.json({ data: { ...data, ...(combatEnd ? { combatEnd } : {}) } });
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
    const mapped: Record<string, { status: number; message: string }> = {
      "40001": { status: 409, message: "Игровое состояние изменилось. Обнови сессию." },
      "42501": { status: 403, message: "Убирать участников может только мастер." },
      P0002: { status: 404, message: "Участник или сессия не найдены." },
      "55000": { status: 409, message: "Игровая сессия неактивна." },
    };
    if (mapped[code]) return NextResponse.json({ error: mapped[code].message }, { status: mapped[code].status });
    console.error("DELETE game combatant failed:", error);
    return NextResponse.json({ error: "Не удалось убрать участника" }, { status: 500 });
  }
}
