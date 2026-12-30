import type { Ability, CreatureCondition } from "@/lib/game-engine/creature";
import type { SpellDefinition, SpellEffect, SpellLevel, SpellSlotState } from "@/lib/game-engine/spellcasting";

export interface Dnd5e2014Spell extends SpellDefinition {
  school: string;
  rangeFeet: number;
  maxTargets?: number;
  classes: string[];
  components: { verbal: boolean; somatic: boolean; material: boolean; materialCostGp?: number; consumesMaterial?: boolean };
  description: string;
  upcastDice?: Record<number, string>;
}

const V = { verbal: true, somatic: false, material: false } as const;
const VS = { verbal: true, somatic: true, material: false } as const;
const VSM = { verbal: true, somatic: true, material: true } as const;

function damage(dice: string, damageType: string, savingThrow?: { ability: Ability; outcome: "half" | "none" }): SpellEffect {
  return { kind: "damage", dice, damageType, ...(savingThrow ? { savingThrow } : {}) };
}
function healing(dice: string): SpellEffect {
  return { kind: "healing", dice, addSpellcastingModifier: true };
}
function condition(conditionName: CreatureCondition, ability: Ability): SpellEffect {
  return { kind: "condition", condition: conditionName, savingThrow: { ability, outcome: "negate" } };
}

