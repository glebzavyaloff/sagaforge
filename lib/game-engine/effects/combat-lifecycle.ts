/** Shared post-resolution HP lifecycle for weapon and spell effects (D&D 5e 2014). */
import { addCondition, removeCondition, type Creature } from "../creature";
import {
  applyDamageToDownedState,
  createDeathSaveState,
  recoverFromDeathSaves,
  type DeathSaveState,
} from "../death-saves";

export interface DamageLifecycleResult {
  creature: Creature;
  deathSaveState: DeathSaveState;
  droppedToZero: boolean;
  deathSaveFailuresAdded: number;
}

/**
 * Applies the shared consequences after a damage resolver has already changed HP.
 * Damage itself is deliberately not applied twice here.
 */
export function applyDamageLifecycle(
  before: Creature,
  after: Creature,
  damageApplied: number,
  critical: boolean,
  currentState: DeathSaveState = createDeathSaveState(),
  overkillDamage = 0,
): DamageLifecycleResult {
  if (!Number.isInteger(damageApplied) || damageApplied < 0) {
    throw new RangeError("Received damage must be a non-negative integer");
  }
  if (!Number.isInteger(overkillDamage) || overkillDamage < 0) {
    throw new RangeError("Overkill damage must be a non-negative integer");
  }

  const droppedToZero = before.hitPoints > 0 && after.hitPoints === 0;
  let creature = droppedToZero ? addCondition(after, "unconscious") : after;
  let deathSaveState = currentState;
  let deathSaveFailuresAdded = 0;

  // Massive damage on the hit that first drops a creature to 0 HP.
  if (droppedToZero && overkillDamage >= before.maxHitPoints) {
    deathSaveState = { ...currentState, status: "dead" };
  }

  // Damage to a creature already at 0 HP causes death-save failures.
  if (before.hitPoints === 0 && damageApplied > 0) {
    const next = applyDamageToDownedState(currentState, damageApplied, critical, before.maxHitPoints);
    deathSaveFailuresAdded = next.failures - currentState.failures;
    deathSaveState = next;
  }

  // A creature that has died cannot be revived by ordinary healing. Otherwise,
  // any healing that actually restores HP clears unconsciousness and save counters.
  if (after.hitPoints > 0 && before.hitPoints === 0 && deathSaveState.status !== "dead") {
    const recovered = recoverFromDeathSaves(creature, deathSaveState);
    creature = recovered.creature;
    deathSaveState = recovered.state;
  }

  if (deathSaveState.status === "dead") creature = addCondition(creature, "unconscious");
  if (creature.hitPoints > 0) creature = removeCondition(creature, "unconscious");

  return { creature, deathSaveState, droppedToZero, deathSaveFailuresAdded };
}

/** Shared recovery path for healing effects that restore a creature from 0 HP. */
export function applyHealingLifecycle(
  before: Creature,
  after: Creature,
  currentState: DeathSaveState = createDeathSaveState(),
): { creature: Creature; deathSaveState: DeathSaveState; recovered: boolean } {
  if (currentState.status === "dead") {
    return { creature: before, deathSaveState: currentState, recovered: false };
  }
  const recovered = before.hitPoints === 0 && after.hitPoints > 0;
  if (!recovered) return { creature: after, deathSaveState: currentState, recovered: false };
  const result = recoverFromDeathSaves(after, currentState);
  return { creature: result.creature, deathSaveState: result.state, recovered: true };
}
