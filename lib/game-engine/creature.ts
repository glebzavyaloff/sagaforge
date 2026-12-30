/**
 * Core creature model for D&D 5e (2014).
 * This module contains deterministic rules only; AI must not mutate game state directly.
 */

export const ABILITIES = ["str", "dex", "con", "int", "wis", "cha"] as const;
export type Ability = (typeof ABILITIES)[number];
export type AbilityScores = Record<Ability, number>;

export const SKILLS = {
  acrobatics: "dex",
  animalHandling: "wis",
  arcana: "int",
  athletics: "str",
  deception: "cha",
  history: "int",
  insight: "wis",
  intimidation: "cha",
  investigation: "int",
  medicine: "wis",
  nature: "int",
  perception: "wis",
  performance: "cha",
  persuasion: "cha",
  religion: "int",
  sleightOfHand: "dex",
  stealth: "dex",
  survival: "wis",
} as const satisfies Record<string, Ability>;

export type Skill = keyof typeof SKILLS;
export type CreatureSize = "tiny" | "small" | "medium" | "large" | "huge" | "gargantuan";

export type CreatureCondition =
  | "blinded"
  | "charmed"
  | "deafened"
  | "exhaustion"
  | "frightened"
  | "grappled"
  | "incapacitated"
  | "invisible"
  | "paralyzed"
  | "petrified"
  | "poisoned"
  | "prone"
  | "restrained"
  | "stunned"
  | "unconscious";

export interface CreatureWeapon {
  id: string;
  name: string;
  damageDice: string;
  damageType: import("./effects/damage").DamageType;
  ability?: Ability;
  finesse?: boolean;
  proficient: boolean;
  reachFeet: number;
  rangeFeet: number;
  /** Normal range for ranged weapons; omitted preserves legacy range semantics. */
  normalRangeFeet?: number;
  /** Long range for ranged weapons; attacks beyond normal range have disadvantage. */
  longRangeFeet?: number;
  /** Weapon category for 2014 two-weapon fighting; ammunition is unlimited in SagaForge. */
  weaponType?: "melee" | "ranged";
  light?: boolean;
  hand?: "main" | "off";
  ammunitionType?: string;
  loading?: boolean;
}

export interface CreatureDamageTraits {
  resistance?: import("./effects/damage").DamageType[];
  vulnerability?: import("./effects/damage").DamageType[];
  immunity?: import("./effects/damage").DamageType[];
}

export interface Creature {
  attackProfile?: import("./attack-routine").AttackRoutine;
  twoWeaponFightingStyle?: boolean;
  id: string;
  name: string;
  level?: number;
  abilities: AbilityScores;
  proficiencyBonus: number;
  armorClass: number;
  maxHitPoints: number;
  hitPoints: number;
  temporaryHitPoints: number;
  speed: number;
  size: CreatureSize;
  savingThrowProficiencies: Ability[];
  skillProficiencies: Skill[];
  conditions: CreatureCondition[];
  weapons?: CreatureWeapon[];
  damageTraits?: CreatureDamageTraits;
}

export interface CreateCreatureInput {
  id: string;
  name: string;
  level?: number;
  abilities: AbilityScores;
  armorClass: number;
  maxHitPoints: number;
  hitPoints?: number;
  temporaryHitPoints?: number;
  speed?: number;
  size?: CreatureSize;
  savingThrowProficiencies?: Ability[];
  skillProficiencies?: Skill[];
  /** Override for monsters whose proficiency bonus is based on CR, not character level. */
  proficiencyBonus?: number;
  weapons?: CreatureWeapon[];
  damageTraits?: CreatureDamageTraits;
  attackProfile?: import("./attack-routine").AttackRoutine;
  twoWeaponFightingStyle?: boolean;
}

export interface HitPointChange {
  creature: Creature;
  amountApplied: number;
  remaining: number;
}

const ABILITY_NAMES: Ability[] = [...ABILITIES];

function assertIntegerInRange(value: number, min: number, max: number, field: string): void {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(`${field} must be an integer between ${min} and ${max}`);
  }
}

export function getAbilityModifier(score: number): number {
  assertIntegerInRange(score, 1, 30, "Ability score");
  return Math.floor((score - 10) / 2);
}

/** Player-character proficiency bonus by total character level (2014 rules). */
export function getProficiencyBonus(level: number): number {
  assertIntegerInRange(level, 1, 20, "Character level");
  return Math.ceil(level / 4) + 1;
}

