import { describe, expect, it } from "vitest";
import { createCreature } from "../../lib/game-engine/creature";
import { bindInitiativeToCombatantId, buildTurnOrder, nextTurnPointer } from "../../lib/game-engine/turn-cycle";

function creature(id: string, dex: number) {
  return createCreature({
    id, name: id, level: 1,
    abilities: { str: 10, dex, con: 10, int: 10, wis: 10, cha: 10 },
    armorClass: 10, maxHitPoints: 10,
  });
}

describe("turn cycle", () => {
  it("uses the persisted combatant row ID for initiative entries", () => {
    const snapshot = creature("temporary-creature-id", 14);
    const bound = bindInitiativeToCombatantId("persisted-combatant-id", snapshot);
    const order = buildTurnOrder([{ creature: bound, roll: 12, stableIndex: 0 }, { creature: creature("other", 10), roll: 10, stableIndex: 1 }]);
    expect(order.map((entry) => entry.combatantId)).toContain("persisted-combatant-id");
    expect(order.map((entry) => entry.combatantId)).not.toContain("temporary-creature-id");
  });

  it("orders by initiative total, then Dexterity, then stable input order", () => {
    const order = buildTurnOrder([
      { creature: creature("slow", 10), roll: 12, stableIndex: 0 },
      { creature: creature("fast", 16), roll: 10, stableIndex: 1 },
      { creature: creature("tie", 10), roll: 12, stableIndex: 2 },
    ]);
    expect(order.map((entry) => entry.combatantId)).toEqual(["fast", "slow", "tie"]);
    expect(order.map((entry) => entry.order)).toEqual([0, 1, 2]);
  });

  it("advances to the next combatant without changing the round", () => {
    expect(nextTurnPointer(
      { round: 1, order: 0, activeCombatantId: "a" }, ["a", "b"],
    )).toEqual({ round: 1, order: 1, activeCombatantId: "b" });
  });

  it("increments the round after the last combatant", () => {
    expect(nextTurnPointer(
      { round: 3, order: 1, activeCombatantId: "b" }, ["a", "b"],
    )).toEqual({ round: 4, order: 0, activeCombatantId: "a" });
  });

  it("rejects a stale active combatant pointer", () => {
    expect(() => nextTurnPointer(
      { round: 1, order: 0, activeCombatantId: "b" }, ["a", "b"],
    )).toThrow();
  });
});
