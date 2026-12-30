import type { CreatureWeapon } from "./creature";

export interface MultiattackEntry {
  weaponId: string;
  count: number;
}

export interface AttackRoutine {
  /** Number of attacks granted by the Attack action (e.g. Extra Attack). */
  attacksPerAction: number;
  /** Ordered monster multiattack sequence; when present it defines the permitted weapon at each slot. */
  multiattack?: MultiattackEntry[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Parse an explicitly persisted, master-authored attack routine. No class feature is inferred. */
export function parseAttackRoutine(value: unknown): AttackRoutine {
  if (value === undefined || value === null) return { attacksPerAction: 1 };
  if (!isRecord(value)) throw new Error("attackProfile должен быть объектом");
  const attacksPerAction = value.attacksPerAction === undefined ? 1 : value.attacksPerAction;
  if (typeof attacksPerAction !== "number" || !Number.isInteger(attacksPerAction) || attacksPerAction < 1 || attacksPerAction > 8) {
    throw new Error("attackProfile.attacksPerAction должен быть целым числом от 1 до 8");
  }
  if (value.multiattack === undefined) return { attacksPerAction };
  if (!Array.isArray(value.multiattack) || value.multiattack.length < 1 || value.multiattack.length > 8) {
    throw new Error("attackProfile.multiattack должен содержать от 1 до 8 записей");
  }
  const seen = new Set<string>();
  const multiattack = value.multiattack.map((entry, index) => {
    if (!isRecord(entry) || typeof entry.weaponId !== "string" || !entry.weaponId.trim() || entry.weaponId.length > 80 ||
        typeof entry.count !== "number" || !Number.isInteger(entry.count) || entry.count < 1 || entry.count > 8) {
      throw new Error(`attackProfile.multiattack[${index}] некорректен`);
    }
    if (seen.has(entry.weaponId)) throw new Error("Оружие не должно дублироваться в multiattack; укажи суммарное count");
    seen.add(entry.weaponId);
    return { weaponId: entry.weaponId, count: entry.count };
  });
  const total = multiattack.reduce((sum, entry) => sum + entry.count, 0);
  if (total !== attacksPerAction) throw new Error("Сумма multiattack.count должна совпадать с attacksPerAction");
  return { attacksPerAction, multiattack };
}

/** Returns the weapon id allowed for this attack slot, or null when the action is complete. */
export function getAttackSlotWeaponId(routine: AttackRoutine, attacksUsed: number): string | null {
  if (!Number.isInteger(attacksUsed) || attacksUsed < 0) throw new RangeError("attacksUsed must be a non-negative integer");
  if (attacksUsed >= routine.attacksPerAction) return null;
  if (!routine.multiattack) return null;
  let slot = attacksUsed;
  for (const entry of routine.multiattack) {
    if (slot < entry.count) return entry.weaponId;
    slot -= entry.count;
  }
  return null;
}

export function validateAttackWeapon(routine: AttackRoutine, weapons: CreatureWeapon[], attacksUsed: number, weaponId: string): void {
  if (attacksUsed >= routine.attacksPerAction) throw new Error("Все атаки действия уже выполнены");
  const expected = getAttackSlotWeaponId(routine, attacksUsed);
  if (expected !== null && expected !== weaponId) throw new Error(`Следующая атака должна использовать оружие: ${expected}`);
  if (!weapons.some((weapon) => weapon.id === weaponId)) throw new Error("Оружие отсутствует в боевом профиле");
}
