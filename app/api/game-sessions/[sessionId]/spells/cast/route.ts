import { randomInt } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/currentUser";
import { finishGameCombatIfNoHostilesAtomic } from "@/lib/db/gameSessions";
import { createServerClient } from "@/lib/supabase/server";
import { getCharacterInventory } from "@/lib/db/characterInventory";
import { parseCharacterInventory } from "@/lib/game-engine/inventory";
import type { CombatSession } from "@/lib/game-engine/game-loop";
import { castSpellInSession } from "@/lib/game-engine/spell-session";
import { getDnd5e2014Spell, getSpellSlotStateFromUnknown, resolveDnd5e2014Spell } from "@/lib/game-engine/dnd5e2014/spell-catalog";
import { getCombatantSide } from "@/lib/game-engine/combatant-status";
import { createDeathSaveState, type DeathSaveState } from "@/lib/game-engine/death-saves";
import type { Creature } from "@/lib/game-engine/creature";
import type { DamageTraits, DamageType } from "@/lib/game-engine/effects/damage";
import type { SpellcastingProfile, SpellSlotState, ConcentrationState } from "@/lib/game-engine/spellcasting";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function randomUnit(): number {
  return randomInt(0, 1_000_000) / 1_000_000;
}

function readTraits(value: unknown): DamageTraits {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const input = value as Record<string, unknown>;
  const allowed = new Set<DamageType>(["acid", "bludgeoning", "cold", "fire", "force", "lightning", "necrotic", "piercing", "poison", "psychic", "radiant", "slashing", "thunder"]);
  const output: DamageTraits = {};
  for (const key of ["resistance", "vulnerability", "immunity"] as const) {
    if (Array.isArray(input[key])) output[key] = (input[key] as unknown[]).filter((item): item is DamageType => typeof item === "string" && allowed.has(item as DamageType));
  }
  return output;
}

function readDeathSaveState(value: unknown): DeathSaveState {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const state = value as Record<string, unknown>;
    if (Number.isInteger(state.successes) && Number(state.successes) >= 0 && Number(state.successes) <= 3
        && Number.isInteger(state.failures) && Number(state.failures) >= 0 && Number(state.failures) <= 3
        && ["active", "unconscious", "stable", "dead"].includes(String(state.status))) {
      return state as unknown as DeathSaveState;
    }
  }
  return createDeathSaveState();
}

