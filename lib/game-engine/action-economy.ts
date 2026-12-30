/**
 * Turn action economy for D&D 5e (2014).
 * This module tracks resources only. Individual actions (attack, spell, etc.)
 * must still be validated by their own rule modules.
 */
import type { Creature } from "./creature";
import { getMovementCost, type BattleMap, type Point } from "./movement";

export type ActionKind =
  | "attack"
  | "cast_spell"
  | "dash"
  | "disengage"
  | "dodge"
  | "help"
  | "hide"
  | "ready"
  | "search"
  | "use_object"
  | "grapple"
  | "shove"
  | "improvise";

export type BonusActionKind = "class_feature" | "cast_spell" | "dash" | "disengage" | "offhand_attack" | "other";

export interface TurnResources {
  creatureId: string;
  actionUsed: boolean;
  bonusActionUsed: boolean;
  reactionUsed: boolean;
  movementRemaining: number;
  dashCount: number;
}

export type ResourceFailure =
  | "wrong_creature"
  | "incapacitated"
  | "action_already_used"
  | "bonus_action_already_used"
  | "reaction_already_used"
  | "insufficient_movement"
  | "movement_not_available"
  | "movement_blocked"
  | "movement_out_of_bounds"
  | "movement_not_adjacent"
  | "movement_occupied";

export type ResourceResult =
  | { ok: true; resources: TurnResources }
  | { ok: false; resources: TurnResources; reason: ResourceFailure };

function getEffectiveSpeed(creature: Creature): number {
  return creature.conditions.includes("grappled") || creature.hitPoints <= 0 ? 0 : creature.speed;
}

const INCAPACITATING_CONDITIONS = ["incapacitated", "paralyzed", "petrified", "stunned", "unconscious"] as const;

export function isIncapacitated(creature: Creature): boolean {
  return INCAPACITATING_CONDITIONS.some((condition) =>
    creature.conditions.includes(condition as (typeof creature.conditions)[number]),
  );
}

/** Creates fresh resources at the start of a creature's turn. */
export function startCreatureTurn(creature: Creature): TurnResources {
  return {
    creatureId: creature.id,
    actionUsed: false,
    bonusActionUsed: false,
    reactionUsed: false,
    movementRemaining: getEffectiveSpeed(creature),
    dashCount: 0,
  };
}

function fail(resources: TurnResources, reason: ResourceFailure): ResourceResult {
  return { ok: false, resources, reason };
}

function checkCreature(resources: TurnResources, creature: Creature): ResourceResult | undefined {
  if (resources.creatureId !== creature.id) return fail(resources, "wrong_creature");
  if (isIncapacitated(creature) || creature.hitPoints <= 0) return fail(resources, "incapacitated");
  return undefined;
}

/** Spends the creature's one action. Dash adds movement equal to its speed. */
export function spendAction(
  resources: TurnResources,
  creature: Creature,
  _kind: ActionKind,
): ResourceResult {
  const invalid = checkCreature(resources, creature);
  if (invalid) return invalid;
  if (resources.actionUsed) return fail(resources, "action_already_used");

  const isDash = _kind === "dash";
  return {
    ok: true,
    resources: {
      ...resources,
      actionUsed: true,
      movementRemaining: resources.movementRemaining + (isDash ? getEffectiveSpeed(creature) : 0),
      dashCount: resources.dashCount + (isDash ? 1 : 0),
    },
  };
}

/** Spends the creature's bonus action. Dash can be granted by a class feature. */
export function spendBonusAction(
  resources: TurnResources,
  creature: Creature,
  kind: BonusActionKind,
): ResourceResult {
  const invalid = checkCreature(resources, creature);
  if (invalid) return invalid;
  if (resources.bonusActionUsed) return fail(resources, "bonus_action_already_used");

  const isDash = kind === "dash";
  return {
    ok: true,
    resources: {
      ...resources,
      bonusActionUsed: true,
      movementRemaining: resources.movementRemaining + (isDash ? getEffectiveSpeed(creature) : 0),
      dashCount: resources.dashCount + (isDash ? 1 : 0),
    },
  };
}

/** Reactions are refreshed at the start of the creature's next turn. */
export function spendReaction(resources: TurnResources, creature: Creature): ResourceResult {
  const invalid = checkCreature(resources, creature);
  if (invalid) return invalid;
  if (resources.reactionUsed) return fail(resources, "reaction_already_used");
  return { ok: true, resources: { ...resources, reactionUsed: true } };
}

/** Validates and deducts movement for a supplied path. */
export function spendMovement(
  resources: TurnResources,
  creature: Creature,
  path: Point[],
  map: BattleMap,
): ResourceResult {
  const invalid = checkCreature(resources, creature);
  if (invalid) return invalid;
  if (resources.movementRemaining <= 0) return fail(resources, "movement_not_available");

  const movement = getMovementCost(path, map, resources.movementRemaining);
  if (!movement.legal) {
    const reason: ResourceFailure = movement.reason === "blocked"
      ? "movement_blocked"
      : movement.reason === "out_of_bounds"
        ? "movement_out_of_bounds"
        : movement.reason === "not_adjacent"
          ? "movement_not_adjacent"
          : movement.reason === "occupied"
            ? "movement_occupied"
            : "insufficient_movement";
    return fail(resources, reason);
  }

  return {
    ok: true,
    resources: { ...resources, movementRemaining: resources.movementRemaining - movement.cost },
  };
}
