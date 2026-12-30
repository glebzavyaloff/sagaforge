import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/currentUser";
import {
  addGameCombatantAtomic,
  getCampaignCharacterForCombat,
  getCampaignMembership,
  getGameSessionCombatantContext,
} from "@/lib/db/gameSessions";
import { parsePlayerCharacterCombatantRequest } from "@/lib/game-engine/player-character-adapter";
import { getCharacterCombatProfile, saveCharacterCombatProfile } from "@/lib/db/combatProfiles";
import { getCharacterInventory } from "@/lib/db/characterInventory";
import { parseCharacterInventory } from "@/lib/game-engine/inventory";
import { synchronizePlayerCombatProfile } from "@/lib/game-engine/dnd5e2014/combat-profile-sync";
import { assertSupportedDnd5e2014Race, createInitialDnd5eCombatProfile } from "@/lib/game-engine/dnd5e2014/initial-combat-profile";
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
      return NextResponse.json({ error: "Добавлять персонажей в боевую сессию может только мастер" }, { status: 403 });
    }
    if (session.status !== "active") return NextResponse.json({ error: "Игровая сессия не активна" }, { status: 409 });
    if (!Number.isSafeInteger(session.state_version) || session.state_version < 0) {
      throw new Error("Game session state_version is outside the safe integer range");
    }

    let body: unknown;
    try { body = await req.json(); }
    catch { return NextResponse.json({ error: "Тело запроса должно быть корректным JSON" }, { status: 400 }); }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "Тело запроса должно быть объектом" }, { status: 400 });
    }
    const input = body as Record<string, unknown>;
    if (typeof input.expectedVersion !== "number" || !Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 0) {
      return NextResponse.json({ error: "expectedVersion должен быть неотрицательным целым числом" }, { status: 400 });
    }
    if (input.expectedVersion !== session.state_version) {
      return NextResponse.json({ error: "Игровая сессия уже изменилась. Обнови её и повтори добавление." }, { status: 409 });
    }
    if (typeof input.characterId !== "string" || !UUID_PATTERN.test(input.characterId)) {
      return NextResponse.json({ error: "Некорректный ID персонажа" }, { status: 400 });
    }

    const character = await getCampaignCharacterForCombat(input.characterId);
    if (!character || character.campaign_id !== session.campaign_id) {
      return NextResponse.json({ error: "Персонаж не найден в этой кампании" }, { status: 404 });
    }

    const savedProfile = await getCharacterCombatProfile(character.id);
    let baseProfile;
    try {
      // A stale saved combat profile must not bypass the D&D/Skyrim race boundary.
      assertSupportedDnd5e2014Race(character.race_name);
      baseProfile = savedProfile?.profile ?? createInitialDnd5eCombatProfile(character);
    } catch (error) {
      return NextResponse.json(
        { error: error instanceof Error ? error.message : "Не удалось определить начальные параметры персонажа" },
        { status: 422 },
      );
    }

    // Refresh derived equipment and class progression every time the character is
    // added to combat. Existing HP, temporary HP and proficiencies survive.
    const inventoryRow = await getCharacterInventory(character.id);
    let synchronizedProfile;
    try {
      synchronizedProfile = synchronizePlayerCombatProfile(
        baseProfile,
        character,
        parseCharacterInventory({ items: inventoryRow?.items ?? [] }),
      );
    } catch (error) {
      return NextResponse.json(
        { error: error instanceof Error ? error.message : "Не удалось синхронизировать экипировку и боевой лист" },
        { status: 422 },
      );
    }
    const savedCombatProfile = await saveCharacterCombatProfile(
      character.id,
      character.campaign_id,
      user.id,
      synchronizedProfile,
    );

    let parsed: ReturnType<typeof parsePlayerCharacterCombatantRequest>;
    try {
      parsed = parsePlayerCharacterCombatantRequest({ ...input, combatProfile: savedCombatProfile.profile }, character, {
        id: randomUUID(),
        campaignId: session.campaign_id,
        mapWidth: session.map_width,
        mapHeight: session.map_height,
      });
    } catch (error) {
      return NextResponse.json(
        { error: error instanceof Error ? error.message : "Некорректный боевой лист персонажа" },
        { status: 400 },
      );
    }

    const result = await addGameCombatantAtomic(sessionId, input.expectedVersion, user.id, parsed);
    return NextResponse.json({ data: result }, { status: 201 });
  } catch (error) {
    const mapped = mapCombatantDatabaseError(error);
    if (mapped) return NextResponse.json({ error: mapped.message }, { status: mapped.status });
    console.error("POST player combatant failed:", error);
    return NextResponse.json({ error: "Не удалось добавить персонажа в боевую сессию" }, { status: 500 });
  }
}
