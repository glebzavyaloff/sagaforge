import {
  addCondition,
  removeCondition,
  type Creature,
  type CreatureCondition,
} from "../creature";

export type ConditionSource = {
  sourceId?: string;
  sourceName?: string;
};

export function applyCondition(
  creature: Creature,
  condition: CreatureCondition,
  _source: ConditionSource = {},
): Creature {
  return addCondition(creature, condition);
}

export function clearCondition(
  creature: Creature,
  condition: CreatureCondition,
): Creature {
  return removeCondition(creature, condition);
}

export function clearAllConditions(creature: Creature): Creature {
  return { ...creature, conditions: [] };
}

export function hasCondition(
  creature: Creature,
  condition: CreatureCondition,
): boolean {
  return creature.conditions.includes(condition);
}

/** Conditions that prevent a creature from taking actions. */
export function preventsActions(creature: Creature): boolean {
  return creature.conditions.some((condition) =>
    ["incapacitated", "paralyzed", "petrified", "stunned", "unconscious"].includes(condition),
  );
}

/** A creature cannot move while grappled or restrained (speed becomes 0). */
export function effectiveSpeed(creature: Creature): number {
  if (creature.hitPoints <= 0 || hasCondition(creature, "grappled") ||
      hasCondition(creature, "restrained")) return 0;
  return creature.speed;
}
