import {
  ABILITIES,
  createCreature,
  type Ability,
  type Creature,
  type CreatureSize,
  type Skill,
} from "@/lib/game-engine/creature";
import { parseWeaponProfile } from "@/lib/game-engine/weapon-profile";
import { parseAttackRoutine } from "@/lib/game-engine/attack-routine";
import { getDnd5e2014AttacksPerAction } from "@/lib/game-engine/dnd5e2014/initial-combat-profile";
import { getDnd5e2014Spell, getSpellSlotStateFromUnknown } from "@/lib/game-engine/dnd5e2014/spell-catalog";
import type { SpellcastingProfile, SpellSlotState } from "@/lib/game-engine/spellcasting";

const SIZES: readonly CreatureSize[] = ["tiny", "small", "medium", "large", "huge", "gargantuan"];
const SKILLS: readonly Skill[] = [
  "acrobatics", "animalHandling", "arcana", "athletics", "deception", "history",
  "insight", "intimidation", "investigation", "medicine", "nature", "perception",
  "performance", "persuasion", "religion", "sleightOfHand", "stealth", "survival",
];

export interface GeneratorCharacterCombatSource {
  id: string;
  campaign_id: string;
  name: string;
  class_name: string;
  level: number;
  abilities: Record<string, unknown>;
}

export interface PlayerCombatProfile {
  armorClass: number;
  maxHitPoints: number;
  hitPoints?: number;
  temporaryHitPoints?: number;
  speed: number;
  size: CreatureSize;
  savingThrowProficiencies: Ability[];
  skillProficiencies: Skill[];
  weapons?: import("@/lib/game-engine/creature").CreatureWeapon[];
  damageTraits?: import("@/lib/game-engine/creature").CreatureDamageTraits;
  attackProfile?: import("@/lib/game-engine/attack-routine").AttackRoutine;
  twoWeaponFightingStyle?: boolean;
  spellcasting?: {
    profile: SpellcastingProfile;
    slots: SpellSlotState;
    focusItemId?: string | null;
  };
}

export interface ParsedPlayerCombatant {
  entityType: "player";
  name: string;
  characterId: string;
  positionX: number;
  positionY: number;
  initiative: number | null;
  initiativeOrder: number | null;
  statBlock: Creature;
  conditions: string[];
  resources: Record<string, unknown>;
}