export function createCreature(input: CreateCreatureInput): Creature {
  if (!input.id.trim()) throw new Error("Creature id is required");
  if (!input.name.trim()) throw new Error("Creature name is required");
  if (input.level !== undefined) {
    assertIntegerInRange(input.level, 1, 20, "Character level");
  }
  assertIntegerInRange(input.armorClass, 0, 30, "Armor Class");
  assertIntegerInRange(input.maxHitPoints, 1, 9999, "Maximum hit points");
  const hitPoints = input.hitPoints ?? input.maxHitPoints;
  assertIntegerInRange(hitPoints, 0, input.maxHitPoints, "Hit points");
  const temporaryHitPoints = input.temporaryHitPoints ?? 0;
  assertIntegerInRange(temporaryHitPoints, 0, 9999, "Temporary hit points");
  const speed = input.speed ?? 30;
  assertIntegerInRange(speed, 0, 120, "Speed");

  for (const ability of ABILITY_NAMES) {
    assertIntegerInRange(input.abilities[ability], 1, 30, `${ability} score`);
  }

  const proficiencyBonus = input.proficiencyBonus ?? (input.level !== undefined ? getProficiencyBonus(input.level) : undefined);
  if (proficiencyBonus === undefined) {
    throw new Error("Provide a character level or an explicit proficiency bonus");
  }
  assertIntegerInRange(proficiencyBonus, 2, 9, "Proficiency bonus");

  return {
    id: input.id,
    name: input.name,
    level: input.level,
    abilities: { ...input.abilities },
    proficiencyBonus,
    armorClass: input.armorClass,
    maxHitPoints: input.maxHitPoints,
    hitPoints,
    temporaryHitPoints,
    speed,
    size: input.size ?? "medium",
    savingThrowProficiencies: [...(input.savingThrowProficiencies ?? [])],
    skillProficiencies: [...(input.skillProficiencies ?? [])],
    conditions: [],
    ...(input.weapons ? { weapons: input.weapons.map((weapon) => ({ ...weapon })) } : {}),
    ...(input.damageTraits ? { damageTraits: { ...input.damageTraits } } : {}),
    ...(input.attackProfile ? { attackProfile: { ...input.attackProfile, ...(input.attackProfile.multiattack ? { multiattack: input.attackProfile.multiattack.map((entry) => ({ ...entry })) } : {}) } } : {}),
    ...(input.twoWeaponFightingStyle === true ? { twoWeaponFightingStyle: true } : {}),
  };
}

export function getSavingThrowBonus(creature: Creature, ability: Ability): number {
  const modifier = getAbilityModifier(creature.abilities[ability]);
  return modifier + (creature.savingThrowProficiencies.includes(ability) ? creature.proficiencyBonus : 0);
}

export function getSkillCheckBonus(creature: Creature, skill: Skill): number {
  const ability = SKILLS[skill];
  const modifier = getAbilityModifier(creature.abilities[ability]);
  return modifier + (creature.skillProficiencies.includes(skill) ? creature.proficiencyBonus : 0);
}

export function getInitiativeBonus(creature: Creature): number {
  return getAbilityModifier(creature.abilities.dex);
}

/** Temporary hit points absorb damage before ordinary hit points. */
export function applyDamage(creature: Creature, damage: number): HitPointChange {
  assertIntegerInRange(damage, 0, 9999, "Damage");
  const temporaryDamage = Math.min(creature.temporaryHitPoints, damage);
  const remainingDamage = damage - temporaryDamage;
  const hitPointDamage = Math.min(creature.hitPoints, remainingDamage);
  const updated: Creature = {
    ...creature,
    temporaryHitPoints: creature.temporaryHitPoints - temporaryDamage,
    hitPoints: creature.hitPoints - hitPointDamage,
  };
  return {
    creature: updated,
    amountApplied: temporaryDamage + hitPointDamage,
    remaining: updated.hitPoints,
  };
}

/** Healing restores ordinary hit points, never temporary hit points. */
export function applyHealing(creature: Creature, healing: number): HitPointChange {
  assertIntegerInRange(healing, 0, 9999, "Healing");
  const hitPointHealing = Math.min(healing, creature.maxHitPoints - creature.hitPoints);
  const updated: Creature = { ...creature, hitPoints: creature.hitPoints + hitPointHealing };
  return {
    creature: updated,
    amountApplied: hitPointHealing,
    remaining: updated.hitPoints,
  };
}

export function addCondition(creature: Creature, condition: CreatureCondition): Creature {
  if (creature.conditions.includes(condition)) return creature;
  return { ...creature, conditions: [...creature.conditions, condition] };
}

export function removeCondition(creature: Creature, condition: CreatureCondition): Creature {
  return { ...creature, conditions: creature.conditions.filter((item) => item !== condition) };
}
