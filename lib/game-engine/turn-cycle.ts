/**
 * Deterministic turn-order helpers for D&D 5e (2014).
 * Dice are rolled by the trusted server; this module only validates and orders results.
 */
import type { Creature } from "./creature";
import { getInitiativeBonus } from "./creature";

export interface InitiativeRoll {
  combatantId: string;
  roll: number;
  dexterity: number;
  total: number;
}

export interface TurnOrderEntry extends InitiativeRoll {
  order: number;
}

export function buildTurnOrder(
  combatants: Array<{ creature: Creature; roll: number; stableIndex: number }>,
): TurnOrderEntry[] {
  if (combatants.length < 2) throw new Error("Combat requires at least two combatants");
  const seen = new Set<string>();
  for (const item of combatants) {
    if (!item.creature.id || seen.has(item.creature.id)) throw new Error("Combatant IDs must be unique");
    seen.add(item.creature.id);
    if (!Number.isInteger(item.roll) || item.roll < 1 || item.roll > 20) {
      throw new RangeError("Initiative roll must be an integer from 1 to 20");
    }
    if (!Number.isInteger(item.stableIndex) || item.stableIndex < 0) {
      throw new RangeError("stableIndex must be a non-negative integer");
    }
  }
  return [...combatants]
    .map(({ creature, roll, stableIndex }) => ({
      combatantId: creature.id,
      roll,
      dexterity: creature.abilities.dex,
      total: roll + getInitiativeBonus(creature),
      stableIndex,
    }))
    .sort((a, b) =>
      b.total - a.total ||
      b.dexterity - a.dexterity ||
      a.stableIndex - b.stableIndex,
    )
    .map(({ stableIndex: _stableIndex, ...entry }, order) => ({ ...entry, order }));
}


/** Bind the initiative engine to the persisted game_combatants row ID.
 * Creature.id is an engine snapshot ID and must never be used as the DB row ID.
 */
export function bindInitiativeToCombatantId<T extends { id: string }>(
  combatantRowId: string,
  statBlock: T,
): T {
  if (!combatantRowId.trim()) throw new Error("Combatant row ID is required");
  return { ...statBlock, id: combatantRowId };
}

export interface TurnPointer {
  round: number;
  order: number;
  activeCombatantId: string;
}

export function nextTurnPointer(
  current: TurnPointer,
  orderedCombatantIds: string[],
): TurnPointer {
  if (orderedCombatantIds.length < 2) throw new Error("Combat requires at least two combatants");
  if (!Number.isInteger(current.round) || current.round < 1) throw new RangeError("Round must be positive");
  if (!Number.isInteger(current.order) || current.order < 0 || current.order >= orderedCombatantIds.length) {
    throw new RangeError("Current initiative order is invalid");
  }
  if (orderedCombatantIds[current.order] !== current.activeCombatantId) {
    throw new Error("Active combatant does not match initiative order");
  }
  const nextOrder = (current.order + 1) % orderedCombatantIds.length;
  return {
    round: current.round + (nextOrder === 0 ? 1 : 0),
    order: nextOrder,
    activeCombatantId: orderedCombatantIds[nextOrder],
  };
}
