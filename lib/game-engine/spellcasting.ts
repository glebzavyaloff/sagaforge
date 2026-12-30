/**
 * Spellcasting primitives for D&D 5e (2014).
 * This module resolves a deliberately small, data-driven set of spell effects.
 * Range, line of sight, area templates, components, class lists and spell-specific
 * exceptions are validated by higher-level modules and are not inferred here.
 */
import {
  addCondition,
  applyDamage,
  applyHealing,
  getAbilityModifier,
  getSavingThrowBonus,
  type Ability,
  type Creature,
  type CreatureCondition,
} from "./creature";
import { resolveDamage, type DamageTraits } from "./effects/damage";
import {
  rollDie,
  rollDice,
  type RandomSource,
} from "./combat";
import {
  spendAction,
  spendBonusAction,
  spendReaction,
  type TurnResources,
} from "./action-economy";

export type SpellLevel = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
export type SpellCastingTime = "action" | "bonus_action" | "reaction";
export type SpellTargeting = "spell_attack" | "saving_throw" | "automatic";
export type SavingThrowOutcome = "half" | "none";

export interface SpellSlotState {
  current: Partial<Record<SpellLevel, number>>;
  maximum: Partial<Record<SpellLevel, number>>;
}

export interface SpellcastingProfile {
  ability: Ability;
  /** Optional override for multiclass or feature-specific spellcasting values. */
  spellAttackBonus?: number;
  spellSaveDC?: number;
  knownSpellIds: string[];
  preparedSpellIds: string[];
  /** Set false for classes such as sorcerers that do not prepare spells. */
  requiresPreparation?: boolean;
  /** Set false for creatures whose spell list is defined entirely by their stat block. */
  requiresKnownSpell?: boolean;
}

export interface SpellDamageEffect {
  kind: "damage";
  dice: string;
  damageType: string;
  savingThrow?: { ability: Ability; outcome: SavingThrowOutcome };
}

export interface SpellHealingEffect {
  kind: "healing";
  dice: string;
  addSpellcastingModifier?: boolean;
}

export interface SpellConditionEffect {
  kind: "condition";
  condition: CreatureCondition;
  savingThrow?: { ability: Ability; outcome: "negate" };
}

export type SpellEffect = SpellDamageEffect | SpellHealingEffect | SpellConditionEffect;

export interface SpellDefinition {
  id: string;
  name: string;
  level: 0 | SpellLevel;
  castingTime: SpellCastingTime;
  targeting: SpellTargeting;
  effects: SpellEffect[];
  concentration?: boolean;
}

export interface ConcentrationState {
  spellId: string;
  spellName: string;
  startedByCreatureId: string;
}

export type SpellEffectEvent =
  | {
      kind: "damage";
      before: Creature;
      after: Creature;
      damageApplied: number;
      damageReceived: number;
      overkillDamage: number;
      critical: boolean;
      damageType: string;
    }
  | {
      kind: "healing";
      before: Creature;
      after: Creature;
      healingApplied: number;
    }
  | {
      kind: "condition";
      before: Creature;
      after: Creature;
      condition: CreatureCondition;
    };

export interface SpellTargetResult {
  creature: Creature;
  attackRoll?: number;
  attackTotal?: number;
  hit?: boolean;
  critical?: boolean;
  savingThrows: Array<{ ability: Ability; roll: number; total: number; dc: number; success: boolean }>;
  damageRolls: Array<{ notation: string; rolls: number[]; total: number; effectiveTotal: number; damageApplied: number; damageType: string; halved: boolean }>;
  healingRolls: Array<{ notation: string; rolls: number[]; total: number; modifier: number; healingApplied: number }>;
  damageApplied: number;
  healingApplied: number;
  conditionsApplied: CreatureCondition[];
  effectEvents: SpellEffectEvent[];
}

export interface CastSpellResult {
  caster: Creature;
  targets: SpellTargetResult[];
  slotState: SpellSlotState;
  turnResources: TurnResources;
  concentration: ConcentrationState | null;
  slotLevelUsed: number;
  spellAttackBonus: number;
  spellSaveDC: number;
}

function assertSlotCount(value: number, label: string): void {
  if (!Number.isInteger(value) || value < 0 || value > 20) {
    throw new RangeError(`${label} must be an integer between 0 and 20`);
  }
}

function validateSpell(spell: SpellDefinition): void {
  if (!spell.id.trim() || !spell.name.trim()) throw new Error("Spell id and name are required");
  if (!Number.isInteger(spell.level) || spell.level < 0 || spell.level > 9) {
    throw new RangeError("Spell level must be between 0 and 9");
  }
  if (spell.effects.length === 0) throw new Error("A spell must have at least one effect");
  for (const effect of spell.effects) {
    if (effect.kind === "damage" || effect.kind === "healing") {
      // Validate notation before any resources are spent.
      if (!/^\d{1,2}d\d{1,3}([+-]\d{1,4})?$/i.test(effect.dice.trim())) {
        throw new Error(`Invalid spell dice notation: ${effect.dice}`);
      }
    }
    if (effect.kind === "damage" && !effect.damageType.trim()) {
      throw new Error("Damage type is required");
    }
  }
}