export const DND5E_2014_SPELLS: readonly Dnd5e2014Spell[] = [
  { id: "fire-bolt", name: "Огненный снаряд", level: 0, school: "Воплощение", castingTime: "action", targeting: "spell_attack", rangeFeet: 120, classes: ["sorcerer", "wizard"], components: V, effects: [damage("1d10", "fire")], description: "Дальний луч огня. Бросок атаки заклинанием." },
  { id: "ray-of-frost", name: "Луч холода", level: 0, school: "Воплощение", castingTime: "action", targeting: "spell_attack", rangeFeet: 60, classes: ["sorcerer", "wizard"], components: VS, effects: [damage("1d8", "cold")], description: "Ледяной луч наносит урон холодом." },
  { id: "chill-touch", name: "Леденящее прикосновение", level: 0, school: "Некромантия", castingTime: "action", targeting: "spell_attack", rangeFeet: 120, classes: ["sorcerer", "warlock", "wizard"], components: VS, effects: [damage("1d8", "necrotic")], description: "Призрачная рука поражает цель некротической энергией." },
  { id: "sacred-flame", name: "Священное пламя", level: 0, school: "Воплощение", castingTime: "action", targeting: "saving_throw", rangeFeet: 60, classes: ["cleric"], components: VS, effects: [damage("1d8", "radiant", { ability: "dex", outcome: "none" })], description: "Цель совершает спасбросок Ловкости; при успехе избегает урона." },
  { id: "poison-spray", name: "Ядовитые брызги", level: 0, school: "Воплощение", castingTime: "action", targeting: "saving_throw", rangeFeet: 10, classes: ["druid", "sorcerer", "warlock", "wizard"], components: VS, effects: [damage("1d12", "poison", { ability: "con", outcome: "none" })], description: "Цель совершает спасбросок Телосложения." },
  { id: "shocking-grasp", name: "Электрошок", level: 0, school: "Воплощение", castingTime: "action", targeting: "spell_attack", rangeFeet: 5, classes: ["sorcerer", "wizard"], components: VS, effects: [damage("1d8", "lightning")], description: "Молния поражает существо в пределах касания." },
  { id: "magic-missile", name: "Волшебная стрела", level: 1, school: "Воплощение", castingTime: "action", targeting: "automatic", rangeFeet: 120, classes: ["sorcerer", "wizard"], components: VS, effects: [damage("3d4+3", "force")], description: "Три магических дротика автоматически попадают в выбранную цель." },
  { id: "burning-hands", name: "Огненные ладони", level: 1, school: "Воплощение", castingTime: "action", targeting: "saving_throw", rangeFeet: 15, maxTargets: 6, classes: ["sorcerer", "wizard"], components: VS, effects: [damage("3d6", "fire", { ability: "dex", outcome: "half" })], upcastDice: { 2: "4d6", 3: "5d6", 4: "6d6", 5: "7d6", 6: "8d6", 7: "9d6", 8: "10d6", 9: "11d6" }, description: "Конус пламени; цель совершает спасбросок Ловкости, при успехе получает половину урона." },
  { id: "cure-wounds", name: "Лечение ран", level: 1, school: "Воплощение", castingTime: "action", targeting: "automatic", rangeFeet: 5, classes: ["bard", "cleric", "druid", "paladin", "ranger"], components: VS, effects: [healing("1d8")], upcastDice: { 2: "2d8", 3: "3d8", 4: "4d8", 5: "5d8", 6: "6d8", 7: "7d8", 8: "8d8", 9: "9d8" }, description: "Существо восстанавливает 1к8 + модификатор характеристики колдовства HP." },
  { id: "healing-word", name: "Лечащее слово", level: 1, school: "Воплощение", castingTime: "bonus_action", targeting: "automatic", rangeFeet: 60, classes: ["bard", "cleric", "druid"], components: V, effects: [healing("1d4")], upcastDice: { 2: "2d4", 3: "3d4", 4: "4d4", 5: "5d4", 6: "6d4", 7: "7d4", 8: "8d4", 9: "9d4" }, description: "Бонусным действием восстанавливает 1к4 + модификатор характеристики колдовства HP." },
  { id: "inflict-wounds", name: "Нанесение ран", level: 1, school: "Некромантия", castingTime: "action", targeting: "spell_attack", rangeFeet: 5, classes: ["cleric"], components: VS, effects: [damage("3d10", "necrotic")], upcastDice: { 2: "4d10", 3: "5d10", 4: "6d10", 5: "7d10", 6: "8d10", 7: "9d10", 8: "10d10", 9: "11d10" }, description: "Атака заклинанием в ближнем бою наносит некротический урон." },
  { id: "thunderwave", name: "Волна грома", level: 1, school: "Воплощение", castingTime: "action", targeting: "saving_throw", rangeFeet: 15, maxTargets: 6, classes: ["bard", "druid", "sorcerer", "wizard"], components: VS, effects: [damage("2d8", "thunder", { ability: "con", outcome: "half" })], upcastDice: { 2: "3d8", 3: "4d8", 4: "5d8", 5: "6d8", 6: "7d8", 7: "8d8", 8: "9d8", 9: "10d8" }, description: "Громовая волна; цель совершает спасбросок Телосложения." },
  { id: "guiding-bolt", name: "Направляющий снаряд", level: 1, school: "Воплощение", castingTime: "action", targeting: "spell_attack", rangeFeet: 120, classes: ["cleric"], components: VS, effects: [damage("4d6", "radiant")], upcastDice: { 2: "5d6", 3: "6d6", 4: "7d6", 5: "8d6", 6: "9d6", 7: "10d6", 8: "11d6", 9: "12d6" }, description: "Луч света наносит излучающий урон." },
  { id: "shatter", name: "Дребезги", level: 2, school: "Воплощение", castingTime: "action", targeting: "saving_throw", rangeFeet: 60, maxTargets: 8, classes: ["bard", "sorcerer", "warlock", "wizard"], components: VSM, effects: [damage("3d8", "thunder", { ability: "con", outcome: "half" })], upcastDice: { 3: "4d8", 4: "5d8", 5: "6d8", 6: "7d8", 7: "8d8", 8: "9d8", 9: "10d8" }, description: "Резкий звук наносит урон громом; спасбросок Телосложения уменьшает урон вдвое." },
  { id: "hold-person", name: "Удержание личности", level: 2, school: "Очарование", castingTime: "action", targeting: "saving_throw", rangeFeet: 60, classes: ["bard", "cleric", "druid", "sorcerer", "warlock", "wizard"], components: VSM, effects: [condition("paralyzed", "wis")], concentration: true, description: "Цель совершает спасбросок Мудрости; при провале становится парализованной. Требуется концентрация." },
  { id: "fireball", name: "Огненный шар", level: 3, school: "Воплощение", castingTime: "action", targeting: "saving_throw", rangeFeet: 150, maxTargets: 10, classes: ["sorcerer", "wizard"], components: VSM, effects: [damage("8d6", "fire", { ability: "dex", outcome: "half" })], upcastDice: { 4: "9d6", 5: "10d6", 6: "11d6", 7: "12d6", 8: "13d6", 9: "14d6" }, description: "Взрыв огня; цель совершает спасбросок Ловкости и при успехе получает половину урона." },
  { id: "lightning-bolt", name: "Молния", level: 3, school: "Воплощение", castingTime: "action", targeting: "saving_throw", rangeFeet: 100, maxTargets: 10, classes: ["sorcerer", "wizard"], components: VSM, effects: [damage("8d6", "lightning", { ability: "dex", outcome: "half" })], upcastDice: { 4: "9d6", 5: "10d6", 6: "11d6", 7: "12d6", 8: "13d6", 9: "14d6" }, description: "Линия молнии; цель совершает спасбросок Ловкости." },
  { id: "mass-healing-word", name: "Массовое лечащее слово", level: 3, school: "Воплощение", castingTime: "bonus_action", targeting: "automatic", rangeFeet: 60, maxTargets: 6, classes: ["bard", "cleric"], components: V, effects: [healing("1d4")], upcastDice: { 4: "2d4", 5: "3d4", 6: "4d4", 7: "5d4", 8: "6d4", 9: "7d4" }, description: "Бонусным действием лечит выбранных союзников: 1к4 + модификатор характеристики колдовства." },
  { id: "ray-of-sickness", name: "Луч болезни", level: 1, school: "Некромантия", castingTime: "action", targeting: "spell_attack", rangeFeet: 60, classes: ["sorcerer", "wizard"], components: VS, effects: [damage("2d8", "poison"), condition("poisoned", "con")], upcastDice: { 2: "3d8", 3: "4d8", 4: "5d8", 5: "6d8", 6: "7d8", 7: "8d8", 8: "9d8", 9: "10d8" }, description: "Луч яда наносит урон и может отравить цель. Спасбросок Телосложения отменяет отравление." },
  { id: "blindness-deafness", name: "Слепота/глухота", level: 2, school: "Некромантия", castingTime: "action", targeting: "saving_throw", rangeFeet: 30, classes: ["bard", "cleric", "sorcerer", "wizard"], components: V, effects: [condition("blinded", "con")], description: "Цель совершает спасбросок Телосложения; при провале становится ослеплённой." },
] as const;

