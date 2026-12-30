import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/currentUser";
import {
  createGameSession,
  getCampaignIdByCode,
  getCampaignMembership,
  listGameSessions,
} from "@/lib/db/gameSessions";
import { parseGameMapDimensions } from "@/lib/game-engine/map-dimensions";

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ code: string }> },
) {
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Не авторизован" }, { status: 401 });

    const { code } = await params;
    const campaignId = await getCampaignIdByCode(code);
    if (!campaignId) return NextResponse.json({ error: "Кампания не найдена" }, { status: 404 });

    const membership = await getCampaignMembership(campaignId, user.id);
    if (!membership) return NextResponse.json({ error: "Нет доступа к кампании" }, { status: 403 });

    const data = await listGameSessions(campaignId);
    return NextResponse.json({ data });
  } catch (error) {
    console.error("GET game sessions failed:", error);
    return NextResponse.json({ error: "Не удалось загрузить игровые сессии" }, { status: 500 });
  }
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ code: string }> },
) {
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Не авторизован" }, { status: 401 });

    const { code } = await params;
    const campaignId = await getCampaignIdByCode(code);
    if (!campaignId) return NextResponse.json({ error: "Кампания не найдена" }, { status: 404 });

    const membership = await getCampaignMembership(campaignId, user.id);
    if (!membership) return NextResponse.json({ error: "Нет доступа к кампании" }, { status: 403 });
    if (membership.role !== "master") {
      return NextResponse.json({ error: "Создавать игровые сессии может только мастер" }, { status: 403 });
    }

    const body: unknown = await req.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "Некорректное тело запроса" }, { status: 400 });
    }
    const input = body as Record<string, unknown>;
    const title = typeof input.title === "string" ? input.title.trim() : undefined;
    if (title && title.length > 100) {
      return NextResponse.json({ error: "Название не должно превышать 100 символов" }, { status: 400 });
    }

    let dimensions;
    try {
      dimensions = parseGameMapDimensions(
        input.mapWidth === undefined ? 20 : input.mapWidth,
        input.mapHeight === undefined ? 20 : input.mapHeight,
      );
    } catch (error) {
      return NextResponse.json(
        { error: error instanceof Error ? error.message : "Некорректный размер карты" },
        { status: 400 },
      );
    }

    const data = await createGameSession(campaignId, user.id, {
      title,
      mapWidth: dimensions.width,
      mapHeight: dimensions.height,
    });
    return NextResponse.json({ data }, { status: 201 });
  } catch (error) {
    console.error("POST game sessions failed:", error);
    return NextResponse.json({ error: "Не удалось создать игровую сессию" }, { status: 500 });
  }
}
