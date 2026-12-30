import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/currentUser";
import { getCampaignCharacterForCombat, getCampaignMembership, syncActiveGameCombatantProfileAtomic } from "@/lib/db/gameSessions";
import { getCharacterCombatProfile, saveCharacterCombatProfile } from "@/lib/db/combatProfiles";
import { parsePlayerCombatProfile } from "@/lib/game-engine/player-character-adapter";
import { canManageCharacterCombatProfile } from "@/lib/game-engine/combat-profile-access";
import { getCharacterInventory } from "@/lib/db/characterInventory";
import { parseCharacterInventory } from "@/lib/game-engine/inventory";
import { synchronizePlayerCombatProfile } from "@/lib/game-engine/dnd5e2014/combat-profile-sync";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Не авторизован" }, { status: 401 });
    const { id } = await params;
    if (!UUID_PATTERN.test(id)) return NextResponse.json({ error: "Некорректный ID персонажа" }, { status: 400 });
    const character = await getCampaignCharacterForCombat(id);
    if (!character) return NextResponse.json({ error: "Персонаж не найден" }, { status: 404 });
    const membership = await getCampaignMembership(character.campaign_id, user.id);
    if (!canManageCharacterCombatProfile(membership, id)) {
      return NextResponse.json({ error: "Боевой лист доступен только мастеру кампании и игроку, которому назначен этот персонаж" }, { status: 403 });
    }
    const profile = await getCharacterCombatProfile(id);
    return NextResponse.json({ data: profile });
  } catch (error) {
    console.error("GET character combat profile failed:", error);
    return NextResponse.json({ error: "Не удалось загрузить боевой лист" }, { status: 500 });
  }
}

export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Не авторизован" }, { status: 401 });
    const { id } = await params;
    if (!UUID_PATTERN.test(id)) return NextResponse.json({ error: "Некорректный ID персонажа" }, { status: 400 });
    const character = await getCampaignCharacterForCombat(id);
    if (!character) return NextResponse.json({ error: "Персонаж не найден" }, { status: 404 });
    const membership = await getCampaignMembership(character.campaign_id, user.id);
    if (!canManageCharacterCombatProfile(membership, id)) {
      return NextResponse.json({ error: "Изменять боевой лист может только мастер кампании или игрок, которому назначен этот персонаж" }, { status: 403 });
    }

    let body: unknown;
    try { body = await req.json(); }
    catch { return NextResponse.json({ error: "Тело запроса должно быть корректным JSON" }, { status: 400 }); }
    if (!body || typeof body !== "object" || Array.isArray(body) || !("combatProfile" in body)) {
      return NextResponse.json({ error: "Передай combatProfile в теле запроса" }, { status: 400 });
    }
    let profile;
    try { profile = parsePlayerCombatProfile((body as { combatProfile: unknown }).combatProfile); }
    catch (error) {
      return NextResponse.json({ error: error instanceof Error ? error.message : "Некорректный боевой лист" }, { status: 400 });
    }
    const inventoryRow = await getCharacterInventory(id);
    let synchronizedProfile;
    try {
      synchronizedProfile = synchronizePlayerCombatProfile(
        profile,
        character,
        parseCharacterInventory({ items: inventoryRow?.items ?? [] }),
      );
    } catch (error) {
      return NextResponse.json(
        { error: error instanceof Error ? error.message : "Не удалось синхронизировать экипировку и боевой лист" },
        { status: 400 },
      );
    }
    const saved = await saveCharacterCombatProfile(id, character.campaign_id, user.id, synchronizedProfile);
    let liveSessionsSynced = 0;
    try {
      const sync = await syncActiveGameCombatantProfileAtomic({
        characterId: id,
        campaignId: character.campaign_id,
        actorUserId: user.id,
        profile: saved.profile as unknown as Record<string, unknown>,
      });
      liveSessionsSynced = sync.synced_sessions;
    } catch (syncError) {
      console.error("Active game combat profile sync failed after save:", syncError);
      return NextResponse.json({
        error: "Боевой лист сохранён, но открытые игровые сессии не обновились. Повтори сохранение боевого листа.",
        profileSaved: true,
      }, { status: 503 });
    }
    return NextResponse.json({ data: saved, liveSessionsSynced });
  } catch (error) {
    console.error("PUT character combat profile failed:", error);
    return NextResponse.json({ error: "Не удалось сохранить боевой лист" }, { status: 500 });
  }
}
