import { randomInt } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/currentUser";
import { createServerClient } from "@/lib/supabase/server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function mappedError(error: unknown) {
  const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
  const errors: Record<string, { status: number; message: string }> = {
    "40001": { status: 409, message: "Игровое состояние изменилось. Обнови сессию." },
    "42501": { status: 403, message: "Недостаточно прав для спасброска." },
    P0002: { status: 404, message: "Сессия или персонаж не найдены." },
    "55000": { status: 409, message: "Сейчас нельзя выполнить спасбросок от смерти." },
    "22023": { status: 400, message: "Некорректные данные спасброска." },
  };
  return errors[code] ?? null;
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ sessionId: string }> },
) {
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Не авторизован" }, { status: 401 });
    const { sessionId } = await params;
    if (!UUID.test(sessionId)) return NextResponse.json({ error: "Некорректный ID сессии" }, { status: 400 });

    let body: unknown;
    try { body = await req.json(); }
    catch { return NextResponse.json({ error: "Некорректный JSON" }, { status: 400 }); }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "Тело запроса должно быть объектом" }, { status: 400 });
    }
    const expectedVersion = (body as Record<string, unknown>).expectedVersion;
    if (typeof expectedVersion !== "number" || !Number.isSafeInteger(expectedVersion) || expectedVersion < 0) {
      return NextResponse.json({ error: "expectedVersion должен быть неотрицательным целым числом" }, { status: 400 });
    }

    const db = createServerClient();
    const { data: session, error: sessionError } = await db.from("game_sessions")
      .select("id,campaign_id,status,mode,state_version,active_combatant_id")
      .eq("id", sessionId).maybeSingle();
    if (sessionError) throw sessionError;
    if (!session) return NextResponse.json({ error: "Сессия не найдена" }, { status: 404 });
    if (session.status !== "active" || session.mode !== "combat" || !session.active_combatant_id) {
      return NextResponse.json({ error: "Нет активного боя" }, { status: 409 });
    }
    if (session.state_version !== expectedVersion) return NextResponse.json({ error: "Версия сессии устарела" }, { status: 409 });

    const { data: member, error: memberError } = await db.from("campaign_members")
      .select("role,character_id").eq("campaign_id", session.campaign_id).eq("user_id", user.id).maybeSingle();
    if (memberError) throw memberError;
    if (!member) return NextResponse.json({ error: "Нет доступа к сессии" }, { status: 403 });

    const { data: combatant, error: combatantError } = await db.from("game_combatants")
      .select("id,character_id,entity_type,stat_block,resources")
      .eq("id", session.active_combatant_id).eq("session_id", sessionId).maybeSingle();
    if (combatantError) throw combatantError;
    if (!combatant) return NextResponse.json({ error: "Активный участник не найден" }, { status: 404 });
    if (combatant.entity_type !== "player") return NextResponse.json({ error: "Спасброски от смерти доступны только персонажам игроков" }, { status: 409 });
    if (member.role !== "master" && (member.character_id !== combatant.character_id || !member.character_id)) {
      return NextResponse.json({ error: "Можно бросать спасбросок только за своего персонажа" }, { status: 403 });
    }
    if (Number(combatant.stat_block?.hitPoints) !== 0) {
      return NextResponse.json({ error: "Персонаж должен иметь 0 HP для спасброска от смерти" }, { status: 409 });
    }
    const savedState = combatant.resources?.death_saves as Record<string, unknown> | undefined;
    if (savedState?.status === "dead" || savedState?.status === "stable") {
      return NextResponse.json({ error: savedState.status === "dead" ? "Персонаж мёртв" : "Персонаж стабилизирован" }, { status: 409 });
    }

    const roll = randomInt(1, 21);
    const { data, error } = await db.rpc("resolve_player_death_save_atomic", {
      p_session_id: sessionId,
      p_combatant_id: combatant.id,
      p_expected_version: expectedVersion,
      p_actor_user_id: user.id,
      p_roll: roll,
    });
    if (error) throw error;
    return NextResponse.json({ data }, { status: 200 });
  } catch (error) {
    const mapped = mappedError(error);
    if (mapped) return NextResponse.json({ error: mapped.message }, { status: mapped.status });
    console.error("POST death save failed:", error);
    return NextResponse.json({ error: "Не удалось выполнить спасбросок от смерти" }, { status: 500 });
  }
}
