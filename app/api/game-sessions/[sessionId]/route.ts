import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/currentUser";
import { getCampaignMembership, getGameSession } from "@/lib/db/gameSessions";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ sessionId: string }> },
) {
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Не авторизован" }, { status: 401 });

    const { sessionId } = await params;
    if (!UUID_PATTERN.test(sessionId)) {
      return NextResponse.json({ error: "Некорректный ID игровой сессии" }, { status: 400 });
    }

    const result = await getGameSession(sessionId);
    if (!result) return NextResponse.json({ error: "Игровая сессия не найдена" }, { status: 404 });

    const membership = await getCampaignMembership(result.session.campaign_id, user.id);
    if (!membership) return NextResponse.json({ error: "Нет доступа к игровой сессии" }, { status: 403 });

    return NextResponse.json({ data: result });
  } catch (error) {
    console.error("GET game session failed:", error);
    return NextResponse.json({ error: "Не удалось загрузить игровую сессию" }, { status: 500 });
  }
}
