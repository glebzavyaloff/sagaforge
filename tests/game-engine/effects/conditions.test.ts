import { describe, expect, it } from "vitest";
import { createCreature } from "../../../lib/game-engine/creature";
import {
  applyCondition, clearAllConditions, clearCondition, effectiveSpeed,
  hasCondition, preventsActions,
} from "../../../lib/game-engine/effects/conditions";

const creature = () => createCreature({
  id: "hero", name: "Hero", abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
  armorClass: 12, maxHitPoints: 10, proficiencyBonus: 2, speed: 30,
});

describe("condition helpers", () => {
  it("adds a condition once and removes it", () => {
    const poisoned = applyCondition(creature(), "poisoned");
    expect(hasCondition(poisoned, "poisoned")).toBe(true);
    expect(applyCondition(poisoned, "poisoned").conditions).toHaveLength(1);
    expect(clearCondition(poisoned, "poisoned").conditions).toHaveLength(0);
  });

  it("detects action-preventing conditions", () => {
    expect(preventsActions(applyCondition(creature(), "stunned"))).toBe(true);
  });

  it("sets speed to zero while grappled or restrained", () => {
    expect(effectiveSpeed(applyCondition(creature(), "restrained"))).toBe(0);
  });

  it("clears all conditions", () => {
    const affected = applyCondition(applyCondition(creature(), "blinded"), "frightened");
    expect(clearAllConditions(affected).conditions).toEqual([]);
  });
});
