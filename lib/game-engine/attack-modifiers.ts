/** Derives attack-roll modifiers from persisted D&D 5e (2014) conditions and range. */
import type { CreatureCondition } from "./creature";
import type { AdvantageMode } from "./combat";

export interface AttackModifierInput {
  attackerConditions: readonly CreatureCondition[];
  targetConditions: readonly CreatureCondition[];
  distanceFeet: number;
  ranged: boolean;
  beyondNormalRange?: boolean;
}

export interface DerivedAttackModifiers {
  advantage: AdvantageMode;
  criticalOnHit: boolean;
  reasons: string[];
}

const ATTACKER_DISADVANTAGE: readonly CreatureCondition[] = [
  "blinded", "poisoned", "restrained", "prone",
];
const TARGET_ADVANTAGE: readonly CreatureCondition[] = [
  "blinded", "paralyzed", "petrified", "restrained", "stunned", "unconscious",
];

/** Advantage and disadvantage cancel regardless of how many sources apply. */
export function deriveAttackModifiers(input: AttackModifierInput): DerivedAttackModifiers {
  if (!Number.isFinite(input.distanceFeet) || input.distanceFeet < 0) {
    throw new RangeError("Attack distance must be a non-negative number");
  }
  const advantages: string[] = [];
  const disadvantages: string[] = [];
  for (const condition of ATTACKER_DISADVANTAGE) {
    if (input.attackerConditions.includes(condition)) disadvantages.push(`attacker_${condition}`);
  }
  if (input.attackerConditions.includes("invisible")) advantages.push("attacker_invisible");
  for (const condition of TARGET_ADVANTAGE) {
    if (input.targetConditions.includes(condition)) advantages.push(`target_${condition}`);
  }
  if (input.targetConditions.includes("invisible")) disadvantages.push("target_invisible");

  if (input.targetConditions.includes("prone")) {
    if (input.distanceFeet <= 5) advantages.push("target_prone_close");
    else disadvantages.push("target_prone_distant");
  }
  if (input.beyondNormalRange) disadvantages.push("long_range");

  const advantage = advantages.length > 0;
  const disadvantage = disadvantages.length > 0;
  const mode: AdvantageMode = advantage === disadvantage ? "normal" : advantage ? "advantage" : "disadvantage";
  const criticalOnHit = input.distanceFeet <= 5 &&
    (input.targetConditions.includes("paralyzed") || input.targetConditions.includes("unconscious"));
  return { advantage: mode, criticalOnHit, reasons: [...advantages, ...disadvantages] };
}
