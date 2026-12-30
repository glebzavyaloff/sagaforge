import type { Ability, CreatureDamageTraits, CreatureWeapon } from "./creature";
import { DAMAGE_TYPES, type DamageType } from "./effects/damage";
const ABILITIES = ["str", "dex", "con", "int", "wis", "cha"] as const;
function record(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
function int(value: unknown, min: number, max: number, field: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) throw new Error(`${field}: некорректное значение`);
  return value;
}
export function parseWeaponProfile(value: unknown, traitsValue?: unknown): { weapons: CreatureWeapon[]; damageTraits: CreatureDamageTraits } {
  if (!Array.isArray(value) || value.length > 30) throw new Error("weapons должен быть массивом до 30 видов оружия");
  const ids = new Set<string>();
  const weapons = value.map((item, index): CreatureWeapon => {
    if (!record(item)) throw new Error(`weapons[${index}] должен быть объектом`);
    const id = typeof item.id === "string" ? item.id.trim() : "";
    const name = typeof item.name === "string" ? item.name.trim() : "";
    const damageDice = typeof item.damageDice === "string" ? item.damageDice.trim() : "";
    if (!id || id.length > 80 || ids.has(id) || !name || name.length > 100 || !/^\d{1,2}d\d{1,3}([+-]\d{1,4})?$/i.test(damageDice)) throw new Error(`weapons[${index}] имеет некорректный id, name или damageDice`);
    ids.add(id);
    if (typeof item.damageType !== "string" || !(DAMAGE_TYPES as readonly string[]).includes(item.damageType)) throw new Error(`weapons[${index}].damageType недопустим`);
    if (item.ability !== undefined && (typeof item.ability !== "string" || !(ABILITIES as readonly string[]).includes(item.ability))) throw new Error(`weapons[${index}].ability недопустим`);
    if (typeof item.proficient !== "boolean") throw new Error(`weapons[${index}].proficient обязателен`);
    const reachFeet = int(item.reachFeet ?? 5, 0, 1000, `weapons[${index}].reachFeet`);
    const rangeFeet = int(item.rangeFeet ?? reachFeet, reachFeet, 1000, `weapons[${index}].rangeFeet`);
    const normalRangeFeet = item.normalRangeFeet === undefined ? undefined : int(item.normalRangeFeet, 1, 1000, `weapons[${index}].normalRangeFeet`);
    const longRangeFeet = item.longRangeFeet === undefined ? undefined : int(item.longRangeFeet, 1, 1000, `weapons[${index}].longRangeFeet`);
    if ((normalRangeFeet !== undefined || longRangeFeet !== undefined) && (normalRangeFeet === undefined || longRangeFeet === undefined || longRangeFeet < normalRangeFeet || rangeFeet !== longRangeFeet)) throw new Error(`weapons[${index}]: normalRangeFeet и longRangeFeet должны быть заданы вместе, а rangeFeet должен совпадать с longRangeFeet`);
    if (item.finesse !== undefined && typeof item.finesse !== "boolean") throw new Error(`weapons[${index}].finesse должен быть boolean`);
    const weaponType = item.weaponType === undefined ? (rangeFeet > reachFeet ? "ranged" : "melee") : item.weaponType;
    if (weaponType !== "melee" && weaponType !== "ranged") throw new Error(`weapons[${index}].weaponType должен быть melee или ranged`);
    if (item.light !== undefined && typeof item.light !== "boolean") throw new Error(`weapons[${index}].light должен быть boolean`);
    const hand = item.hand === undefined ? "main" : item.hand;
    if (hand !== "main" && hand !== "off") throw new Error(`weapons[${index}].hand должен быть main или off`);
    if (item.loading !== undefined && typeof item.loading !== "boolean") throw new Error(`weapons[${index}].loading должен быть boolean`);
    if (item.loading === true && weaponType !== "ranged") throw new Error(`weapons[${index}].loading допустим только для ranged-оружия`);
    if (item.light === true && weaponType !== "melee") throw new Error(`weapons[${index}].light допустим только для melee-оружия`);
    if (hand === "off" && (weaponType !== "melee" || item.light !== true)) throw new Error(`weapons[${index}]: слот off требует light melee-оружие`);
    // SagaForge house rule: ammunition is unlimited. Ignore legacy ammunitionType metadata.
    return { id, name, damageDice, damageType: item.damageType as DamageType, proficient: item.proficient, reachFeet, rangeFeet, weaponType, hand, ...(typeof item.light === "boolean" ? { light: item.light } : {}), ...(item.loading === true ? { loading: true } : {}), ...(normalRangeFeet !== undefined ? { normalRangeFeet, longRangeFeet } : {}), ...(item.ability ? { ability: item.ability as Ability } : {}), ...(typeof item.finesse === "boolean" ? { finesse: item.finesse } : {}) };
  });
  if (traitsValue !== undefined && !record(traitsValue)) throw new Error("damageTraits должен быть объектом");
  const traits: CreatureDamageTraits = {};
  if (record(traitsValue)) for (const key of ["resistance", "vulnerability", "immunity"] as const) {
    const list = traitsValue[key];
    if (list !== undefined && (!Array.isArray(list) || list.some((v) => typeof v !== "string" || !(DAMAGE_TYPES as readonly string[]).includes(v)))) throw new Error(`damageTraits.${key} содержит неизвестный тип урона`);
    if (Array.isArray(list)) traits[key] = [...new Set(list as DamageType[])];
  }
  return { weapons, damageTraits: traits };
}