const SPELLS_BY_ID = new Map(DND5E_2014_SPELLS.map((spell) => [spell.id, spell]));

export function getDnd5e2014Spell(spellId: string): Dnd5e2014Spell | null {
  return SPELLS_BY_ID.get(spellId) ?? null;
}

export function getDnd5e2014SpellsForClass(className: string): Dnd5e2014Spell[] {
  const normalizedClass = className.trim().toLowerCase();
  return DND5E_2014_SPELLS.filter((spell) => spell.classes.includes(normalizedClass));
}

export function resolveDnd5e2014Spell(spell: Dnd5e2014Spell, slotLevel: number): SpellDefinition {
  if (!Number.isInteger(slotLevel) || slotLevel < spell.level || slotLevel > 9) {
    throw new RangeError("Уровень ячейки недостаточен для этого заклинания");
  }
  const effects = spell.effects.map((effect) => {
    if ((effect.kind === "damage" || effect.kind === "healing") && spell.upcastDice?.[slotLevel]) {
      return { ...effect, dice: spell.upcastDice[slotLevel] };
    }
    return effect;
  });
  return { id: spell.id, name: spell.name, level: spell.level, castingTime: spell.castingTime, targeting: spell.targeting, effects, concentration: spell.concentration };
}

export function getSpellSlotStateFromUnknown(value: unknown): SpellSlotState | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const currentRaw = record.current;
  const maximumRaw = record.maximum;
  if (!currentRaw || typeof currentRaw !== "object" || Array.isArray(currentRaw)
      || !maximumRaw || typeof maximumRaw !== "object" || Array.isArray(maximumRaw)) return null;
  const current: Partial<Record<SpellLevel, number>> = {};
  const maximum: Partial<Record<SpellLevel, number>> = {};
  for (let level = 1; level <= 9; level += 1) {
    const currentCount = (currentRaw as Record<string, unknown>)[level];
    const maximumCount = (maximumRaw as Record<string, unknown>)[level];
    if (maximumCount !== undefined) {
      if (!Number.isInteger(maximumCount) || Number(maximumCount) < 0 || Number(maximumCount) > 20) return null;
      maximum[level as SpellLevel] = Number(maximumCount);
    }
    if (currentCount !== undefined) {
      if (!Number.isInteger(currentCount) || Number(currentCount) < 0 || Number(currentCount) > 20) return null;
      current[level as SpellLevel] = Number(currentCount);
    }
    if ((current[level as SpellLevel] ?? 0) > (maximum[level as SpellLevel] ?? 0)) return null;
  }
  return { current, maximum };
}
