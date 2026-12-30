import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/currentUser";
import { getCampaignCharacterForCombat, getCampaignMembership, syncActiveGameCombatantProfileAtomic } from "@/lib/db/gameSessions";
import { getCharacterInventory, getCharacterWallet, saveCharacterInventoryAndCombatProfileAtomic } from "@/lib/db/characterInventory";
import { getCharacterCombatProfile } from "@/lib/db/combatProfiles";
import { canManageCharacterCombatProfile } from "@/lib/game-engine/combat-profile-access";
import { parseCharacterInventory } from "@/lib/game-engine/inventory";
import { synchronizePlayerCombatProfile } from "@/lib/game-engine/dnd5e2014/combat-profile-sync";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function getAuthorizedCharacter(id: string, userId: string) {
  if (!UUID_PATTERN.test(id)) return { response: NextResponse.json({ error: "Некорректный ID персонажа" }, { status: 400 }) };
  const character = await getCampaignCharacterForCombat(id);
  if (!character) return { response: NextResponse.json({ error: "Персонаж не найден" }, { status: 404 }) };
  const membership = await getCampaignMembership(character.campaign_id, userId);
  if (!canManageCharacterCombatProfile(membership, id)) {
    return { response: NextResponse.json({ error: "Инвентарь доступен только мастеру кампании и игроку, которому назначен этот персонаж" }, { status: 403 }) };
  }
  return { character };
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Не авторизован" }, { status: 401 });
    const { id } = await params;
    const access = await getAuthorizedCharacter(id, user.id);
    if (access.response) return access.response;
    const [inventory, wallet] = await Promise.all([getCharacterInventory(id), getCharacterWallet(id)]);
    return NextResponse.json({ data: { ...(inventory ?? { character_id: id, items: [] }), wallet: wallet ?? { gold: 0 } } });
  } catch (error) {
    console.error("GET character inventory failed:", error);
    return NextResponse.json({ error: "Не удалось загрузить инвентарь" }, { status: 500 });
  }
}

export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Не авторизован" }, { status: 401 });
    const { id } = await params;
    const access = await getAuthorizedCharacter(id, user.id);
    if (access.response) return access.response;

    let body: unknown;
    try { body = await req.json(); }
    catch { return NextResponse.json({ error: "Тело запроса должно быть корректным JSON" }, { status: 400 }); }

    let inventory;
    try { inventory = parseCharacterInventory(body); }
    catch (error) {
      return NextResponse.json({ error: error instanceof Error ? error.message : "Некорректный инвентарь" }, { status: 400 });
    }

    const character = access.character!;
    // Keep the current inventory editor's equipment rules while synchronizing the
    // reusable combat sheet. If no sheet exists yet, the first combat-sheet creation
    // will initialize it from this saved inventory.
    const existingProfile = await getCharacterCombatProfile(id);
    let nextProfile = null;
    if (existingProfile) {
      try {
        nextProfile = synchronizePlayerCombatProfile(existingProfile.profile, character, inventory);
      } catch (error) {
        return NextResponse.json(
          { error: error instanceof Error ? error.message : "Некорректная экипировка" },
          { status: 400 },
        );
      }
    }

    const saved = await saveCharacterInventoryAndCombatProfileAtomic(
      id,
      character.campaign_id,
      user.id,
      inventory,
      nextProfile,
    );
    let liveSessionsSynced = 0;
    if (saved.combatProfile?.profile) {
      try {
        const sync = await syncActiveGameCombatantProfileAtomic({
          characterId: id,
          campaignId: character.campaign_id,
          actorUserId: user.id,
          profile: saved.combatProfile.profile as unknown as Record<string, unknown>,
        });
        liveSessionsSynced = sync.synced_sessions;
      } catch (syncError) {
        console.error("Active game equipment sync failed after inventory save:", syncError);
        return NextResponse.json({
          error: "Инвентарь сохранён, но не удалось обновить уже открытые игровые сессии. Повтори сохранение инвентаря.",
          inventorySaved: true,
        }, { status: 503 });
      }
    }
    return NextResponse.json({
      data: saved.inventory,
      combatProfile: saved.combatProfile,
      liveSessionsSynced,
    });
  } catch (error) {
    console.error("PUT character inventory failed:", error);
    return NextResponse.json({ error: "Не удалось сохранить инвентарь" }, { status: 500 });
  }
}
