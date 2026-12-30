import { describe, expect, it } from "vitest";
import { deriveAttackModifiers } from "@/lib/game-engine/attack-modifiers";

describe("derived attack modifiers", () => {
  it("grants advantage to close melee attacks against prone targets", () => {
    expect(deriveAttackModifiers({ attackerConditions: [], targetConditions: ["prone"], distanceFeet: 5, ranged: false }))
      .toMatchObject({ advantage: "advantage", criticalOnHit: false });
  });
  it("uses distance, not weapon type, for prone-target advantage", () => {
    expect(deriveAttackModifiers({ attackerConditions: [], targetConditions: ["prone"], distanceFeet: 30, ranged: true }).advantage)
      .toBe("disadvantage");
    expect(deriveAttackModifiers({ attackerConditions: [], targetConditions: ["prone"], distanceFeet: 5, ranged: true }).advantage)
      .toBe("advantage");
  });
  it("applies disadvantage when the attacker is blinded", () => {
    expect(deriveAttackModifiers({ attackerConditions: ["blinded"], targetConditions: [], distanceFeet: 5, ranged: false }).advantage)
      .toBe("disadvantage");
  });  it("cancels advantage and disadvantage", () => {
    expect(deriveAttackModifiers({ attackerConditions: ["poisoned"], targetConditions: ["paralyzed"], distanceFeet: 5, ranged: false }).advantage)
      .toBe("normal");
  });
  it("applies long-range disadvantage and close paralyzed criticals", () => {
    expect(deriveAttackModifiers({ attackerConditions: [], targetConditions: [], distanceFeet: 300, ranged: true, beyondNormalRange: true }))
      .toMatchObject({ advantage: "disadvantage", criticalOnHit: false });
    expect(deriveAttackModifiers({ attackerConditions: [], targetConditions: ["unconscious"], distanceFeet: 5, ranged: false }).criticalOnHit)
      .toBe(true);
  });
});
