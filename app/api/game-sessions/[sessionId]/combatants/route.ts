import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/currentUser";
import {
  addGameCombatantAtomic,
  getCampaignMembership,
  getGameSessionCombatantContext,
} from "@/lib/db/gameSessions";
import { parseNonPlayerCombatantRequest } from "@/lib/game-engine/combatant-input";
import { mapCombatantDatabaseError } from "@/lib/game-engine/combatant-api-errors";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ sessionId: string }> },
) {
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Не авторизован" }, { status: 401 });

    const { sessionId } = await params;
    if (!UUID_PATTERN.test(sessionId)) {
      return NextResponse.json({ error: "Некорректный ID игровой сессии" }, { status: 400 });
    }

    const session = await getGameSessionCombatantContext(sessionId);
    if (!session) return NextResponse.json({ error: "Игровая сессия не найдена" }, { status: 404 });

    const membership = await getCampaignMembership(session.campaign_id, user.id);
    if (!membership) return NextResponse.json({ error: "Нет доступа к игровой сессии" }, { status: 403 });
    if (membership.role !== "master") {
      return NextResponse.json({ error: "Добавлять боевых участников может только мастер" }, { status: 403 });
    }
    if (session.status !== "active") {
      return NextResponse.json({ error: "Игровая сессия не активна" }, { status: 409 });
    }
    if (!Number.isSafeInteger(session.state_version) || session.state_version < 0) {
      throw new Error("Game session state_version is outside the safe integer range");
    }

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Тело запроса должно быть корректным JSON" }, { status: 400 });
    }

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "Тело запроса должно быть объектом" }, { status: 400 });
    }
    const input = body as Record<string, unknown>;
    const expectedVersion = input.expectedVersion;
    if (typeof expectedVersion !== "number" || !Number.isSafeInteger(expectedVersion) || expectedVersion < 0) {
      return NextResponse.json({ error: "expectedVersion должен быть неотрицательным целым числом" }, { status: 400 });
    }

    if (expectedVersion !== session.state_version) {
      return NextResponse.json(
        { error: "Игровая сессия уже изменилась. Обнови её и повтори добавление." },
        { status: 409 },
      );
    }

    let parsed: ReturnType<typeof parseNonPlayerCombatantRequest>;
    try {
      parsed = parseNonPlayerCombatantRequest(body, {
        id: randomUUID(),
        mapWidth: session.map_width,
        mapHeight: session.map_height,
      });
    } catch (error) {
      return NextResponse.json(
        { error: error instanceof Error ? error.message : "Некорректные данные боевого участника" },
        { status: 400 },
      );
    }

    const result = await addGameCombatantAtomic(
      sessionId,
      expectedVersion,
      user.id,
      parsed,
    );

    return NextResponse.json({ data: result }, { status: 201 });
  } catch (error) {
    const mapped = mapCombatantDatabaseError(error);
    if (mapped) return NextResponse.json({ error: mapped.message }, { status: mapped.status });

    console.error("POST game combatant failed:", error);
    return NextResponse.json({ error: "Не удалось добавить боевого участника" }, { status: 500 });
  }
}
