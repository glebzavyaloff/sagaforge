import { randomInt } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/currentUser";
import { createServerClient } from "@/lib/supabase/server";
import { getCharacterInventory } from "@/lib/db/characterInventory";
import { parseCharacterInventory, type ConsumableKind } from "@/lib/game-engine/inventory";
import { rollDice } from "@/lib/game-engine/combat";
import { applyHealingLifecycle } from "@/lib/game-engine/effects/combat-lifecycle";
import { createDeathSaveState, type DeathSaveState } from "@/lib/game-engine/death-saves";
import { getCombatantSide, isCombatantTargetable } from "@/lib/game-engine/combatant-status";
import { validateTarget } from "@/lib/game-engine/targeting";
import type { Creature } from "@/lib/game-engine/creature";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const POTION_DICE: Record<Exclude<ConsumableKind, "resurrection_scroll">, string> = {
  healing_potion: "2d4+2",
  greater_healing_potion: "4d4+4",
  superior_healing_potion: "8d4+8",
  supreme_healing_potion: "10d4+20",
};

function mappedError(error: unknown) {
  const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
  const errors: Record<string, { status: number; message: string }> = {
    "40001": { status: 409, message: "Игровое состояние изменилось. Обнови сессию." },
    "42501": { status: 403, message: "Недостаточно прав для использования предмета." },
    P0002: { status: 404, message: "Сессия, персонаж или предмет не найдены." },
    "55000": { status: 409, message: "Расходник сейчас нельзя использовать: проверь ход, цель и доступность действия." },
    "22023": { status: 400, message: "Некорректное использование расходника." },
  };
  return errors[code] ?? null;
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ sessionId: string }> }) {
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Не авторизован" }, { status: 401 });
    const { sessionId } = await params;
    if (!UUID.test(sessionId)) return NextResponse.json({ error: "Некорректный ID сессии" }, { status: 400 });
    let body: unknown;
    try { body = await req.json(); } catch { return NextResponse.json({ error: "Некорректный JSON" }, { status: 400 }); }
    if (!body || typeof body !== "object" || Array.isArray(body)) return NextResponse.json({ error: "Тело запроса должно быть объектом" }, { status: 400 });
    const input = body as Record<string, unknown>;
    if (!Number.isSafeInteger(input.expectedVersion) || Number(input.expectedVersion) < 0
        || typeof input.itemId !== "string" || input.itemId.length < 1 || input.itemId.length > 80) {
      return NextResponse.json({ error: "Требуются expectedVersion и itemId" }, { status: 400 });
    }

    const db = createServerClient();
    const { data: session, error: sessionError } = await db.from("game_sessions")
      .select("id,campaign_id,status,mode,state_version,active_combatant_id,current_round,current_turn_index,map_width,map_height,map_terrain")
      .eq("id", sessionId).maybeSingle();
    if (sessionError) throw sessionError;
    if (!session) return NextResponse.json({ error: "Сессия не найдена" }, { status: 404 });
    if (session.status !== "active" || session.mode !== "combat" || !session.active_combatant_id) return NextResponse.json({ error: "Зелья можно использовать в активном бою" }, { status: 409 });
    if (session.state_version !== input.expectedVersion) return NextResponse.json({ error: "Версия сессии устарела" }, { status: 409 });

    const { data: member, error: memberError } = await db.from("campaign_members")
      .select("role,character_id").eq("campaign_id", session.campaign_id).eq("user_id", user.id).maybeSingle();
    if (memberError) throw memberError;
    if (!member) return NextResponse.json({ error: "Нет доступа к сессии" }, { status: 403 });

    const { data: active, error: activeError } = await db.from("game_combatants")
      .select("id,character_id,entity_type,name,stat_block,resources,position_x,position_y")
      .eq("id", session.active_combatant_id).eq("session_id", sessionId).maybeSingle();
    if (activeError) throw activeError;
    if (!active || active.entity_type !== "player" || !active.character_id) return NextResponse.json({ error: "Зелья из инвентаря персонажа доступны только игровым персонажам" }, { status: 409 });
    if (member.role !== "master" && member.character_id !== active.character_id) return NextResponse.json({ error: "Можно использовать предметы только в свой ход" }, { status: 403 });
    const statBlock = active.stat_block as Creature;
    if (statBlock.hitPoints <= 0) return NextResponse.json({ error: "Персонаж без сознания не может самостоятельно выпить зелье" }, { status: 409 });

    const inventoryRow = await getCharacterInventory(active.character_id);
    const inventory = parseCharacterInventory({ items: inventoryRow?.items ?? [] });
    const item = inventory.items.find((entry) => entry.id === input.itemId);
    if (!item || item.category !== "consumable" || !item.consumable) return NextResponse.json({ error: "Выбранный предмет не является поддерживаемым расходником" }, { status: 400 });
    if (item.consumable.kind === "resurrection_scroll") {
      if (typeof input.targetId !== "string" || !UUID.test(input.targetId)) return NextResponse.json({ error: "Для свитка воскрешения выбери погибшего персонажа" }, { status: 400 });
      const { data: target, error: targetError } = await db.from("game_combatants")
        .select("id,name,entity_type,stat_block,resources,position_x,position_y")
        .eq("id", input.targetId).eq("session_id", sessionId).maybeSingle();
      if (targetError) throw targetError;
      if (!target || target.entity_type !== "player" || Number(target.stat_block?.hitPoints) !== 0
          || (target.resources?.death_saves as { status?: string } | undefined)?.status !== "dead") {
        return NextResponse.json({ error: "Свиток можно применить только к погибшему персонажу игроков с 0 HP" }, { status: 409 });
      }
      const map = { width: session.map_width, height: session.map_height, terrain: (session.map_terrain ?? {}) as Record<string, "normal" | "difficult" | "blocked"> };
      const rangeCheck = validateTarget(
        map,
        { x: active.position_x, y: active.position_y },
        { x: target.position_x, y: target.position_y },
        5,
      );
      if (!rangeCheck.legal) {
        return NextResponse.json({ error: "Для применения свитка цель должна быть в пределах 5 футов и видимости" }, { status: 409 });
      }
      const { data, error } = await db.rpc("use_game_resurrection_scroll_atomic", {
        p_session_id: sessionId,
        p_caster_id: active.id,
        p_target_id: target.id,
        p_character_id: active.character_id,
        p_item_id: item.id,
        p_expected_version: input.expectedVersion,
        p_actor_user_id: user.id,
      });
      if (error) throw error;
      return NextResponse.json({ data: { itemName: item.name, targetName: target.name, revivedHitPoints: 1, state_version: (data as { state_version: number }).state_version } });
    }
    if (input.targetId !== undefined && (typeof input.targetId !== "string" || !UUID.test(input.targetId))) {
      return NextResponse.json({ error: "Некорректный ID цели" }, { status: 400 });
    }
    const targetId = typeof input.targetId === "string" ? input.targetId : active.id;
    let target = active;
    if (targetId !== active.id) {
      const { data: targetRow, error: targetError } = await db.from("game_combatants")
        .select("id,name,entity_type,stat_block,resources,position_x,position_y")
        .eq("id", targetId).eq("session_id", sessionId).maybeSingle();
      if (targetError) throw targetError;
      if (!targetRow) return NextResponse.json({ error: "Цель для зелья не найдена" }, { status: 404 });
      target = targetRow as typeof active;
    }
    if (!isCombatantTargetable({
      entityType: target.entity_type,
      hitPoints: Number(target.stat_block?.hitPoints ?? 0),
      deathStatus: (target.resources?.death_saves as { status?: string } | undefined)?.status,
    })) return NextResponse.json({ error: "Эту цель нельзя вылечить обычным зельем" }, { status: 409 });
    if (member.role !== "master") {
      const casterSide = getCombatantSide({ entityType: active.entity_type, combatSide: active.resources?.combat_side });
      const targetSide = getCombatantSide({ entityType: target.entity_type, combatSide: target.resources?.combat_side });
      if (targetSide !== casterSide) return NextResponse.json({ error: "Игрок может передавать зелье только союзнику своей стороны" }, { status: 403 });
    }
    const map = { width: session.map_width, height: session.map_height, terrain: (session.map_terrain ?? {}) as Record<string, "normal" | "difficult" | "blocked"> };
    const rangeCheck = validateTarget(map,
      { x: active.position_x, y: active.position_y },
      { x: target.position_x, y: target.position_y }, 5);
    if (!rangeCheck.legal) return NextResponse.json({ error: "Для передачи зелья цель должна быть в пределах 5 футов и видимости" }, { status: 409 });

    const notation = POTION_DICE[item.consumable.kind as Exclude<ConsumableKind, "resurrection_scroll">];
    const roll = rollDice(notation, () => randomInt(0, 1_000_000) / 1_000_000);
    const targetBefore = target.stat_block as Creature;
    const healingApplied = Math.min(roll.total, targetBefore.maxHitPoints - targetBefore.hitPoints);
    if (healingApplied <= 0) return NextResponse.json({ error: "У цели уже полное здоровье" }, { status: 409 });
    const targetAfter = { ...targetBefore, hitPoints: targetBefore.hitPoints + healingApplied };
    const savedDeathState = target.resources?.death_saves as Partial<DeathSaveState> | undefined;
    const currentDeathState: DeathSaveState = savedDeathState
      && Number.isInteger(savedDeathState.successes) && Number(savedDeathState.successes) >= 0 && Number(savedDeathState.successes) <= 3
      && Number.isInteger(savedDeathState.failures) && Number(savedDeathState.failures) >= 0 && Number(savedDeathState.failures) <= 3
      && ["active", "unconscious", "stable", "dead"].includes(String(savedDeathState.status))
      ? savedDeathState as DeathSaveState : createDeathSaveState();
    const healingLifecycle = target.entity_type === "player"
      ? applyHealingLifecycle(targetBefore, targetAfter, currentDeathState)
      : { creature: targetAfter, deathSaveState: currentDeathState };
    const targetResources = { ...(target.resources ?? {}) };
    if (target.entity_type === "player") targetResources.death_saves = healingLifecycle.deathSaveState;

    const { data, error } = await db.rpc("use_game_healing_potion_atomic", {
      p_session_id: sessionId,
      p_caster_id: active.id,
      p_target_id: target.id,
      p_character_id: active.character_id,
      p_item_id: item.id,
      p_expected_version: input.expectedVersion,
      p_actor_user_id: user.id,
      p_target_stat_block: healingLifecycle.creature,
      p_target_resources: targetResources,
      p_roll: { notation: roll.notation, rolls: roll.rolls, modifier: roll.modifier, total: roll.total, healing_applied: healingApplied },
    });
    if (error) throw error;
    return NextResponse.json({ data: { itemName: item.name, targetName: target.name, notation: roll.notation, rolls: roll.rolls, modifier: roll.modifier, total: roll.total, healingApplied, hitPoints: healingLifecycle.creature.hitPoints, state_version: (data as { state_version: number }).state_version } });
  } catch (error) {
    const mapped = mappedError(error);
    if (mapped) return NextResponse.json({ error: mapped.message }, { status: mapped.status });
    console.error("POST healing potion failed:", error);
    return NextResponse.json({ error: "Не удалось использовать зелье" }, { status: 500 });
  }
}
