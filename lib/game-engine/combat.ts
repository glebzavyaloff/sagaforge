/**
 * Deterministic combat primitives for D&D 5e (2014).
 * The caller supplies random numbers so the rules can be tested and audited.
 */
import {
  getAbilityModifier,
  getInitiativeBonus,
  type Ability,
  type Creature,
} from "./creature";
import { resolveDamage, type DamageTraits, type DamageType } from "./effects/damage";

export type RandomSource = () => number;
export type AdvantageMode = "normal" | "advantage" | "disadvantage";

export interface DiceRoll {
  notation: string;
  rolls: number[];
  modifier: number;
  total: number;
}

export interface InitiativeEntry {
  creature: Creature;
  roll: number;
  total: number;
}

export interface CombatState {
  round: number;
  turnIndex: number;
  order: InitiativeEntry[];
}

export interface Weapon {
  name: string;
  damageDice: string;
  damageType: string;
  ability?: Ability;
  finesse?: boolean;
}

export interface AttackOptions {
  advantage?: AdvantageMode;
  proficient?: boolean;
  /** Use this when a feature supplies a flat bonus to the attack roll. */
  attackBonus?: number;
  /** Use this when a feature supplies a flat bonus to damage. */
  damageBonus?: number;
  /** Target defenses used when resolving this weapon attack. */
  targetDamageTraits?: DamageTraits;
  /** A qualifying close melee hit against a paralyzed/unconscious target is critical. */
  criticalOnHit?: boolean;
  /** Off-hand attacks in 2014 rules omit the ability modifier unless Two-Weapon Fighting applies. */
  addAbilityModifierToDamage?: boolean;
}

export interface AttackResult {
  attacker: Creature;
  target: Creature;
  weapon: Weapon;
  d20Rolls: number[];
  naturalRoll: number;
  attackTotal: number;
  hit: boolean;
  critical: boolean;
  damage?: DiceRoll;
  damageApplied: number;
  damageReceived: number;
  overkillDamage: number;
  targetHitPoints: number;
}

function validateRandomValue(value: number): void {
  if (!Number.isFinite(value) || value < 0 || value >= 1) {
    throw new RangeError("Random source must return a number in [0, 1)");
  }
}

export function rollDie(sides: number, random: RandomSource = Math.random): number {
  if (!Number.isInteger(sides) || sides < 2 || sides > 1000) {
    throw new RangeError("Die sides must be an integer between 2 and 1000");
  }
  const value = random();
  validateRandomValue(value);
  return Math.floor(value * sides) + 1;
}

/** Rolls NdS+M dice. Critical hits can double the number of dice, not the modifier. */
export function rollDice(
  notation: string,
  random: RandomSource = Math.random,
  diceMultiplier = 1,
): DiceRoll {
  const match = /^(\d{1,2})d(\d{1,3})([+-]\d{1,4})?$/i.exec(notation.trim());
  if (!match) throw new Error(`Invalid dice notation: ${notation}`);
  const count = Number(match[1]) * diceMultiplier;
  const sides = Number(match[2]);
  const modifier = Number(match[3] ?? 0);
  if (!Number.isInteger(diceMultiplier) || diceMultiplier < 1 || diceMultiplier > 10) {
    throw new RangeError("Dice multiplier must be an integer between 1 and 10");
  }
  if (count < 1 || count > 100) throw new RangeError("Total dice count must be between 1 and 100");
  const rolls = Array.from({ length: count }, () => rollDie(sides, random));
  return { notation, rolls, modifier, total: rolls.reduce((sum, roll) => sum + roll, modifier) };
}

export function rollInitiative(
  creatures: Creature[],
  random: RandomSource = Math.random,
): InitiativeEntry[] {
  if (creatures.length === 0) throw new Error("Combat requires at least one creature");
  const entries = creatures.map((creature) => {
    const roll = rollDie(20, random);
    return { creature, roll, total: roll + getInitiativeBonus(creature) };
  });
  // Ties are broken by Dexterity score. Exact remaining ties preserve input order.
  return entries.sort((a, b) =>
    b.total - a.total ||
    b.creature.abilities.dex - a.creature.abilities.dex,
  );
}

