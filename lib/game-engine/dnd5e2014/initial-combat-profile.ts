import {
  DND5E_2014_CLASSES,
  DND5E_2014_RACES,
  abilityModifier,
  calculateHitPoints,
  calculateUnarmoredDefense,
  type DndAbilities,
} from "@/lib/game-engine/dnd5e2014/character-calculations";
import type { PlayerCombatProfile } from "@/lib/game-engine/player-character-adapter";

export interface InitialCombatCharacter {
  class_name: string;
  race_name: string;
  background_name: string;
  level: number;
  abilities: Record<string, unknown>;
}

const BACKGROUND_SKILLS: Record<string, string[]> = {
  Acolyte: ["insight", "religion"],
  Criminal: ["deception", "stealth"],
  "Folk Hero": ["animalHandling", "survival"],
  Noble: ["history", "persuasion"],
  Sage: ["arcana", "history"],
  Soldier: ["athletics", "intimidation"],
  Charlatan: ["deception", "sleightOfHand"],
  Sailor: ["athletics", "perception"],
};

const CLASS_ALIASES: Record<string, keyof typeof DND5E_2014_CLASSES> = {
  варвар: "Barbarian", бард: "Bard", жрец: "Cleric",
  друид: "Druid", воин: "Fighter", монах: "Monk", паладин: "Paladin",
  следопыт: "Ranger", плут: "Rogue", разбойник: "Rogue", чародей: "Sorcerer",
  колдун: "Warlock", волшебник: "Wizard", маг: "Wizard",
};

const RACE_ALIASES: Record<string, keyof typeof DND5E_2014_RACES> = {
  человек: "Human", люди: "Human", эльф: "Elf", эльфы: "Elf", дворф: "Dwarf", гном: "Gnome",
  полурослик: "Halfling", драконорожденный: "Dragonborn", полуэльф: "Half-Elf",
  полуорк: "Half-Orc", тифлинг: "Tiefling",
};

function normalized(value: string): string {
  return value.trim().toLocaleLowerCase("ru-RU");
}

/**
 * Standard D&D 5e (2014) Extra Attack progression.
 * Subclass-specific features are not inferred.
 */
export function getDnd5e2014AttacksPerAction(
  classNameValue: string,
  level: number,
): number {
  if (typeof classNameValue !== "string" || !classNameValue.trim()) {
    throw new Error("Class name is required.");
  }

  if (!Number.isInteger(level) || level < 1 || level > 20) {
    throw new Error("Character level must be from 1 to 20.");
  }

  const className = (
    Object.keys(DND5E_2014_CLASSES) as Array<keyof typeof DND5E_2014_CLASSES>
  ).find((name) => normalized(name) === normalized(classNameValue))
    ?? CLASS_ALIASES[normalized(classNameValue)];

  if (!className) {
    throw new Error(`Unsupported D&D 5e class: ${classNameValue}`);
  }

  if (className === "Fighter") {
    if (level >= 20) return 4;
    if (level >= 11) return 3;
    if (level >= 5) return 2;
    return 1;
  }

  if (
    level >= 5 &&
    ["Barbarian", "Monk", "Paladin", "Ranger"].includes(className)
  ) {
    return 2;
  }

  return 1;
}
export function assertSupportedDnd5e2014Race(raceNameValue: string): void {
  if (typeof raceNameValue !== "string" || !raceNameValue.trim()) {
    throw new Error("У персонажа не указана раса.");
  }
  const raceName = (Object.keys(DND5E_2014_RACES) as Array<keyof typeof DND5E_2014_RACES>)
    .find((name) => normalized(name) === normalized(raceNameValue))
    ?? RACE_ALIASES[normalized(raceNameValue)];
  if (!raceName) {
    throw new Error(`Раса «${raceNameValue}» не поддерживается в D&D 5e 2014. Расы Skyrim доступны только в отдельном режиме Skyrim.`);
  }
}

function getAbilityScores(value: Record<string, unknown>): DndAbilities {
  const keys = ["str", "dex", "con", "int", "wis", "cha"] as const;
  const result = {} as DndAbilities;
  for (const key of keys) {
    const score = value[key];
    if (typeof score !== "number" || !Number.isInteger(score) || score < 1 || score > 30) {
      throw new Error(`У персонажа некорректная характеристика ${key.toUpperCase()}.`);
    }
    result[key] = score;
  }
  return result;
}

/**
 * Creates a conservative, rules-valid starting profile for an unequipped standard
 * D&D 5e (2014) character. Existing ability scores are treated as final; racial
 * bonuses are intentionally not applied a second time.
 */
export function createInitialDnd5eCombatProfile(
  character: InitialCombatCharacter,
): PlayerCombatProfile {
  const className = (Object.keys(DND5E_2014_CLASSES) as Array<keyof typeof DND5E_2014_CLASSES>)
    .find((name) => normalized(name) === normalized(character.class_name))
    ?? CLASS_ALIASES[normalized(character.class_name)];
  if (!className) {
    throw new Error(`Класс «${character.class_name}» пока не поддерживается автоматическим боевым листом D&D 5e 2014.`);
  }

  const raceName = (Object.keys(DND5E_2014_RACES) as Array<keyof typeof DND5E_2014_RACES>)
    .find((name) => normalized(name) === normalized(character.race_name))
    ?? RACE_ALIASES[normalized(character.race_name)];
  assertSupportedDnd5e2014Race(character.race_name);
  if (!raceName) throw new Error("Не удалось определить расу D&D 5e 2014.");

  if (!Number.isInteger(character.level) || character.level < 1 || character.level > 20) {
    throw new Error("Уровень персонажа должен быть от 1 до 20.");
  }
  const abilities = getAbilityScores(character.abilities);
  const race = DND5E_2014_RACES[raceName];
  const classInfo = DND5E_2014_CLASSES[className];

  let armorClass = 10 + abilityModifier(abilities.dex);
  if (className === "Barbarian") {
    armorClass = calculateUnarmoredDefense({
      className: "Barbarian", dexterity: abilities.dex, constitution: abilities.con,
    });
  } else if (className === "Monk") {
    armorClass = calculateUnarmoredDefense({
      className: "Monk", dexterity: abilities.dex, wisdom: abilities.wis,
    });
  }

  const backgroundKey = Object.keys(BACKGROUND_SKILLS)
    .find((name) => normalized(name) === normalized(character.background_name));

  return {
    armorClass,
    maxHitPoints: calculateHitPoints(className, character.level, abilities.con),
    hitPoints: calculateHitPoints(className, character.level, abilities.con),
    temporaryHitPoints: 0,
    speed: race.speed,
    size: race.size,
    savingThrowProficiencies: [...classInfo.savingThrows],
    skillProficiencies: backgroundKey ? [...BACKGROUND_SKILLS[backgroundKey]] as PlayerCombatProfile["skillProficiencies"] : [],
    attackProfile: {
      attacksPerAction: getDnd5e2014AttacksPerAction(className, character.level),
    },
    weapons: [],
    twoWeaponFightingStyle: false,
  };
}
