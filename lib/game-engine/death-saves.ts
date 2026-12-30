/**
 * Death saving throws for D&D 5e (2014).
 * A creature at 0 HP makes one save at the start of each of its turns.
 */
import type { Creature } from "./creature";
import { addCondition, removeCondition } from "./creature";
import { rollDie, type RandomSource } from "./combat";

export type DeathStatus = "active" | "unconscious" | "stable" | "dead";

export interface DeathSaveState {
  successes: number;
  failures: number;
  status: DeathStatus;
}

export interface DeathSaveResult {
  creature: Creature;
  state: DeathSaveState;
  roll: number;
  outcome: "success" | "failure" | "critical_success" | "critical_failure" | "stable" | "dead" | "no_roll";
}

export function createDeathSaveState(): DeathSaveState {
  return { successes: 0, failures: 0, status: "active" };
}

function validateState(state: DeathSaveState): void {
  if (!Number.isInteger(state.successes) || state.successes < 0 || state.successes > 3 ||
      !Number.isInteger(state.failures) || state.failures < 0 || state.failures > 3) {
    throw new RangeError("Death save successes and failures must be integers from 0 to 3");
  }
}

export function resolveDeathSavingThrow(
  creature: Creature,
  state: DeathSaveState,
  random: RandomSource = Math.random,
): DeathSaveResult {
  validateState(state);
  if (state.status === "dead") {
    return { creature, state, roll: 0, outcome: "dead" };
  }
  if (state.status === "stable" || creature.hitPoints > 0) {
    return { creature, state, roll: 0, outcome: "no_roll" };
  }

  const roll = rollDie(20, random);
  if (roll === 20) {
    const revived = removeCondition({ ...creature, hitPoints: 1 }, "unconscious");
    return { creature: revived, state: createDeathSaveState(), roll, outcome: "critical_success" };
  }
  if (roll === 1) {
    const failures = Math.min(3, state.failures + 2);
    const next = { ...state, failures, status: failures >= 3 ? "dead" as const : "unconscious" as const };
    return { creature, state: next, roll, outcome: failures >= 3 ? "dead" : "critical_failure" };
  }
  if (roll >= 10) {
    const successes = Math.min(3, state.successes + 1);
    const next = { ...state, successes, status: successes >= 3 ? "stable" as const : "unconscious" as const };
    return { creature: next.status === "stable" ? addCondition(creature, "unconscious") : creature, state: next, roll, outcome: next.status === "stable" ? "stable" : "success" };
  }

  const failures = Math.min(3, state.failures + 1);
  const next = { ...state, failures, status: failures >= 3 ? "dead" as const : "unconscious" as const };
  return { creature, state: next, roll, outcome: next.status === "dead" ? "dead" : "failure" };
}

/** A stable creature remains at 0 HP and unconscious until it regains HP. */
export function stabilizeCreature(creature: Creature, state: DeathSaveState): DeathSaveResult {
  validateState(state);
  if (state.status === "dead") throw new Error("A dead creature cannot be stabilized");
  if (creature.hitPoints > 0) throw new Error("A conscious creature does not need stabilization");
  return {
    creature: addCondition(creature, "unconscious"),
    state: { successes: 3, failures: state.failures, status: "stable" },
    roll: 0,
    outcome: "stable",
  };
}

/** Healing a stable or unconscious creature resets its death saves and removes unconsciousness. */
export function recoverFromDeathSaves(creature: Creature, state: DeathSaveState): { creature: Creature; state: DeathSaveState } {
  if (state.status === "dead") throw new Error("A dead creature cannot recover through ordinary healing");
  if (creature.hitPoints <= 0) throw new Error("Healing must restore at least 1 hit point before recovery");
  return {
    creature: removeCondition(creature, "unconscious"),
    state: createDeathSaveState(),
  };
}

/** Damage received while already at 0 HP causes one failed save, or two on a critical hit. */
export function applyDamageToDownedState(
  state: DeathSaveState,
  damage: number,
  critical: boolean,
  maxHitPoints: number,
): DeathSaveState {
  validateState(state);
  if (!Number.isInteger(damage) || damage < 0 || !Number.isInteger(maxHitPoints) || maxHitPoints < 1) {
    throw new RangeError("Damage and maximum hit points must be valid non-negative/positive integers");
  }
  if (state.status === "dead" || damage === 0) return state;
  if (damage >= maxHitPoints) return { ...state, status: "dead" };
  const failures = Math.min(3, state.failures + (critical ? 2 : 1));
  return { ...state, failures, status: failures >= 3 ? "dead" : "unconscious" };
}
