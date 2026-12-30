import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/currentUser";
import {
  getCampaignMembership,
  getGameSessionCombatantContext,
} from "@/lib/db/gameSessions";
import { planNpcTurn } from "@/lib/game-engine/ai/npc-turn-planner";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ sessionId: string }> },
) {
  try {
    const user = await getCurrentUser();

    if (!user) {
      return NextResponse.json({ error: "Не авторизован" }, { status: 401 });
    }

    const { sessionId } = await params;

    if (!UUID_PATTERN.test(sessionId)) {
      return NextResponse.json({ error: "Некорректный ID сессии" }, { status: 400 });
    }

    let body: unknown;

    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Некорректный JSON" }, { status: 400 });
    }

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "Тело запроса должно быть объектом" }, { status: 400 });
    }

    const expectedVersion = (body as Record<string, unknown>).expectedVersion;

    if (
      typeof expectedVersion !== "number" ||
      !Number.isSafeInteger(expectedVersion) ||
      expectedVersion < 0
    ) {
      return NextResponse.json({ error: "Некорректный expectedVersion" }, { status: 400 });
    }

    const session = await getGameSessionCombatantContext(sessionId);

    if (!session) {
      return NextResponse.json({ error: "Сессия не найдена" }, { status: 404 });
    }

    if (session.status !== "active" || session.mode !== "combat") {
      return NextResponse.json({ error: "Нет активного боя" }, { status: 409 });
    }

    if (session.state_version !== expectedVersion) {
      return NextResponse.json({ error: "Версия сессии устарела" }, { status: 409 });
    }

    const membership = await getCampaignMembership(session.campaign_id, user.id);

    if (!membership || membership.role !== "master") {
      return NextResponse.json({ error: "Только мастер может запускать NPC-тактику" }, { status: 403 });
    }

    const plan = await planNpcTurn(sessionId);
    const latestSession = await getGameSessionCombatantContext(sessionId);

    if (
      !latestSession ||
      latestSession.status !== "active" ||
      latestSession.state_version !== expectedVersion ||
      latestSession.active_combatant_id !== plan.activeCombatantId
    ) {
      return NextResponse.json({ error: "Состояние боя изменилось во время планирования" }, { status: 409 });
    }

    return NextResponse.json({
      data: {
        ...plan,
        expectedVersion,
      },
    });
  } catch (error) {
    console.error("POST NPC turn plan failed:", error);
    return NextResponse.json(
      { error: "Не удалось построить план хода NPC" },
      { status: 500 },
    );
  }
}