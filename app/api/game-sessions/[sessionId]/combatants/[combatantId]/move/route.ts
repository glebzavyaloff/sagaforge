import { randomInt } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/currentUser";
import { createServerClient } from "@/lib/supabase/server";
import {
  getCampaignMembership,
  getGameSessionCombatantContext,
  getGameSessionCombatantsForMovement,
  moveGameCombatantAtomic,
  finishGameCombatIfNoHostilesAtomic,
  type MoveGameCombatantResult,
} from "@/lib/db/gameSessions";
import { findMovementPath, type BattleMap, type Point } from "@/lib/game-engine/movement";
import { hasLineOfSight } from "@/lib/game-engine/targeting";
import { resolveWeaponAttack, type Weapon } from "@/lib/game-engine/combat";
import { deriveAttackModifiers } from "@/lib/game-engine/attack-modifiers";
import { applyDamageLifecycle } from "@/lib/game-engine/effects/combat-lifecycle";
import { createDeathSaveState, type DeathSaveState } from "@/lib/game-engine/death-saves";
import { areCombatantsHostile, isCombatantDefeated, isCombatantHostile } from "@/lib/game-engine/combatant-status";
import type { CreatureWeapon } from "@/lib/game-engine/creature";
import type { DamageTraits, DamageType } from "@/lib/game-engine/effects/damage";


const DAMAGE_TYPES = new Set<DamageType>(["acid", "bludgeoning", "cold", "fire", "force", "lightning", "necrotic", "piercing", "poison", "psychic", "radiant", "slashing", "thunder"]);
const INCAPACITATING = new Set(["incapacitated", "paralyzed", "petrified", "stunned", "unconscious"]);

function randomUnit(): number {
  return randomInt(0, 1_000_000) / 1_000_000;
}

function gridDistance(a: Point, b: Point): number {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) * 5;
}

function readTraits(value: unknown): DamageTraits {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const input = value as Record<string, unknown>;
  const output: DamageTraits = {};
  for (const key of ["resistance", "vulnerability", "immunity"] as const) {
    if (Array.isArray(input[key])) output[key] = (input[key] as unknown[]).filter((item): item is DamageType => typeof item === "string" && DAMAGE_TYPES.has(item as DamageType));
  }
  return output;
}

function getExitTransition(attacker: Point, path: Point[], reachFeet: number): { from: Point; to: Point } | null {
  for (let index = 1; index < path.length; index += 1) {
    const from = path[index - 1];
    const to = path[index];
    if (gridDistance(from, attacker) <= reachFeet && gridDistance(to, attacker) > reachFeet) return { from, to };
  }
  return null;
}

