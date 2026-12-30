/**
 * Deterministic character calculations for D&D 5e (2014).
 *
 * Ability scores passed to these helpers are the final scores after racial
 * increases. The module does not silently apply racial bonuses a second time.
 */
export type DndAbility = "str" | "dex" | "con" | "int" | "wis" | "cha";
export type DndAbilities = Record<DndAbility, number>;

export const DND5E_2014_CLASSES = {
  Barbarian: { hitDie: 12, savingThrows: ["str", "con"], spellcastingAbility: null },
  Bard: { hitDie: 8, savingThrows: ["dex", "cha"], spellcastingAbility: "cha" },
  Cleric: { hitDie: 8, savingThrows: ["wis", "cha"], spellcastingAbility: "wis" },
  Druid: { hitDie: 8, savingThrows: ["int", "wis"], spellcastingAbility: "wis" },
  Fighter: { hitDie: 10, savingThrows: ["str", "con"], spellcastingAbility: null },
  Monk: { hitDie: 8, savingThrows: ["str", "dex"], spellcastingAbility: null },
  Paladin: { hitDie: 10, savingThrows: ["wis", "cha"], spellcastingAbility: "cha" },
  Ranger: { hitDie: 10, savingThrows: ["str", "dex"], spellcastingAbility: "wis" },
  Rogue: { hitDie: 8, savingThrows: ["dex", "int"], spellcastingAbility: null },
  Sorcerer: { hitDie: 6, savingThrows: ["con", "cha"], spellcastingAbility: "cha" },
  Warlock: { hitDie: 8, savingThrows: ["wis", "cha"], spellcastingAbility: "cha" },
  Wizard: { hitDie: 6, savingThrows: ["int", "wis"], spellcastingAbility: "int" },
} as const;

export const DND5E_2014_RACES = {
  Human: { speed: 30, size: "medium", bonuses: { str: 1, dex: 1, con: 1, int: 1, wis: 1, cha: 1 } },
  Elf: { speed: 30, size: "medium", bonuses: { dex: 2 } },
  Dwarf: { speed: 25, size: "medium", bonuses: { con: 2 } },
  Halfling: { speed: 25, size: "small", bonuses: { dex: 2 } },
  Dragonborn: { speed: 30, size: "medium", bonuses: { str: 2, cha: 1 } },
  Gnome: { speed: 25, size: "small", bonuses: { int: 2 } },
  "Half-Elf": { speed: 30, size: "medium", bonuses: { cha: 2 }, flexibleBonusCount: 2 },
  "Half-Orc": { speed: 30, size: "medium", bonuses: { str: 2, con: 1 } },
  Tiefling: { speed: 30, size: "medium", bonuses: { int: 1, cha: 2 } },
} as const;

export const DND5E_2014_BACKGROUNDS = {
  Acolyte: ["insight", "religion"],
  Criminal: ["deception", "stealth"],
  "Folk Hero": ["animalHandling", "survival"],
  Noble: ["history", "persuasion"],
  Sage: ["arcana", "history"],
  Soldier: ["athletics", "intimidation"],
  Charlatan: ["deception", "sleightOfHand"],
  Sailor: ["athletics", "perception"],
} as const;

export type ArmorDefinition = {
  id: string;
  name: string;
  baseAC: number;
  dexterityCap: number | null;
  category: "light" | "medium" | "heavy" | "none";
};