export interface PlayerCombatantParseOptions {
  id: string;
  campaignId: string;
  mapWidth: number;
  mapHeight: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function integer(value: unknown, min: number, max: number, field: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${field}: ожидается целое число от ${min} до ${max}`);
  }
  return value;
}

function enumArray<T extends string>(value: unknown, allowed: readonly T[], field: string): T[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string" || !allowed.includes(item as T))) {
    throw new Error(`${field}: содержит недопустимые значения`);
  }
  return [...new Set(value as T[])];
}

function parseSpellcastingProfile(value: unknown): PlayerCombatProfile["spellcasting"] {
  if (value === undefined || value === null) return undefined;
  if (!isRecord(value) || !isRecord(value.profile)) throw new Error("combatProfile.spellcasting должен содержать profile и slots");
  const profile = value.profile;
  if (typeof profile.ability !== "string" || !ABILITIES.includes(profile.ability as Ability)) {
    throw new Error("spellcasting.profile.ability: выбери характеристику колдовства");
  }
  const parseSpellIds = (input: unknown, field: string): string[] => {
    if (!Array.isArray(input) || input.length > 100 || input.some((id) => typeof id !== "string" || !/^[a-z0-9-]{1,60}$/.test(id))) {
      throw new Error(`${field}: ожидается список ID заклинаний`);
    }
    const ids = [...new Set(input as string[])];
    for (const id of ids) if (!getDnd5e2014Spell(id)) throw new Error(`${field}: неизвестное заклинание ${id}`);
    return ids;
  };
  const knownSpellIds = parseSpellIds(profile.knownSpellIds, "spellcasting.profile.knownSpellIds");
  const preparedSpellIds = parseSpellIds(profile.preparedSpellIds, "spellcasting.profile.preparedSpellIds");
  if (profile.requiresPreparation !== undefined && typeof profile.requiresPreparation !== "boolean") throw new Error("spellcasting.profile.requiresPreparation должен быть boolean");
  if (profile.requiresKnownSpell !== undefined && typeof profile.requiresKnownSpell !== "boolean") throw new Error("spellcasting.profile.requiresKnownSpell должен быть boolean");
  if (profile.requiresKnownSpell !== false && preparedSpellIds.some((id) => !knownSpellIds.includes(id))) {
    throw new Error("Подготовить можно только известные заклинания");
  }
  const spellAttackBonus = profile.spellAttackBonus === undefined ? undefined : integer(profile.spellAttackBonus, -10, 50, "spellcasting.profile.spellAttackBonus");
  const spellSaveDC = profile.spellSaveDC === undefined ? undefined : integer(profile.spellSaveDC, 0, 50, "spellcasting.profile.spellSaveDC");
  const slots = getSpellSlotStateFromUnknown(value.slots);
  if (!slots) throw new Error("spellcasting.slots: некорректное количество ячеек заклинаний");
  const focusItemId = value.focusItemId === undefined || value.focusItemId === null
    ? null
    : typeof value.focusItemId === "string" && value.focusItemId.length <= 80 ? value.focusItemId : (() => { throw new Error("spellcasting.focusItemId: некорректный ID фокуса"); })();
  return {
    profile: {
      ability: profile.ability as Ability,
      knownSpellIds,
      preparedSpellIds,
      ...(spellAttackBonus !== undefined ? { spellAttackBonus } : {}),
      ...(spellSaveDC !== undefined ? { spellSaveDC } : {}),
      ...(profile.requiresPreparation !== undefined ? { requiresPreparation: profile.requiresPreparation } : {}),
      ...(profile.requiresKnownSpell !== undefined ? { requiresKnownSpell: profile.requiresKnownSpell } : {}),
    },
    slots,
    focusItemId,
  };
}

/** Validates and normalizes a reusable combat profile before it is persisted. */
export function parsePlayerCombatProfile(value: unknown): PlayerCombatProfile {
  if (value === undefined || value === null) {
    throw new Error("combatProfile обязателен: сначала заполните боевой лист персонажа");
  }
  if (!isRecord(value)) throw new Error("combatProfile должен быть объектом");
  const size = value.size;
  if (typeof size !== "string" || !SIZES.includes(size as CreatureSize)) {
    throw new Error("combatProfile.size: укажите корректный размер существа");
  }
  const maxHitPoints = integer(value.maxHitPoints, 1, 9999, "combatProfile.maxHitPoints");
  const hitPoints = value.hitPoints === undefined
    ? maxHitPoints
    : integer(value.hitPoints, 0, maxHitPoints, "combatProfile.hitPoints");
  const combat = parseWeaponProfile(value.weapons ?? [], value.damageTraits);
  const attackProfile = parseAttackRoutine(value.attackProfile);
  if (value.twoWeaponFightingStyle !== undefined && typeof value.twoWeaponFightingStyle !== "boolean") throw new Error("combatProfile.twoWeaponFightingStyle должен быть boolean");
  return {
    ...combat,
    attackProfile,
    twoWeaponFightingStyle: value.twoWeaponFightingStyle === true,
    armorClass: integer(value.armorClass, 0, 30, "Armor Class (combatProfile.armorClass)"),
    maxHitPoints,
    hitPoints,
    temporaryHitPoints: value.temporaryHitPoints === undefined
      ? 0
      : integer(value.temporaryHitPoints, 0, 9999, "combatProfile.temporaryHitPoints"),
    speed: integer(value.speed, 0, 120, "combatProfile.speed"),
    size: size as CreatureSize,
    savingThrowProficiencies: enumArray(value.savingThrowProficiencies, ABILITIES, "combatProfile.savingThrowProficiencies"),
    skillProficiencies: enumArray(value.skillProficiencies, SKILLS, "combatProfile.skillProficiencies"),
    ...(value.spellcasting !== undefined ? { spellcasting: parseSpellcastingProfile(value.spellcasting) } : {}),
  };
}

/**
 * Builds a canonical engine Creature from a saved SagaForge character.
 * AC, HP, speed, size and proficiencies are deliberately required from a combat sheet: the
 * generator schema does not store equipment, hit-die rolls, race speed or proficiency choices.
 */
export function parsePlayerCharacterCombatantRequest(
  body: unknown,
  character: GeneratorCharacterCombatSource,
  options: PlayerCombatantParseOptions,
): ParsedPlayerCombatant {
  if (!isRecord(body)) throw new Error("Тело запроса должно быть объектом");
  if (body.characterId !== character.id) throw new Error("Персонаж не совпадает с запрошенным ID");
  if (character.campaign_id !== options.campaignId) throw new Error("Персонаж не принадлежит этой кампании");
  if (typeof character.name !== "string" || !character.name.trim()) throw new Error("У персонажа отсутствует имя");
  const level = integer(character.level, 1, 20, "level");
  if (!isRecord(character.abilities)) throw new Error("У персонажа отсутствуют характеристики");

  const abilities = {} as Record<Ability, number>;
  for (const ability of ABILITIES) abilities[ability] = integer(character.abilities[ability], 1, 30, `abilities.${ability}`);

  const profile = parsePlayerCombatProfile(body.combatProfile);

  const statBlock = createCreature({
    id: options.id,
    name: character.name.trim(),
    level,
    abilities,
    armorClass: profile.armorClass,
    maxHitPoints: profile.maxHitPoints,
    hitPoints: profile.hitPoints,
    temporaryHitPoints: profile.temporaryHitPoints,
    speed: profile.speed,
    size: profile.size,
    savingThrowProficiencies: profile.savingThrowProficiencies,
    skillProficiencies: profile.skillProficiencies,
    weapons: profile.weapons,
    damageTraits: profile.damageTraits,
    attackProfile: {
      attacksPerAction: getDnd5e2014AttacksPerAction(character.class_name, level),
    },
    twoWeaponFightingStyle: profile.twoWeaponFightingStyle,
  });

  const positionX = integer(body.positionX, 0, options.mapWidth - 1, "positionX");
  const positionY = integer(body.positionY, 0, options.mapHeight - 1, "positionY");
  const initiative = body.initiative === undefined || body.initiative === null
    ? null : integer(body.initiative, -100, 100, "initiative");
  const initiativeOrder = body.initiativeOrder === undefined || body.initiativeOrder === null
    ? null : integer(body.initiativeOrder, 0, 1000, "initiativeOrder");

  return {
    entityType: "player",
    name: character.name.trim(),
    characterId: character.id,
    positionX,
    positionY,
    initiative,
    initiativeOrder,
    statBlock,
    conditions: [],
    // SagaForge house rule: ammunition is unlimited; legacy counts are intentionally ignored.
    resources: profile.spellcasting ? {
      spellcasting: profile.spellcasting.profile,
      spell_slots: {
        current: { ...profile.spellcasting.slots.maximum },
        maximum: { ...profile.spellcasting.slots.maximum },
      },
      concentration_spell: null,
      ...(profile.spellcasting.focusItemId ? { spell_focus_item_id: profile.spellcasting.focusItemId } : {}),
    } : {},
  };
}
