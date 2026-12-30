import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/currentUser";
import { getCampaignCharacterForCombat, getCampaignMembership } from "@/lib/db/gameSessions";
import { canManageCharacterCombatProfile } from "@/lib/game-engine/combat-profile-access";
import { createServerClient } from "@/lib/supabase/server";
import { getMerchantCatalogItem } from "@/lib/game-engine/dnd5e2014/merchant-catalog";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Не авторизован" }, { status: 401 });
    const { id } = await params;
    if (!UUID.test(id)) return NextResponse.json({ error: "Некорректный ID персонажа" }, { status: 400 });
    const character = await getCampaignCharacterForCombat(id);
    if (!character) return NextResponse.json({ error: "Персонаж не найден" }, { status: 404 });
    const membership = await getCampaignMembership(character.campaign_id, user.id);
    if (!canManageCharacterCombatProfile(membership, id)) return NextResponse.json({ error: "Нет доступа к инвентарю этого персонажа" }, { status: 403 });
    let body: unknown;
    try { body = await req.json(); } catch { return NextResponse.json({ error: "Некорректный JSON" }, { status: 400 }); }
    if (!body || typeof body !== "object" || Array.isArray(body)) return NextResponse.json({ error: "Тело запроса должно быть объектом" }, { status: 400 });
    const input = body as Record<string, unknown>;
    if (typeof input.itemId !== "string" || !Number.isSafeInteger(input.quantity) || Number(input.quantity) < 1 || Number(input.quantity) > 100) {
      return NextResponse.json({ error: "Укажи товар и количество от 1 до 100" }, { status: 400 });
    }
    const catalogItem = getMerchantCatalogItem(input.itemId);
    if (!catalogItem) return NextResponse.json({ error: "Такого товара нет у торговца" }, { status: 404 });
    const db = createServerClient();
    const { data, error } = await db.rpc("purchase_character_merchant_item_atomic", {
      p_character_id: id,
      p_campaign_id: character.campaign_id,
      p_user_id: user.id,
      p_item: catalogItem.item,
      p_quantity: Number(input.quantity),
      p_price_gold: catalogItem.priceGold,
    });
    if (error) {
      if (error.code === "55000") return NextResponse.json({ error: "Недостаточно золота или нет места в инвентаре" }, { status: 409 });
      if (error.code === "42501") return NextResponse.json({ error: "Недостаточно прав для покупки" }, { status: 403 });
      throw error;
    }
    return NextResponse.json({ data: { ...data, itemName: catalogItem.name, unitPrice: catalogItem.priceGold } });
  } catch (error) {
    console.error("POST merchant purchase failed:", error);
    return NextResponse.json({ error: "Не удалось купить предмет" }, { status: 500 });
  }
}
