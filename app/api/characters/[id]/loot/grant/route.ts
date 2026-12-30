import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/currentUser";
import { getCampaignCharacterForCombat, getCampaignMembership } from "@/lib/db/gameSessions";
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
    if (!membership || membership.role !== "master") return NextResponse.json({ error: "Выдавать награды может только мастер кампании" }, { status: 403 });
    let body: unknown;
    try { body = await req.json(); } catch { return NextResponse.json({ error: "Некорректный JSON" }, { status: 400 }); }
    if (!body || typeof body !== "object" || Array.isArray(body)) return NextResponse.json({ error: "Тело запроса должно быть объектом" }, { status: 400 });
    const input = body as Record<string, unknown>;
    const gold = input.gold ?? 0;
    const quantity = input.quantity ?? 0;
    if (typeof gold !== "number" || !Number.isSafeInteger(gold) || gold < 0 || gold > 1000000
        || typeof quantity !== "number" || !Number.isSafeInteger(quantity) || quantity < 0 || quantity > 100) {
      return NextResponse.json({ error: "Некорректное количество золота или предметов" }, { status: 400 });
    }
    const catalogItem = typeof input.itemId === "string" ? getMerchantCatalogItem(input.itemId) : null;
    if (input.itemId && !catalogItem) return NextResponse.json({ error: "Неизвестный предмет награды" }, { status: 404 });
    if (catalogItem && Number(quantity) < 1) return NextResponse.json({ error: "Для предмета награды укажи количество от 1 до 100" }, { status: 400 });
    if (!catalogItem && Number(gold) === 0) return NextResponse.json({ error: "Награда пустая" }, { status: 400 });
    const db = createServerClient();
    const { data, error } = await db.rpc("grant_character_loot_atomic", {
      p_character_id: id,
      p_campaign_id: character.campaign_id,
      p_user_id: user.id,
      p_gold: gold,
      p_item: catalogItem?.item ?? null,
      p_quantity: quantity,
    });
    if (error) throw error;
    return NextResponse.json({ data: { ...data, itemName: catalogItem?.name ?? null } });
  } catch (error) {
    console.error("POST character loot grant failed:", error);
    return NextResponse.json({ error: "Не удалось выдать награду" }, { status: 500 });
  }
}