export function createSpellSlotState(
  maximum: Partial<Record<SpellLevel, number>>,
  current: Partial<Record<SpellLevel, number>> = maximum,
): SpellSlotState {
  const levels: SpellLevel[] = [1, 2, 3, 4, 5, 6, 7, 8, 9];
  const safeMaximum: Partial<Record<SpellLevel, number>> = {};
  const safeCurrent: Partial<Record<SpellLevel, number>> = {};
  for (const level of levels) {
    const max = maximum[level] ?? 0;
    const now = current[level] ?? max;
    assertSlotCount(max, `Level ${level} maximum slots`);
    assertSlotCount(now, `Level ${level} current slots`);
    if (now > max) throw new RangeError(`Level ${level} current slots cannot exceed maximum slots`);
    if (max > 0) safeMaximum[level] = max;
    if (now > 0) safeCurrent[level] = now;
  }
  return { current: safeCurrent, maximum: safeMaximum };
}

export function getSpellAttackBonus(caster: Creature, profile: SpellcastingProfile): number {
  return profile.spellAttackBonus ?? (getAbilityModifier(caster.abilities[profile.ability]) + caster.proficiencyBonus);
}

export function getSpellSaveDC(caster: Creature, profile: SpellcastingProfile): number {
  return profile.spellSaveDC ?? (8 + getAbilityModifier(caster.abilities[profile.ability]) + caster.proficiencyBonus);
}

function spendSlot(state: SpellSlotState, spellLevel: number, slotLevel: number): SpellSlotState {
  if (spellLevel === 0) return state;
  if (slotLevel < spellLevel || slotLevel > 9) throw new Error("Spell slot level is not sufficient");
  const available = state.current[slotLevel as SpellLevel] ?? 0;
  if (available < 1) throw new Error(`No level ${slotLevel} spell slots remaining`);
  return {
    ...state,
    current: { ...state.current, [slotLevel]: available - 1 },
    maximum: { ...state.maximum },
  };
}

function spendTurnResource(
  resources: TurnResources,
  caster: Creature,
  castingTime: SpellCastingTime,
): TurnResources {
  const result = castingTime === "action"
    ? spendAction(resources, caster, "cast_spell")
    : castingTime === "bonus_action"
      ? spendBonusAction(resources, caster, "cast_spell")
      : spendReaction(resources, caster);
  if (!result.ok) throw new Error(`Cannot cast spell: ${result.reason}`);
  return result.resources;
}

function rollSavingThrow(
  target: Creature,
  ability: Ability,
  dc: number,
  random: RandomSource,
): { roll: number; total: number; dc: number; success: boolean } {
  const roll = rollDie(20, random);
  const total = roll + getSavingThrowBonus(target, ability);
  // Natural 1 and 20 have no automatic effect on ordinary saving throws.
  return { roll, total, dc, success: total >= dc };
}

/**
 * Casts a spell against already-selected targets. The caller must validate range,
 * line of sight, target eligibility and area-of-effect geometry before calling.
 * This function is immutable: it returns updated creatures and resources.
 */
