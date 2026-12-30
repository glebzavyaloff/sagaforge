import type { CreatureCondition } from "./creature";

export const CREATURE_CONDITIONS: readonly CreatureCondition[] = [
  "blinded", "charmed", "deafened", "exhaustion", "frightened",
  "grappled", "incapacitated", "invisible", "paralyzed", "petrified",
  "poisoned", "prone", "restrained", "stunned", "unconscious",
] as const;

export interface CombatantStateUpdate {
  hitPoints: number;
  temporaryHitPoints: number;
  conditions: CreatureCondition[];
}

export function parseCombatantStateUpdate(
  value: unknown,
  maxHitPoints: number,
): CombatantStateUpdate {
  if (!Number.isSafeInteger(maxHitPoints) || maxHitPoints < 1 || maxHitPoints > 1_000_000) {
    throw new Error("У боевого участника некорректно указано максимальное HP");
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Тело запроса должно быть объектом");
  }

  const input = value as Record<string, unknown>;
  const hitPoints = input.hitPoints;
  const temporaryHitPoints = input.temporaryHitPoints;
  const conditions = input.conditions;

  if (!Number.isSafeInteger(hitPoints) || (hitPoints as number) < 0 || (hitPoints as number) > maxHitPoints) {
    throw new Error(`hitPoints должен быть целым числом от 0 до ${maxHitPoints}`);
  }
  if (!Number.isSafeInteger(temporaryHitPoints) || (temporaryHitPoints as number) < 0 || (temporaryHitPoints as number) > 1_000_000) {
    throw new Error("temporaryHitPoints должен быть неотрицательным целым числом");
  }
  if (!Array.isArray(conditions) || conditions.length > CREATURE_CONDITIONS.length) {
    throw new Error("conditions должен быть массивом допустимых состояний");
  }

  const unique = new Set<string>();
  for (const condition of conditions) {
    if (typeof condition !== "string" || !CREATURE_CONDITIONS.includes(condition as CreatureCondition)) {
      throw new Error("conditions содержит неизвестное состояние");
    }
    if (unique.has(condition)) throw new Error("conditions не должен содержать дубликаты");
    unique.add(condition);
  }

  return {
    hitPoints: hitPoints as number,
    temporaryHitPoints: temporaryHitPoints as number,
    conditions: [...unique] as CreatureCondition[],
  };
}
