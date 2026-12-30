import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/currentUser";
import { getCampaignMembership, getGameSessionCombatantContext } from "@/lib/db/gameSessions";
import { randomInt } from "node:crypto";
import { getGameSessionInitiativeCombatants, startGameCombatAtomic } from "@/lib/db/gameSessions";
import type { Creature } from "@/lib/game-engine/creature";
import { isCombatantDefeated } from "@/lib/game-engine/combatant-status";
import { bindInitiativeToCombatantId, buildTurnOrder } from "@/lib/game-engine/turn-cycle";


const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function postgresCode(error: unknown): string | null {
  return error && typeof error === "object" && "code" in error && typeof error.code === "string" ? error.code : null;
}
function mapError(error: unknown) {
  switch (postgresCode(error)) {
    case "40001": return { status: 409, message: "РРіСЂРѕРІРѕРµ СЃРѕСЃС‚РѕСЏРЅРёРµ РёР·РјРµРЅРёР»РѕСЃСЊ. РћР±РЅРѕРІРё СЃРµСЃСЃРёСЋ." };
    case "42501": return { status: 403, message: "РќРµРґРѕСЃС‚Р°С‚РѕС‡РЅРѕ РїСЂР°РІ РґР»СЏ СЌС‚РѕРіРѕ РґРµР№СЃС‚РІРёСЏ." };
    case "P0002": return { status: 404, message: "РЎРµСЃСЃРёСЏ РёР»Рё СѓС‡Р°СЃС‚РЅРёРє РЅРµ РЅР°Р№РґРµРЅС‹." };
    case "55000": return { status: 409, message: "Р‘РѕР№ СѓР¶Рµ РЅР°С‡Р°С‚ РёР»Рё СЃРµСЃСЃРёСЏ РЅРµР°РєС‚РёРІРЅР°." };
    case "22023": return { status: 400, message: "РќРµРґРѕСЃС‚Р°С‚РѕС‡РЅРѕ СѓС‡Р°СЃС‚РЅРёРєРѕРІ РёР»Рё РЅРµРєРѕСЂСЂРµРєС‚РЅС‹Рµ РґР°РЅРЅС‹Рµ РёРЅРёС†РёР°С‚РёРІС‹." };
    default: return null;
  }
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ sessionId: string }> },
) {
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "РќРµ Р°РІС‚РѕСЂРёР·РѕРІР°РЅ" }, { status: 401 });
    const { sessionId } = await params;
    if (!UUID_PATTERN.test(sessionId)) return NextResponse.json({ error: "РќРµРєРѕСЂСЂРµРєС‚РЅС‹Р№ ID СЃРµСЃСЃРёРё" }, { status: 400 });

    let body: unknown;
    try { body = await req.json(); } catch { return NextResponse.json({ error: "РќРµРєРѕСЂСЂРµРєС‚РЅС‹Р№ JSON" }, { status: 400 }); }
    if (!body || typeof body !== "object" || Array.isArray(body)) return NextResponse.json({ error: "РўРµР»Рѕ Р·Р°РїСЂРѕСЃР° РґРѕР»Р¶РЅРѕ Р±С‹С‚СЊ РѕР±СЉРµРєС‚РѕРј" }, { status: 400 });
    const expectedVersion = (body as Record<string, unknown>).expectedVersion;
    if (typeof expectedVersion !== "number" || !Number.isSafeInteger(expectedVersion) || expectedVersion < 0) {
      return NextResponse.json({ error: "expectedVersion РґРѕР»Р¶РµРЅ Р±С‹С‚СЊ РЅРµРѕС‚СЂРёС†Р°С‚РµР»СЊРЅС‹Рј С†РµР»С‹Рј С‡РёСЃР»РѕРј" }, { status: 400 });
    }

    const session = await getGameSessionCombatantContext(sessionId);
    if (!session) return NextResponse.json({ error: "РЎРµСЃСЃРёСЏ РЅРµ РЅР°Р№РґРµРЅР°" }, { status: 404 });
    if (session.status !== "active") return NextResponse.json({ error: "РЎРµСЃСЃРёСЏ РЅРµР°РєС‚РёРІРЅР°" }, { status: 409 });
    if (session.state_version !== expectedVersion) return NextResponse.json({ error: "Р’РµСЂСЃРёСЏ СЃРµСЃСЃРёРё СѓСЃС‚Р°СЂРµР»Р°" }, { status: 409 });
    const membership = await getCampaignMembership(session.campaign_id, user.id);
    if (!membership || membership.role !== "master") return NextResponse.json({ error: "РќР°С‡Р°С‚СЊ Р±РѕР№ РјРѕР¶РµС‚ С‚РѕР»СЊРєРѕ РјР°СЃС‚РµСЂ" }, { status: 403 });

    const rows = await getGameSessionInitiativeCombatants(sessionId);
    const eligibleRows = rows.filter((row) => {
      const deathSaves = row.resources?.death_saves;
      const deathStatus =
        deathSaves && typeof deathSaves === "object" && "status" in deathSaves
          ? deathSaves.status
          : undefined;

      return !isCombatantDefeated({
        entityType: row.entity_type,
        hitPoints: row.stat_block.hitPoints,
        deathStatus,
      });
    });

    if (eligibleRows.length < 2) {
      return NextResponse.json(
        { error: "Для начала боя нужны минимум два боеспособных участника." },
        { status: 400 },
      );
    }

    const creatures = eligibleRows.map((row) =>
      bindInitiativeToCombatantId(row.id, row.stat_block as Creature),
    );
    const order = buildTurnOrder(creatures.map((creature, index) => ({
      creature,
      roll: randomInt(1, 21),
      stableIndex: index,
    })));
    const initiative = order.map((entry) => ({
      combatant_id: entry.combatantId,
      roll: entry.roll,
      total: entry.total,
    }));
    const result = await startGameCombatAtomic({ sessionId, expectedVersion, actorUserId: user.id, initiative });
    return NextResponse.json({ data: { ...result, initiative } }, { status: 200 });
  } catch (error) {
    const mapped = mapError(error);
    if (mapped) return NextResponse.json({ error: mapped.message }, { status: mapped.status });
    console.error("POST start game combat failed:", error);
    return NextResponse.json({ error: "РќРµ СѓРґР°Р»РѕСЃСЊ РЅР°С‡Р°С‚СЊ Р±РѕР№" }, { status: 500 });
  }
}