function readDeathSaveState(resources: Record<string, unknown>): DeathSaveState {
  const value = resources.death_saves as Partial<DeathSaveState> | undefined;
  if (value && Number.isInteger(value.successes) && Number(value.successes) >= 0 && Number(value.successes) <= 3
      && Number.isInteger(value.failures) && Number(value.failures) >= 0 && Number(value.failures) <= 3
      && ["active", "unconscious", "stable", "dead"].includes(String(value.status))) {
    return value as DeathSaveState;
  }
  return createDeathSaveState();
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function postgresCode(error: unknown): string | null {
  return error && typeof error === "object" && "code" in error && typeof error.code === "string"
    ? error.code
    : null;
}

function mapMovementError(error: unknown): { status: number; message: string } | null {
  switch (postgresCode(error)) {
    case "40001": return { status: 409, message: "Игровое состояние изменилось. Обнови сессию и повтори движение." };
    case "42501": return { status: 403, message: "Нельзя перемещать этого участника." };
    case "P0002": return { status: 404, message: "Сессия или боевой участник не найдены." };
    case "55000": return { status: 409, message: "Игровая сессия не активна." };
    case "23505": return { status: 409, message: "Клетка назначения уже занята." };
    case "22023":
    case "22003":
    case "22P02": return { status: 400, message: "Недопустимые параметры перемещения или недостаточно оставшегося движения." };
    default: return null;
  }
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ sessionId: string; combatantId: string }> },
) {
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Не авторизован" }, { status: 401 });

    const { sessionId, combatantId } = await params;
    if (!UUID_PATTERN.test(sessionId) || !UUID_PATTERN.test(combatantId)) {
      return NextResponse.json({ error: "Некорректный ID сессии или участника" }, { status: 400 });
    }

    let body: unknown;
    try { body = await req.json(); }
    catch { return NextResponse.json({ error: "Тело запроса должно быть корректным JSON" }, { status: 400 }); }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "Тело запроса должно быть объектом" }, { status: 400 });
    }
    const input = body as Record<string, unknown>;
    if (typeof input.expectedVersion !== "number" || !Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 0) {
      return NextResponse.json({ error: "expectedVersion должен быть неотрицательным целым числом" }, { status: 400 });
    }
    if (!Number.isInteger(input.destinationX) || !Number.isInteger(input.destinationY)) {
      return NextResponse.json({ error: "destinationX и destinationY должны быть целыми числами" }, { status: 400 });
    }

    const session = await getGameSessionCombatantContext(sessionId);
    if (!session) return NextResponse.json({ error: "Игровая сессия не найдена" }, { status: 404 });
    if (session.status !== "active") return NextResponse.json({ error: "Игровая сессия не активна" }, { status: 409 });
    if (session.state_version !== input.expectedVersion) {
      return NextResponse.json({ error: "Игровая сессия уже изменилась. Обнови её и повтори движение." }, { status: 409 });
    }

    const membership = await getCampaignMembership(session.campaign_id, user.id);
    if (!membership) return NextResponse.json({ error: "Нет доступа к игровой сессии" }, { status: 403 });

    const combatants = await getGameSessionCombatantsForMovement(sessionId);
    const moving = combatants.find((item) => item.id === combatantId);
    if (!moving) return NextResponse.json({ error: "Боевой участник не найден" }, { status: 404 });
    if (isCombatantDefeated({ entityType: moving.entity_type, hitPoints: moving.stat_block.hitPoints, deathStatus: (moving.resources?.death_saves as { status?: unknown } | undefined)?.status }) || moving.stat_block.hitPoints <= 0) {
      return NextResponse.json({ error: "Участник без сознания или погиб и не может перемещаться." }, { status: 409 });
    }
    if (membership.role !== "master" &&
        (moving.entity_type !== "player" || !membership.character_id || membership.character_id !== moving.character_id)) {
      return NextResponse.json({ error: "Можно перемещать только своего персонажа" }, { status: 403 });
    }
    if (membership.role !== "master" && session.mode === "combat" && session.active_combatant_id !== moving.id) {
      return NextResponse.json({ error: "Перемещать своего персонажа можно только в его ход" }, { status: 403 });
    }

    const from: Point = { x: moving.position_x, y: moving.position_y };
    const to: Point = { x: input.destinationX as number, y: input.destinationY as number };
    if (from.x === to.x && from.y === to.y) {
      return NextResponse.json({ error: "Персонаж уже находится в этой клетке" }, { status: 400 });
    }

    const map: BattleMap = {
      width: session.map_width,
      height: session.map_height,
      terrain: session.map_terrain ?? {},
      occupied: combatants
        .filter((item) => item.id !== combatantId)
        .map((item) => ({ x: item.position_x, y: item.position_y })),
    };
    const usedRaw = moving.resources?.movement_used;
    const movementUsed = typeof usedRaw === "number" && Number.isInteger(usedRaw) && usedRaw >= 0 ? usedRaw : 0;
    const dashRaw = moving.resources?.dash_bonus;
    const dashBonus = typeof dashRaw === "number" && Number.isInteger(dashRaw) && dashRaw >= 0 ? dashRaw : 0;
    const speed = moving.stat_block?.speed;
    if (!Number.isInteger(speed) || speed < 0 || dashBonus > speed * 2 || movementUsed > speed + dashBonus) {
      return NextResponse.json({ error: "У боевого участника некорректная скорость или расход движения" }, { status: 409 });
    }
    const movementRemaining = speed + dashBonus - movementUsed;
    const path = findMovementPath(from, to, map, movementRemaining);
    if (!path.legal || !path.path) {
      const messages: Record<string, string> = {
        invalid_map: "Некорректная карта.",
        invalid_movement: "Некорректный запас движения.",
        out_of_bounds: "Клетка находится за пределами карты.",
        blocked: "Путь перекрыт препятствием.",
        occupied: "Клетка занята другим участником.",
        insufficient_movement: "До этой клетки нельзя дойти за оставшееся движение.",
        not_adjacent: "Недопустимый маршрут.",
      };
      return NextResponse.json({ error: messages[path.reason ?? ""] ?? "Недопустимый маршрут." }, { status: 400 });
    }

    let currentVersion = input.expectedVersion;
    let movingCurrent = moving;
    const opportunityAttacks: Array<Record<string, unknown>> = [];
    let movementInterrupted = false;
    const turnKey = `${session.current_round ?? 1}:${session.current_turn_index ?? 0}:${moving.id}`;
    const disengaged = session.mode === "combat" && session.active_combatant_id === moving.id
      && moving.resources?.disengaged_turn_key === turnKey;

    if (session.mode === "combat" && session.active_combatant_id === moving.id && !disengaged && path.path) {
      const db = createServerClient();
      for (const enemy of combatants) {
        if (enemy.id === moving.id || enemy.resources?.reaction_used === true
            || enemy.stat_block.hitPoints <= 0
            || enemy.stat_block.conditions?.some((condition: string) => INCAPACITATING.has(condition))
            || movingCurrent.stat_block.conditions?.includes("invisible")) continue;
        if (!areCombatantsHostile(
          { entityType: enemy.entity_type, combatSide: enemy.resources?.combat_side },
          { entityType: movingCurrent.entity_type, combatSide: movingCurrent.resources?.combat_side },
        )) continue;
        const weapons: CreatureWeapon[] = Array.isArray(enemy.stat_block.weapons) ? enemy.stat_block.weapons : [];
        const meleeWeapon = weapons.find((weapon) => weapon.weaponType !== "ranged"
          && !(weapon.weaponType === undefined && weapon.rangeFeet > weapon.reachFeet));
        if (!meleeWeapon) continue;
        const reachFeet = Number.isInteger(meleeWeapon.reachFeet) && meleeWeapon.reachFeet > 0 ? meleeWeapon.reachFeet : 5;
        const transition = getExitTransition({ x: enemy.position_x, y: enemy.position_y }, path.path, reachFeet);
        if (!transition || !hasLineOfSight(map, { x: enemy.position_x, y: enemy.position_y }, transition.from)) continue;

        const distanceFeet = gridDistance({ x: enemy.position_x, y: enemy.position_y }, transition.from);
        const modifiers = deriveAttackModifiers({
          attackerConditions: enemy.stat_block.conditions ?? [],
          targetConditions: movingCurrent.stat_block.conditions ?? [],
          distanceFeet,
          ranged: false,
          beyondNormalRange: false,
        });
        const weapon: Weapon = {
          name: meleeWeapon.name,
          damageDice: meleeWeapon.damageDice,
          damageType: meleeWeapon.damageType,
          ...(meleeWeapon.ability ? { ability: meleeWeapon.ability } : {}),
          ...(typeof meleeWeapon.finesse === "boolean" ? { finesse: meleeWeapon.finesse } : {}),
        };
        const attack = resolveWeaponAttack(enemy.stat_block, movingCurrent.stat_block, weapon, {
          proficient: meleeWeapon.proficient === true,
          targetDamageTraits: readTraits(movingCurrent.stat_block.damageTraits),
          advantage: modifiers.advantage,
          criticalOnHit: modifiers.criticalOnHit,
        }, randomUnit);
        const currentDeathState = movingCurrent.entity_type === "player"
          ? readDeathSaveState(movingCurrent.resources)
          : createDeathSaveState();
        const lifecycle = applyDamageLifecycle(
          movingCurrent.stat_block, attack.target, attack.damageReceived, attack.critical,
          currentDeathState, attack.overkillDamage,
        );
        const targetForPersistence = movingCurrent.entity_type === "player"
          ? ({ ...lifecycle.creature, deathSaveState: lifecycle.deathSaveState } as typeof lifecycle.creature)
          : lifecycle.creature;
        const { data: reactionData, error: reactionError } = await db.rpc("resolve_game_opportunity_attack_with_death_saves_atomic", {
          p_session_id: sessionId,
          p_attacker_id: enemy.id,
          p_target_id: movingCurrent.id,
          p_expected_version: currentVersion,
          p_actor_user_id: user.id,
          p_weapon_id: meleeWeapon.id,
          p_from_x: from.x,
          p_from_y: from.y,
          p_trigger_from_x: transition.from.x,
          p_trigger_from_y: transition.from.y,
          p_to_x: transition.to.x,
          p_to_y: transition.to.y,
          p_target_stat_block: targetForPersistence,
          p_target_death_save_state: movingCurrent.entity_type === "player" ? lifecycle.deathSaveState : null,
          p_attack_result: {
            natural_roll: attack.naturalRoll,
            d20_rolls: attack.d20Rolls,
            attack_total: attack.attackTotal,
            target_ac: movingCurrent.stat_block.armorClass,
            hit: attack.hit,
            critical: attack.critical,
            damage: attack.damage ?? null,
            damage_applied: attack.damageApplied,
            damage_received: attack.damageReceived,
            target_hit_points: lifecycle.creature.hitPoints,
            death_save_state: movingCurrent.entity_type === "player" ? lifecycle.deathSaveState : null,
            distance_feet: distanceFeet,
          },
        });
        if (reactionError) throw reactionError;
        currentVersion = Number(reactionData.state_version);
        opportunityAttacks.push({
          attacker: enemy.name,
          weapon: meleeWeapon.name,
          targetName: movingCurrent.name,
          d20Rolls: attack.d20Rolls,
          naturalRoll: attack.naturalRoll,
          attackTotal: attack.attackTotal,
          targetArmorClass: movingCurrent.stat_block.armorClass,
          hit: attack.hit,
          critical: attack.critical,
          damage: attack.damage ?? null,
          damageApplied: attack.damageApplied,
          targetHitPoints: lifecycle.creature.hitPoints,
          distanceFeet,
        });
        movingCurrent = {
          ...movingCurrent,
          stat_block: lifecycle.creature,
          resources: movingCurrent.entity_type === "player"
            ? { ...movingCurrent.resources, death_saves: lifecycle.deathSaveState }
            : movingCurrent.resources,
        };
        if (lifecycle.creature.hitPoints <= 0) {
          movementInterrupted = true;
          break;
        }
      }
    }

    let result: MoveGameCombatantResult | {
      combatant_id: string; position: Point; movement_cost: number; movement_used: number;
      movement_remaining: number; state_version: number; sequence: null;
    };
    let combatEnd = null;
    if (movementInterrupted) {
      if (isCombatantHostile({ entityType: movingCurrent.entity_type, hitPoints: movingCurrent.stat_block.hitPoints, combatSide: movingCurrent.resources?.combat_side })) {
        combatEnd = await finishGameCombatIfNoHostilesAtomic({ sessionId, expectedVersion: currentVersion, actorUserId: user.id });
        if (combatEnd && typeof combatEnd === "object" && "state_version" in combatEnd) currentVersion = Number((combatEnd as { state_version: number }).state_version);
      }
      result = {
        combatant_id: movingCurrent.id,
        position: from,
        movement_cost: 0,
        movement_used: Number(movingCurrent.resources?.movement_used ?? 0),
        movement_remaining: movementRemaining,
        state_version: currentVersion,
        sequence: null,
      };
    } else {
      result = await moveGameCombatantAtomic({
        sessionId,
        combatantId,
        expectedVersion: currentVersion,
        actorUserId: user.id,
        from,
        to,
        movementCost: path.cost,
      });
    }
    return NextResponse.json({ data: { ...result, path: movementInterrupted ? [from] : path.path, opportunityAttacks, movementInterrupted, combatEnd } });
  } catch (error) {
    const mapped = mapMovementError(error);
    if (mapped) return NextResponse.json({ error: mapped.message }, { status: mapped.status });
    console.error("POST game combatant movement failed:", error);
    return NextResponse.json({ error: "Не удалось переместить боевого участника" }, { status: 500 });
  }
}