export function startCombat(
  creatures: Creature[],
  random: RandomSource = Math.random,
): CombatState {
  return { round: 1, turnIndex: 0, order: rollInitiative(creatures, random) };
}

export function getCurrentTurn(state: CombatState): InitiativeEntry {
  if (state.order.length === 0) throw new Error("Combat has no participants");
  return state.order[state.turnIndex];
}

export function advanceTurn(state: CombatState): CombatState {
  if (state.order.length === 0) throw new Error("Combat has no participants");
  const nextIndex = state.turnIndex + 1;
  if (nextIndex >= state.order.length) {
    return { ...state, round: state.round + 1, turnIndex: 0 };
  }
  return { ...state, turnIndex: nextIndex };
}

function chooseAbility(attacker: Creature, weapon: Weapon): Ability {
  if (!weapon.finesse) return weapon.ability ?? "str";
  return weapon.ability ?? (attacker.abilities.dex > attacker.abilities.str ? "dex" : "str");
}

function rollD20(mode: AdvantageMode, random: RandomSource): { rolls: number[]; chosen: number } {
  const first = rollDie(20, random);
  if (mode === "normal") return { rolls: [first], chosen: first };
  const second = rollDie(20, random);
  return {
    rolls: [first, second],
    chosen: mode === "advantage" ? Math.max(first, second) : Math.min(first, second),
  };
}

/** Resolves a single weapon attack. Range, reach and action economy are checked by higher-level rules; SagaForge ammunition is unlimited. */
export function resolveWeaponAttack(
  attacker: Creature,
  target: Creature,
  weapon: Weapon,
  options: AttackOptions = {},
  random: RandomSource = Math.random,
): AttackResult {
  if (!weapon.name.trim()) throw new Error("Weapon name is required");
  if (!weapon.damageType.trim()) throw new Error("Weapon damage type is required");
  if (!( ["acid", "bludgeoning", "cold", "fire", "force", "lightning", "necrotic", "piercing", "poison", "psychic", "radiant", "slashing", "thunder"] as string[]).includes(weapon.damageType)) {
    throw new Error(`Unsupported damage type: ${weapon.damageType}`);
  }
  // Validate the damage expression before consuming the attack roll.
  if (!/^(\d{1,2})d(\d{1,3})([+-]\d{1,4})?$/i.test(weapon.damageDice.trim())) {
    throw new Error(`Invalid dice notation: ${weapon.damageDice}`);
  }

  const ability = chooseAbility(attacker, weapon);
  const abilityModifier = getAbilityModifier(attacker.abilities[ability]);
  const proficiency = options.proficient ? attacker.proficiencyBonus : 0;
  const d20 = rollD20(options.advantage ?? "normal", random);
  const naturalRoll = d20.chosen;
  const attackTotal = naturalRoll + abilityModifier + proficiency + (options.attackBonus ?? 0);
  const hit = naturalRoll === 20 || (naturalRoll !== 1 && attackTotal >= target.armorClass);
  const critical = naturalRoll === 20 || (hit && options.criticalOnHit === true);

  if (!hit) {
    return {
      attacker, target, weapon, d20Rolls: d20.rolls, naturalRoll,
      attackTotal, hit: false, critical: false, damageApplied: 0,
      damageReceived: 0, overkillDamage: 0,
      targetHitPoints: target.hitPoints,
    };
  }

  const damageRoll = rollDice(weapon.damageDice, random, critical ? 2 : 1);
  const damageAbilityModifier = options.addAbilityModifierToDamage === false ? 0 : abilityModifier;
  const damageTotal = Math.max(0, damageRoll.total + damageAbilityModifier + (options.damageBonus ?? 0));
  const damageResult = resolveDamage(target, damageTotal, weapon.damageType as DamageType, options.targetDamageTraits);
  return {
    attacker,
    target: damageResult.creature,
    weapon,
    d20Rolls: d20.rolls,
    naturalRoll,
    attackTotal,
    hit: true,
    critical,
    damage: { ...damageRoll, total: damageTotal },
    damageApplied: damageResult.damageApplied,
    damageReceived: damageResult.damageReceived,
    overkillDamage: damageResult.overkillDamage,
    targetHitPoints: damageResult.remainingHitPoints,
  };
}