export function castSpell(
  caster: Creature,
  targets: Creature[],
  spell: SpellDefinition,
  profile: SpellcastingProfile,
  slotState: SpellSlotState,
  turnResources: TurnResources,
  currentConcentration: ConcentrationState | null = null,
  slotLevel: number = spell.level,
  random: RandomSource = Math.random,
  targetDamageTraits: Record<string, DamageTraits> = {},
): CastSpellResult {
  validateSpell(spell);
  if (caster.hitPoints <= 0) throw new Error("An unconscious or dead creature cannot cast a spell");
  if (turnResources.creatureId !== caster.id) throw new Error("Turn resources belong to another creature");
  if (targets.length === 0) throw new Error("At least one target is required");
  if (profile.requiresKnownSpell !== false && !profile.knownSpellIds.includes(spell.id)) {
    throw new Error("Spell is not known by this caster");
  }
  if (profile.requiresPreparation !== false && !profile.preparedSpellIds.includes(spell.id)) {
    throw new Error("Spell is not prepared by this caster");
  }
  if (spell.level === 0 && slotLevel !== 0) throw new Error("Cantrips do not use spell slots");
  if (spell.level > 0 && (!Number.isInteger(slotLevel) || slotLevel < spell.level || slotLevel > 9)) {
    throw new Error("Invalid spell slot level");
  }

  // Validate action availability and spell slots before resolving any random rolls.
  const nextResources = spendTurnResource(turnResources, caster, spell.castingTime);
  const nextSlots = spendSlot(slotState, spell.level, slotLevel);
  const spellAttackBonus = getSpellAttackBonus(caster, profile);
  const spellSaveDC = getSpellSaveDC(caster, profile);
  const targetResults: SpellTargetResult[] = targets.map((originalTarget) => {
    let target = originalTarget;
    let attackRoll: number | undefined;
    let attackTotal: number | undefined;
    let hit: boolean | undefined;
    let critical = false;
    let damageApplied = 0;
    let healingApplied = 0;
    const savingThrows: SpellTargetResult["savingThrows"] = [];
    const damageRolls: SpellTargetResult["damageRolls"] = [];
    const healingRolls: SpellTargetResult["healingRolls"] = [];
    const conditionsApplied: CreatureCondition[] = [];
    const effectEvents: SpellEffectEvent[] = [];

    if (spell.targeting === "spell_attack") {
      attackRoll = rollDie(20, random);
      attackTotal = attackRoll + spellAttackBonus;
      critical = attackRoll === 20;
      hit = critical || (attackRoll !== 1 && attackTotal >= target.armorClass);
      if (!hit) {
        return { creature: target, attackRoll, attackTotal, hit, critical, savingThrows, damageRolls, healingRolls, damageApplied, healingApplied, conditionsApplied, effectEvents };
      }
    }

    for (const effect of spell.effects) {
      if (effect.kind === "damage") {
        let apply = true;
        let halfDamage = false;
        if (effect.savingThrow) {
          const save = rollSavingThrow(target, effect.savingThrow.ability, spellSaveDC, random);
          savingThrows.push({ ability: effect.savingThrow.ability, ...save });
          if (save.success) {
            if (effect.savingThrow.outcome === "none") apply = false;
            else halfDamage = true;
          }
        }
        if (apply) {
          const rolled = rollDice(effect.dice, random, critical ? 2 : 1);
          const amount = Math.max(0, halfDamage ? Math.floor(rolled.total / 2) : rolled.total);
          const before = target;
          const changed = resolveDamage(
            target,
            amount,
            effect.damageType as import("./effects/damage").DamageType,
            targetDamageTraits[target.id] ?? {},
          );
          target = changed.creature;
          effectEvents.push({
            kind: "damage",
            before,
            after: target,
            damageApplied: changed.damageApplied,
            damageReceived: changed.damageReceived,
            overkillDamage: changed.overkillDamage,
            critical,
            damageType: effect.damageType,
          });
          damageApplied += changed.damageApplied;
          damageRolls.push({ notation: rolled.notation, rolls: rolled.rolls, total: rolled.total, effectiveTotal: amount,
            damageApplied: changed.damageApplied, damageType: effect.damageType, halved: halfDamage });
        }
      } else if (effect.kind === "healing") {
        const rolled = rollDice(effect.dice, random);
        const modifier = effect.addSpellcastingModifier ? getAbilityModifier(caster.abilities[profile.ability]) : 0;
        const before = target;
        const changed = applyHealing(target, Math.max(0, rolled.total + modifier));
        target = changed.creature;
        effectEvents.push({
          kind: "healing",
          before,
          after: target,
          healingApplied: changed.amountApplied,
        });
        healingApplied += changed.amountApplied;
        healingRolls.push({ notation: rolled.notation, rolls: rolled.rolls, total: rolled.total, modifier, healingApplied: changed.amountApplied });
      } else if (effect.kind === "condition") {
        let apply = true;
        if (effect.savingThrow) {
          const save = rollSavingThrow(target, effect.savingThrow.ability, spellSaveDC, random);
          savingThrows.push({ ability: effect.savingThrow.ability, ...save });
          if (save.success) apply = false;
        }
        if (apply && !target.conditions.includes(effect.condition)) {
          const before = target;
          target = addCondition(target, effect.condition);
          conditionsApplied.push(effect.condition);
          effectEvents.push({
            kind: "condition",
            before,
            after: target,
            condition: effect.condition,
          });
        }
      }
    }

    return { creature: target, attackRoll, attackTotal, hit, critical, savingThrows, damageRolls, healingRolls, damageApplied, healingApplied, conditionsApplied, effectEvents };
  });

  const concentration = spell.concentration
    ? { spellId: spell.id, spellName: spell.name, startedByCreatureId: caster.id }
    : currentConcentration;

  return {
    caster,
    targets: targetResults,
    slotState: nextSlots,
    turnResources: nextResources,
    concentration,
    slotLevelUsed: slotLevel,
    spellAttackBonus,
    spellSaveDC,
  };
}

/** Checks the Constitution save required to maintain concentration after taking damage. */
export function checkConcentration(
  creature: Creature,
  damageTaken: number,
  random: RandomSource = Math.random,
): { maintained: boolean; dc: number; roll: number; total: number } {
  if (!Number.isInteger(damageTaken) || damageTaken < 0) {
    throw new RangeError("Damage taken must be a non-negative integer");
  }
  const dc = Math.max(10, Math.floor(damageTaken / 2));
  const roll = rollDie(20, random);
  const total = roll + getSavingThrowBonus(creature, "con");
  return { maintained: total >= dc, dc, roll, total };
}