export const DND5E_2014_ARMOR: readonly ArmorDefinition[] = [
  { id: "unarmored", name: "Без доспеха", baseAC: 10, dexterityCap: null, category: "none" },
  { id: "padded", name: "Стёганый", baseAC: 11, dexterityCap: 2, category: "light" },
  { id: "leather", name: "Кожаный", baseAC: 11, dexterityCap: null, category: "light" },
  { id: "studded-leather", name: "Проклёпанный кожаный", baseAC: 12, dexterityCap: null, category: "light" },
  { id: "hide", name: "Шкурный", baseAC: 12, dexterityCap: 2, category: "medium" },
  { id: "chain-shirt", name: "Кольчужная рубаха", baseAC: 13, dexterityCap: 2, category: "medium" },
  { id: "scale-mail", name: "Чешуйчатый", baseAC: 14, dexterityCap: 2, category: "medium" },
  { id: "breastplate", name: "Кираса", baseAC: 14, dexterityCap: 2, category: "medium" },
  { id: "half-plate", name: "Полулаты", baseAC: 15, dexterityCap: 2, category: "medium" },
  { id: "ring-mail", name: "Колечный", baseAC: 14, dexterityCap: 0, category: "heavy" },
  { id: "chain-mail", name: "Кольчуга", baseAC: 16, dexterityCap: 0, category: "heavy" },
  { id: "splint", name: "Наборный", baseAC: 17, dexterityCap: 0, category: "heavy" },
  { id: "plate", name: "Латы", baseAC: 18, dexterityCap: 0, category: "heavy" },
] as const;

export function abilityModifier(score: number): number {
  assertIntegerRange(score, 1, 30, "Характеристика");
  return Math.floor((score - 10) / 2);
}

export function proficiencyBonus(level: number): number {
  assertIntegerRange(level, 1, 20, "Уровень");
  return 2 + Math.floor((level - 1) / 4);
}

export function calculateHitPoints(className: keyof typeof DND5E_2014_CLASSES, level: number, constitution: number): number {
  assertIntegerRange(level, 1, 20, "Уровень");
  const hitDie = DND5E_2014_CLASSES[className].hitDie;
  const conMod = abilityModifier(constitution);
  const firstLevel = Math.max(1, hitDie + conMod);
  const laterLevels = Math.max(1, Math.floor(hitDie / 2) + 1 + conMod);
  return firstLevel + (level - 1) * laterLevels;
}

export function calculateInitiative(dexterity: number): number {
  return abilityModifier(dexterity);
}

export function calculateSavingThrowBonus(
  ability: DndAbility,
  abilities: DndAbilities,
  proficient: boolean,
  level: number,
): number {
  return abilityModifier(abilities[ability]) + (proficient ? proficiencyBonus(level) : 0);
}

export function calculateSpellStats(
  className: keyof typeof DND5E_2014_CLASSES,
  level: number,
  abilities: DndAbilities,
): { ability: DndAbility; saveDC: number; attackBonus: number } | null {
  const ability = DND5E_2014_CLASSES[className].spellcastingAbility;
  if (!ability) return null;
  if ((className === "Paladin" || className === "Ranger") && level < 2) return null;
  const bonus = proficiencyBonus(level) + abilityModifier(abilities[ability]);
  return { ability, saveDC: 8 + bonus, attackBonus: bonus };
}

export function calculateArmorClass(input: {
  armorId: string;
  dexterity: number;
  shieldEquipped?: boolean;
}): number {
  const armor = DND5E_2014_ARMOR.find((item) => item.id === input.armorId);
  if (!armor) throw new Error("Неизвестный тип доспеха");
  const dex = abilityModifier(input.dexterity);
  const dexBonus = armor.dexterityCap === null ? dex : Math.min(dex, armor.dexterityCap);
  return armor.baseAC + dexBonus + (input.shieldEquipped ? 2 : 0);
}

export function calculateUnarmoredDefense(input: {
  className: "Barbarian" | "Monk";
  dexterity: number;
  constitution?: number;
  wisdom?: number;
  shieldEquipped?: boolean;
}): number {
  if (input.className === "Barbarian" && input.constitution === undefined) {
    throw new Error("Для варвара требуется Телосложение");
  }
  if (input.className === "Monk" && input.wisdom === undefined) {
    throw new Error("Для монаха требуется Мудрость");
  }
  if (input.className === "Monk" && input.shieldEquipped) {
    throw new Error("Монах не получает защиту без доспеха с надетым щитом");
  }
  const extra = input.className === "Barbarian"
    ? abilityModifier(input.constitution!)
    : abilityModifier(input.wisdom!);
  return 10 + abilityModifier(input.dexterity) + extra + (input.shieldEquipped ? 2 : 0);
}

function assertIntegerRange(value: number, min: number, max: number, label: string): void {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${label}: ожидается целое число от ${min} до ${max}`);
  }
}
