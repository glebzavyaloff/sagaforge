import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/currentUser";
import { createServerClient } from "@/lib/supabase/server";
import { finishGameCombatIfNoHostilesAtomic } from "@/lib/db/gameSessions";
import { isCombatantDefeated, isCombatantHostile } from "@/lib/game-engine/combatant-status";
import { applyDamageLifecycle } from "@/lib/game-engine/effects/combat-lifecycle";
import { createDeathSaveState, type DeathSaveState } from "@/lib/game-engine/death-saves";
import { resolveWeaponAttack, type Weapon } from "@/lib/game-engine/combat";
import { validateTarget } from "@/lib/game-engine/targeting";
import { deriveAttackModifiers } from "@/lib/game-engine/attack-modifiers";
import { parseAttackRoutine, validateAttackWeapon } from "@/lib/game-engine/attack-routine";
import { isLoadingWeaponAvailable, validateOffhandWeapon } from "@/lib/game-engine/weapon-actions";
import type { Creature, CreatureWeapon } from "@/lib/game-engine/creature";
import type { DamageTraits, DamageType } from "@/lib/game-engine/effects/damage";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DAMAGE_TYPES = new Set<DamageType>(["acid", "bludgeoning", "cold", "fire", "force", "lightning", "necrotic", "piercing", "poison", "psychic", "radiant", "slashing", "thunder"]);
const ABILITIES = new Set(["str", "dex", "con", "int", "wis", "cha"]);
type Combatant = { id: string; character_id: string | null; entity_type: "player" | "monster" | "npc"; stat_block: Creature & { weapons?: unknown; damageTraits?: unknown; attackProfile?: unknown }; position_x: number; position_y: number; resources: Record<string, unknown> };
function randomUnit(): number {
  const bytes = randomBytes(7);
  return (bytes.readUIntBE(0, 6) * 32 + (bytes[6] >> 3)) / 2 ** 53;
}
function readTraits(value: unknown): DamageTraits {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const input = value as Record<string, unknown>;
  const output: DamageTraits = {};
  for (const key of ["resistance", "vulnerability", "immunity"] as const) {
    if (Array.isArray(input[key])) output[key] = (input[key] as unknown[]).filter((v): v is DamageType => typeof v === "string" && DAMAGE_TYPES.has(v as DamageType));
  }
  return output;
}
function mappedError(error: unknown) {
  const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
  const errors: Record<string, { status: number; message: string }> = {
    "40001": { status: 409, message: "Игровое состояние изменилось. Обнови сессию." },
    "42501": { status: 403, message: "Недостаточно прав для этой атаки." },
    P0002: { status: 404, message: "Сессия или участник не найдены." },
    "55000": { status: 409, message: "Бой неактивен или действие уже использовано." },
    "22023": { status: 400, message: "Некорректные данные атаки." },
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
    const { expectedVersion, targetId, weaponId } = input;
    const attackKind = input.attackKind === undefined ? "attack" : input.attackKind;
    if (attackKind !== "attack" && attackKind !== "offhand") return NextResponse.json({ error: "attackKind должен быть attack или offhand" }, { status: 400 });
    const isOffhand = attackKind === "offhand";
    if (!Number.isSafeInteger(expectedVersion) || (expectedVersion as number) < 0 || typeof targetId !== "string" || !UUID.test(targetId) || typeof weaponId !== "string" || !weaponId.trim() || weaponId.length > 80) return NextResponse.json({ error: "Требуются expectedVersion, targetId и weaponId" }, { status: 400 });

    const db = createServerClient();
    const { data: session, error: sessionError } = await db.from("game_sessions").select("id,campaign_id,status,mode,state_version,active_combatant_id,map_width,map_height,map_terrain,current_round,current_turn_index").eq("id", sessionId).maybeSingle();
    if (sessionError) throw sessionError;
    if (!session) return NextResponse.json({ error: "Сессия не найдена" }, { status: 404 });
    if (session.status !== "active" || session.mode !== "combat" || !session.active_combatant_id) return NextResponse.json({ error: "Нет активного боя" }, { status: 409 });
    if (session.state_version !== expectedVersion) return NextResponse.json({ error: "Версия сессии устарела" }, { status: 409 });
    const { data: member, error: memberError } = await db.from("campaign_members").select("role,character_id").eq("campaign_id", session.campaign_id).eq("user_id", user.id).maybeSingle();
    if (memberError) throw memberError;
    if (!member) return NextResponse.json({ error: "Нет доступа к сессии" }, { status: 403 });
    const { data: rows, error: rowsError } = await db.from("game_combatants").select("id,character_id,entity_type,stat_block,position_x,position_y,resources").eq("session_id", sessionId).in("id", [session.active_combatant_id, targetId]);
    if (rowsError) throw rowsError;
    const list = (rows ?? []) as Combatant[];
    const attacker = list.find((c) => c.id === session.active_combatant_id);
    const target = list.find((c) => c.id === targetId);
    if (!attacker || !target) return NextResponse.json({ error: "Атакующий или цель не найдены в этой сессии" }, { status: 404 });
    if (attacker.id === target.id) return NextResponse.json({ error: "Нельзя атаковать самого себя" }, { status: 400 });
    if (isCombatantDefeated({
      entityType: target.entity_type,
      hitPoints: target.stat_block.hitPoints,
      deathStatus: (target.resources?.death_saves as { status?: unknown } | undefined)?.status,
    })) {
      return NextResponse.json({ error: `«${(target as Combatant & { name?: string }).name ?? "Цель"}» уже повержен. Его нельзя выбрать целью.` }, { status: 409 });
    }
    const targetIsHostile = isCombatantHostile({ entityType: target.entity_type, hitPoints: target.stat_block.hitPoints, combatSide: target.resources?.combat_side });
    if (member.role !== "master" && !targetIsHostile) return NextResponse.json({ error: "Игрок может атаковать только монстров и NPC на стороне врага" }, { status: 403 });
    if (member.role !== "master" && (attacker.entity_type !== "player" || attacker.character_id !== member.character_id)) return NextResponse.json({ error: "Можно действовать только в свой ход" }, { status: 403 });
    if (attacker.entity_type !== "player" && member.role !== "master") return NextResponse.json({ error: "Управлять противниками может только мастер" }, { status: 403 });
    let attackRoutine;
    try { attackRoutine = parseAttackRoutine(attacker.stat_block.attackProfile); }
    catch { return NextResponse.json({ error: "Некорректный attackProfile атакующего" }, { status: 409 }); }
    const turnKey = `${session.current_round ?? 1}:${session.current_turn_index ?? 0}:${attacker.id}`;
    const attacksUsed = attacker.resources?.attack_turn_key === turnKey
      ? (Number.isSafeInteger(attacker.resources?.attacks_used) ? Number(attacker.resources.attacks_used) : 0)
      : 0;
    if (!isOffhand && attacker.resources?.action_used === true) {
      return NextResponse.json({ error: "Все атаки действия уже выполнены" }, { status: 409 });
    }

    const weapons: CreatureWeapon[] = Array.isArray(attacker.stat_block.weapons) ? attacker.stat_block.weapons : [];
    const raw = weapons.find((weaponEntry) => weaponEntry.id === weaponId);
    if (!raw || !DAMAGE_TYPES.has(raw.damageType)) return NextResponse.json({ error: "Оружие не найдено в боевом профиле атакующего" }, { status: 400 });
    const reach = raw.reachFeet === undefined ? 5 : raw.reachFeet;
    const range = raw.rangeFeet === undefined ? reach : raw.rangeFeet;
    const normalRange = raw.normalRangeFeet;
    const longRange = raw.longRangeFeet;
    if (typeof reach !== "number" || !Number.isInteger(reach) || reach < 0 || typeof range !== "number" || !Number.isInteger(range) || range < reach || (normalRange !== undefined && (typeof normalRange !== "number" || !Number.isInteger(normalRange) || normalRange < 1)) || (longRange !== undefined && (typeof longRange !== "number" || !Number.isInteger(longRange) || longRange < 1 || normalRange === undefined || longRange < normalRange || range !== longRange))) return NextResponse.json({ error: "Некорректная дальность оружия" }, { status: 409 });
    if (raw.ability !== undefined && !ABILITIES.has(raw.ability)) return NextResponse.json({ error: "Некорректная характеристика оружия" }, { status: 409 });
    if (!isOffhand) {
      try { validateAttackWeapon(attackRoutine, weapons, attacksUsed, weaponId); }
      catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Недопустимая последовательность атак" }, { status: 409 }); }
      if ((raw.hand ?? "main") === "off") return NextResponse.json({ error: "Оружие второй руки используется только бонусным действием" }, { status: 409 });
    } else {
      const failure = validateOffhandWeapon(weapons, weaponId, attacksUsed,
        attacker.resources?.qualifying_attack_turn_key === turnKey,
        attacker.resources?.bonus_action_used === true);
      if (failure) return NextResponse.json({ error: failure === "main_hand_attack_required"
        ? "Сначала нужна атака основным лёгким рукопашным оружием"
        : failure === "bonus_action_already_used"
          ? "Бонусное действие уже использовано"
          : "Для атаки второй рукой нужно лёгкое рукопашное оружие в слоте off" }, { status: 409 });
    }
    if (!isLoadingWeaponAvailable(raw, turnKey, attacker.resources ?? {})) return NextResponse.json({ error: "Свойство Loading не позволяет атаковать этим оружием повторно в текущем ходу" }, { status: 409 });
    const weapon: Weapon = { name: raw.name, damageDice: raw.damageDice, damageType: raw.damageType, ...(raw.ability ? { ability: raw.ability } : {}), ...(typeof raw.finesse === "boolean" ? { finesse: raw.finesse } : {}) };
    const distance = Math.max(Math.abs(attacker.position_x - target.position_x), Math.abs(attacker.position_y - target.position_y)) * 5;
    const map = { width: session.map_width, height: session.map_height, terrain: session.map_terrain ?? {} };
    const maximumRange = typeof longRange === "number" ? longRange : range;
    const legal = validateTarget(map, { x: attacker.position_x, y: attacker.position_y }, { x: target.position_x, y: target.position_y }, distance <= reach ? reach : maximumRange);
    if (!legal.legal) return NextResponse.json({ error: legal.reason === "line_of_sight_blocked" ? "Цель закрыта препятствием" : "Цель вне дальности оружия", distance: legal.distance }, { status: 400 });

    const ranged = range > reach;
    const modifiers = deriveAttackModifiers({
      attackerConditions: Array.isArray(attacker.stat_block.conditions) ? attacker.stat_block.conditions : [],
      targetConditions: Array.isArray(target.stat_block.conditions) ? target.stat_block.conditions : [],
      distanceFeet: legal.distance,
      ranged,
      beyondNormalRange: typeof normalRange === "number" && legal.distance > normalRange,
    });
    const result = resolveWeaponAttack(attacker.stat_block, target.stat_block, weapon, { proficient: raw.proficient === true, targetDamageTraits: readTraits(target.stat_block.damageTraits), advantage: modifiers.advantage, criticalOnHit: modifiers.criticalOnHit, addAbilityModifierToDamage: !isOffhand || attacker.stat_block.twoWeaponFightingStyle === true }, randomUnit);
    let targetAfter = result.target;
    let targetDeathSaveState: DeathSaveState | null = null;
    let targetStatBlockForPersistence: typeof result.target = result.target;
    if (target.entity_type === "player") {
      const savedDeathState = target.resources?.death_saves as Partial<DeathSaveState> | undefined;
      const currentDeathState: DeathSaveState = savedDeathState
        && Number.isInteger(savedDeathState.successes) && Number(savedDeathState.successes) >= 0 && Number(savedDeathState.successes) <= 3
        && Number.isInteger(savedDeathState.failures) && Number(savedDeathState.failures) >= 0 && Number(savedDeathState.failures) <= 3
        && ["active", "unconscious", "stable", "dead"].includes(String(savedDeathState.status))
        ? savedDeathState as DeathSaveState
        : createDeathSaveState();
      const lifecycle = applyDamageLifecycle(
        target.stat_block, result.target, result.damageReceived, result.critical, currentDeathState,
        result.overkillDamage,
      );
      targetAfter = lifecycle.creature;
      targetDeathSaveState = lifecycle.deathSaveState;
      targetStatBlockForPersistence = {
        ...lifecycle.creature,
        deathSaveState: lifecycle.deathSaveState,
      } as typeof result.target;
    }
    const { data, error } = await db.rpc("resolve_game_weapon_attack_with_death_saves_atomic", {
      p_session_id: sessionId, p_attacker_id: attacker.id, p_target_id: target.id,
      p_expected_version: expectedVersion, p_actor_user_id: user.id, p_weapon_id: weaponId, p_attack_kind: attackKind,
      p_target_stat_block: targetStatBlockForPersistence,
      p_target_death_save_state: targetDeathSaveState,
      p_attack_result: { attacker_id: attacker.id, target_id: target.id, weapon_id: weaponId, weapon_name: weapon.name, d20_rolls: result.d20Rolls, natural_roll: result.naturalRoll, attack_total: result.attackTotal, target_ac: target.stat_block.armorClass, hit: result.hit, critical: result.critical, damage: result.damage ?? null, damage_applied: result.damageApplied, damage_received: result.damageReceived, target_hit_points: result.targetHitPoints, ...(targetDeathSaveState ? { death_save_state: targetDeathSaveState } : {}), distance_feet: legal.distance, advantage_mode: modifiers.advantage, modifier_reasons: modifiers.reasons, attack_kind: attackKind, attack_slot: isOffhand ? null : attacksUsed + 1, attacks_per_action: attackRoutine.attacksPerAction },
    });
    if (error) throw error;
    let combatEnd = null;
    if (targetIsHostile && result.targetHitPoints <= 0) {
      combatEnd = await finishGameCombatIfNoHostilesAtomic({
        sessionId,
        expectedVersion: Number(data.state_version),
        actorUserId: user.id,
      });
    }
    return NextResponse.json({
      data: {
        ...data,
        combatEnd,
        attack: {
          ...result,
          target: targetAfter,
          targetArmorClass: target.stat_block.armorClass,
          modifierReasons: modifiers.reasons,
          advantageMode: modifiers.advantage,
          distanceFeet: legal.distance,
        },
      },
    });
  } catch (error) {
    const mapped = mappedError(error);
    if (mapped) return NextResponse.json({ error: mapped.message }, { status: mapped.status });
    console.error("POST weapon attack failed:", error);
    return NextResponse.json({ error: "Не удалось выполнить атаку" }, { status: 500 });
  }
}