function mappedError(error: unknown) {
  const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
  const errors: Record<string, { status: number; message: string }> = {
    "40001": { status: 409, message: "Игровое состояние изменилось. Обнови сессию." },
    "42501": { status: 403, message: "Недостаточно прав для применения заклинания." },
    P0002: { status: 404, message: "Сессия или участник не найдены." },
    "55000": { status: 409, message: "Заклинание сейчас нельзя применить." },
    "22023": { status: 400, message: "Некорректные данные заклинания." },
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
    if (!body || typeof body !== "object" || Array.isArray(body)) return NextResponse.json({ error: "Тело запроса должно быть объектом" }, { status: 400 });
    const input = body as Record<string, unknown>;
    if (typeof input.expectedVersion !== "number" || !Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 0) {
      return NextResponse.json({ error: "expectedVersion должен быть неотрицательным целым числом" }, { status: 400 });
    }
    if (typeof input.spellId !== "string" || !/^[a-z0-9-]{1,60}$/.test(input.spellId)) {
      return NextResponse.json({ error: "Укажи корректный ID заклинания" }, { status: 400 });
    }
    if (!Array.isArray(input.targetIds) || input.targetIds.length < 1 || input.targetIds.length > 10
        || input.targetIds.some((id) => typeof id !== "string" || !UUID.test(id))) {
      return NextResponse.json({ error: "Выбери от 1 до 10 целей" }, { status: 400 });
    }
    if (!Number.isInteger(input.slotLevel) || Number(input.slotLevel) < 0 || Number(input.slotLevel) > 9) {
      return NextResponse.json({ error: "slotLevel должен быть целым числом от 0 до 9" }, { status: 400 });
    }
    const targetIds = input.targetIds as string[];
    if (new Set(targetIds).size !== targetIds.length) return NextResponse.json({ error: "Одна цель не может быть выбрана дважды" }, { status: 400 });

    const spell = getDnd5e2014Spell(input.spellId);
    if (!spell) return NextResponse.json({ error: "Такого заклинания нет в каталоге D&D 5e (2014)" }, { status: 404 });
    if (targetIds.length > (spell.maxTargets ?? 1)) {
      return NextResponse.json({ error: `Для заклинания «${spell.name}» можно выбрать не более ${spell.maxTargets ?? 1} целей` }, { status: 400 });
    }
    const slotLevel = Number(input.slotLevel);
    if ((spell.level === 0 && slotLevel !== 0) || (spell.level > 0 && slotLevel < spell.level)) {
      return NextResponse.json({ error: "Уровень ячейки недостаточен для этого заклинания" }, { status: 400 });
    }

    const db = createServerClient();
    const { data: session, error: sessionError } = await db.from("game_sessions")
      .select("id,campaign_id,status,mode,state_version,active_combatant_id,current_round,current_turn_index,map_width,map_height,map_terrain")
      .eq("id", sessionId).maybeSingle();
    if (sessionError) throw sessionError;
    if (!session) return NextResponse.json({ error: "Сессия не найдена" }, { status: 404 });
    if (session.status !== "active" || session.mode !== "combat" || !session.active_combatant_id) {
      return NextResponse.json({ error: "Заклинания можно применять только во время боя" }, { status: 409 });
    }
    if (session.state_version !== input.expectedVersion) return NextResponse.json({ error: "Версия сессии устарела" }, { status: 409 });
    const { data: member, error: memberError } = await db.from("campaign_members")
      .select("role,character_id").eq("campaign_id", session.campaign_id).eq("user_id", user.id).maybeSingle();
    if (memberError) throw memberError;
    if (!member) return NextResponse.json({ error: "Нет доступа к сессии" }, { status: 403 });

    const { data: rows, error: combatantsError } = await db.from("game_combatants")
      .select("id,character_id,entity_type,name,stat_block,position_x,position_y,resources,initiative,initiative_order")
      .eq("session_id", sessionId);
    if (combatantsError) throw combatantsError;
    const combatants = rows ?? [];
    const casterRow = combatants.find((row) => row.id === session.active_combatant_id);
    if (!casterRow) return NextResponse.json({ error: "Активный заклинатель не найден" }, { status: 404 });
    if (member.role !== "master" && (casterRow.entity_type !== "player" || !member.character_id || member.character_id !== casterRow.character_id)) {
      return NextResponse.json({ error: "Применять заклинания можно только в свой ход" }, { status: 403 });
    }
    if (casterRow.stat_block?.hitPoints <= 0) return NextResponse.json({ error: "Персонаж без сознания не может применять заклинания" }, { status: 409 });
    if (member.role !== "master") {
      const casterSide = getCombatantSide({ entityType: casterRow.entity_type, combatSide: casterRow.resources?.combat_side });
      const healingOnly = spell.effects.length > 0 && spell.effects.every((effect) => effect.kind === "healing");
      for (const targetId of targetIds) {
        const target = combatants.find((row) => row.id === targetId);
        if (!target) return NextResponse.json({ error: "Цель не найдена в этой сессии" }, { status: 404 });
        const targetSide = getCombatantSide({ entityType: target.entity_type, combatSide: target.resources?.combat_side });
        if (healingOnly ? targetSide !== casterSide : targetSide === casterSide || targetSide === "neutral") {
          return NextResponse.json({ error: healingOnly ? "Лечить можно только союзников своей стороны" : "Игрок может направлять атакующие заклинания только против врагов" }, { status: 403 });
        }
      }
    }

    const rawSpellcasting = casterRow.resources?.spellcasting as SpellcastingProfile | undefined;
    if (!rawSpellcasting) return NextResponse.json({ error: "У активного участника не настроена магия" }, { status: 409 });
    const slotState: SpellSlotState = getSpellSlotStateFromUnknown(casterRow.resources?.spell_slots) ?? { current: {}, maximum: {} };

    if (casterRow.entity_type === "player" && casterRow.character_id) {
      const { data: character, error: characterError } = await db.from("characters")
        .select("class_name").eq("id", casterRow.character_id).maybeSingle();
      if (characterError) throw characterError;
      if (character?.class_name && !spell.classes.includes(String(character.class_name).trim().toLowerCase())) {
        return NextResponse.json({ error: `Заклинание «${spell.name}» недоступно классу ${character.class_name}` }, { status: 403 });
      }
    }

    const requiresFocus = spell.components.material
      && (!spell.components.materialCostGp || spell.components.materialCostGp <= 0)
      && spell.components.consumesMaterial !== true;
    if (requiresFocus) {
      const focusId = casterRow.resources?.spell_focus_item_id;
      if (typeof focusId !== "string" || !focusId) return NextResponse.json({ error: `Для «${spell.name}» нужен экипированный фокус колдовства.` }, { status: 400 });
      if (casterRow.entity_type === "player" && casterRow.character_id) {
        const inventoryRow = await getCharacterInventory(casterRow.character_id);
        const inventory = parseCharacterInventory({ items: inventoryRow?.items ?? [] });
        const focus = inventory.items.find((item) => item.id === focusId && item.category === "gear" && item.equippedSlot === "focus");
        if (!focus) return NextResponse.json({ error: "Фокус отсутствует в инвентаре или не экипирован в слот фокуса." }, { status: 400 });
      }
    }

    const ordered = [...combatants].sort((a, b) => Number(a.initiative_order ?? 9999) - Number(b.initiative_order ?? 9999));
    const turnIndex = ordered.findIndex((row) => row.id === casterRow.id);
    if (turnIndex < 0) return NextResponse.json({ error: "Заклинатель отсутствует в инициативе" }, { status: 409 });
    const turnKey = `${session.current_round ?? 1}:${session.current_turn_index ?? 0}:${casterRow.id}`;
    const bonusActionSpellUsed = casterRow.resources?.bonus_action_spell_turn_key === turnKey;
    const leveledActionSpellUsed = casterRow.resources?.leveled_action_spell_turn_key === turnKey;
    if (spell.castingTime === "bonus_action" && leveledActionSpellUsed) {
      return NextResponse.json({ error: "После заклинания 1-го уровня или выше действием нельзя применять заклинание бонусным действием в тот же ход." }, { status: 409 });
    }
    if (spell.castingTime === "action" && spell.level > 0 && bonusActionSpellUsed) {
      return NextResponse.json({ error: "После заклинания бонусным действием можно применить только заговор действием в тот же ход." }, { status: 409 });
    }

    const sessionCombatants: CombatSession["combatants"] = Object.fromEntries(combatants.map((row) => [row.id, {
      creature: row.stat_block as Creature,
      entityType: row.entity_type,
      team: getCombatantSide({ entityType: row.entity_type, combatSide: row.resources?.combat_side }),
      position: { x: row.position_x, y: row.position_y },
      damageTraits: readTraits(row.stat_block?.damageTraits),
    }]));
    const turnResources = {
      creatureId: casterRow.id,
      actionUsed: casterRow.resources?.action_used === true,
      bonusActionUsed: casterRow.resources?.bonus_action_used === true,
      reactionUsed: casterRow.resources?.reaction_used === true,
      movementRemaining: Math.max(0, Number(casterRow.stat_block.speed ?? 0)
        + Number(casterRow.resources?.dash_bonus ?? 0) - Number(casterRow.resources?.movement_used ?? 0)),
      dashCount: Number(casterRow.resources?.dash_count ?? 0),
    };
    const concentrationBy: Record<string, ConcentrationState | null> = Object.fromEntries(combatants.map((row) => [
      row.id,
      row.resources?.concentration_spell && typeof row.resources.concentration_spell === "object"
        ? row.resources.concentration_spell as ConcentrationState : null,
    ]));
    const deathSaves: Record<string, DeathSaveState> = Object.fromEntries(combatants
      .filter((row) => row.entity_type === "player")
      .map((row) => [row.id, readDeathSaveState(row.resources?.death_saves)]));
    const engineSession: CombatSession = {
      combat: {
        round: session.current_round,
        turnIndex,
        order: ordered.map((row) => ({ creature: row.stat_block as Creature, roll: Number(row.initiative ?? 0), total: Number(row.initiative ?? 0) })),
      },
      map: { width: session.map_width, height: session.map_height, terrain: session.map_terrain ?? {}, occupied: combatants.map((row) => ({ x: row.position_x, y: row.position_y })) },
      combatants: sessionCombatants,
      turnResources,
      reactionUsedBy: Object.fromEntries(combatants.map((row) => [row.id, row.resources?.reaction_used === true])),
      concentrationBy,
      deathSaves,
      eventLog: [],
    };

    const spellDefinition = resolveDnd5e2014Spell(spell, slotLevel);
    const resolved = castSpellInSession(
      engineSession,
      targetIds,
      spellDefinition,
      rawSpellcasting,
      slotState,
      spell.rangeFeet,
      concentrationBy[casterRow.id] ?? null,
      slotLevel,
      randomUnit,
    );
    if (!resolved.ok) {
      return NextResponse.json({ error: resolved.reason || "Не удалось применить заклинание" }, { status: 400 });
    }
    if (!resolved.cast || !resolved.slotState) {
      return NextResponse.json({ error: "Результат применения заклинания неполон" }, { status: 500 });
    }

    const updatesById = new Map<string, { id: string; stat_block: Creature; resources: Record<string, unknown> }>();
    for (const targetId of targetIds) {
      const original = combatants.find((row) => row.id === targetId);
      const updated = resolved.session.combatants[targetId];
      if (!original || !updated) continue;
      const resources = { ...(original.resources ?? {}) };
      if (resolved.session.deathSaves[targetId]) resources.death_saves = resolved.session.deathSaves[targetId];
      resources.concentration_spell = resolved.session.concentrationBy[targetId] ?? null;
      updatesById.set(targetId, { id: targetId, stat_block: updated.creature, resources });
    }
    const casterResources = { ...(casterRow.resources ?? {}) };
    casterResources.spell_slots = resolved.slotState;
    casterResources.action_used = resolved.session.turnResources.actionUsed;
    casterResources.bonus_action_used = resolved.session.turnResources.bonusActionUsed;
    casterResources.reaction_used = resolved.session.turnResources.reactionUsed;
    casterResources.concentration_spell = resolved.session.concentrationBy[casterRow.id] ?? null;
    if (spell.castingTime === "bonus_action") casterResources.bonus_action_spell_turn_key = turnKey;
    if (spell.castingTime === "action" && spell.level > 0) casterResources.leveled_action_spell_turn_key = turnKey;
    if (resolved.session.deathSaves[casterRow.id]) casterResources.death_saves = resolved.session.deathSaves[casterRow.id];
    const casterUpdated = resolved.session.combatants[casterRow.id];
    updatesById.set(casterRow.id, {
      id: casterRow.id,
      stat_block: casterUpdated.creature,
      resources: { ...(updatesById.get(casterRow.id)?.resources ?? {}), ...casterResources },
    });

    const { data: persisted, error: persistError } = await db.rpc("cast_game_spell_atomic", {
      p_session_id: sessionId,
      p_caster_id: casterRow.id,
      p_expected_version: input.expectedVersion,
      p_actor_user_id: user.id,
      p_spell_id: spell.id,
      p_slot_level: slotLevel,
      p_updates: [...updatesById.values()],
      p_event_data: {
        spell_name: spell.name,
        targets: resolved.cast.targets.map((target) => ({
          target_id: target.creature.id,
          hit: target.hit ?? null,
          attack_roll: target.attackRoll ?? null,
          attack_total: target.attackTotal ?? null,
          saving_throws: target.savingThrows,
          damage_applied: target.damageApplied,
          healing_applied: target.healingApplied,
          conditions_applied: target.conditionsApplied,
        })),
        concentration_checks: resolved.concentrationChecks ?? [],
      },
    });
    if (persistError) throw persistError;

    const defeatedHostile = resolved.cast.targets.some((result) => {
      const target = combatants.find((row) => row.id === result.creature.id);
      if (!target || result.creature.hitPoints > 0) return false;
      return target.entity_type === "monster"
        || (target.entity_type === "npc" && target.resources?.combat_side === "enemy");
    });
    const persistedVersion = (persisted as { state_version: number }).state_version;
    const combatEnd = defeatedHostile ? await finishGameCombatIfNoHostilesAtomic({
      sessionId,
      expectedVersion: persistedVersion,
      actorUserId: user.id,
    }) : null;

    return NextResponse.json({ data: {
      spell: { id: spell.id, name: spell.name, level: slotLevel, castingTime: spell.castingTime },
      cast: resolved.cast,
      concentrationChecks: resolved.concentrationChecks ?? [],
      combatEnd,
      state_version: combatEnd?.state_version ?? persistedVersion,
    } });
  } catch (error) {
    const mapped = mappedError(error);
    if (mapped) return NextResponse.json({ error: mapped.message }, { status: mapped.status });
    console.error("POST cast spell failed:", error);
    return NextResponse.json({ error: error instanceof Error ? error.message : "Не удалось применить заклинание" }, { status: 500 });
  }
}
