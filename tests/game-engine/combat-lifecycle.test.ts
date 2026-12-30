import { describe, expect, it } from "vitest";
import { createCreature } from "../../lib/game-engine/creature";
import { applyDamageLifecycle, applyHealingLifecycle } from "../../lib/game-engine/effects/combat-lifecycle";
import { createDeathSaveState } from "../../lib/game-engine/death-saves";

const creature = (
  hp: number,
  conditions: ("unconscious")[] = [],
  temporaryHitPoints = 0,
) => ({
  ...createCreature({
    id: "hero", name: "Hero", level: 1,
    abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
    armorClass: 12, maxHitPoints: 10, hitPoints: hp,
  }),
  temporaryHitPoints,
  conditions,
});

describe("shared combat HP lifecycle", () => {
  it("marks a creature unconscious when damage drops it to zero", () => {
    const result = applyDamageLifecycle(creature(4), creature(0), 4, false);
    expect(result.droppedToZero).toBe(true);
    expect(result.creature.conditions).toContain("unconscious");
    expect(result.deathSaveState.status).toBe("active");
  });

  it("kills a creature when the first hit deals massive overkill damage", () => {
    const result = applyDamageLifecycle(
      creature(4),
      creature(0),
      14,
      false,
      createDeathSaveState(),
      10,
    );

    expect(result.droppedToZero).toBe(true);
    expect(result.deathSaveState.status).toBe("dead");
    expect(result.deathSaveFailuresAdded).toBe(0);
    expect(result.creature.conditions).toContain("unconscious");
  });

  it("does not kill a creature when first-hit overkill is below maximum HP", () => {
    const result = applyDamageLifecycle(
      creature(4),
      creature(0),
      9,
      false,
      createDeathSaveState(),
      5,
    );

    expect(result.deathSaveState.status).toBe("active");
    expect(result.creature.conditions).toContain("unconscious");
  });

  it("adds one or two death-save failures when an already downed creature takes damage", () => {
    const one = applyDamageLifecycle(creature(0), creature(0), 2, false);
    const two = applyDamageLifecycle(creature(0), creature(0), 2, true);
    expect(one.deathSaveState.failures).toBe(1);
    expect(two.deathSaveState.failures).toBe(2);
  });

  it("recovers a downed creature and clears its death-save counters after healing", () => {
    const result = applyHealingLifecycle(
      creature(0, ["unconscious"]), creature(3, ["unconscious"]),
      { successes: 1, failures: 2, status: "unconscious" },
    );
    expect(result.recovered).toBe(true);
    expect(result.creature.conditions).not.toContain("unconscious");
    expect(result.deathSaveState).toEqual(createDeathSaveState());
  });

  it("does not revive a dead creature through ordinary healing", () => {
    const state = { successes: 0, failures: 3, status: "dead" as const };
    const result = applyHealingLifecycle(creature(0), creature(5), state);
    expect(result.recovered).toBe(false);
    expect(result.creature.hitPoints).toBe(0);
    expect(result.deathSaveState.status).toBe("dead");
  });
  it("accounts for temporary HP at the massive-damage threshold", () => {
    const belowThreshold = applyDamageLifecycle(
      creature(4, [], 5),
      creature(0),
      18,
      false,
      createDeathSaveState(),
      9,
    );

    const exactThreshold = applyDamageLifecycle(
      creature(4, [], 5),
      creature(0),
      19,
      false,
      createDeathSaveState(),
      10,
    );

    expect(belowThreshold.deathSaveState.status).toBe("active");
    expect(exactThreshold.deathSaveState.status).toBe("dead");
  });

  it("adds a death-save failure when damage is absorbed by temporary HP at 0 HP", () => {
    const before = creature(0, ["unconscious"], 5);
    const after = creature(0, ["unconscious"], 3);

    const result = applyDamageLifecycle(
      before,
      after,
      2,
      false,
      createDeathSaveState(),
    );

    expect(result.creature.temporaryHitPoints).toBe(3);
    expect(result.deathSaveState.failures).toBe(1);
    expect(result.deathSaveState.status).toBe("unconscious");
  });
});
