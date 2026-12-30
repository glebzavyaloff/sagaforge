import { describe, expect, it } from "vitest";
import { createCreature } from "../../lib/game-engine/creature";
import {
  applyDamageToDownedState,
  createDeathSaveState,
  recoverFromDeathSaves,
  resolveDeathSavingThrow,
  stabilizeCreature,
} from "../../lib/game-engine/death-saves";

const creature = (hp = 0) => createCreature({
  id: "hero", name: "Hero", level: 1,
  abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
  armorClass: 12, maxHitPoints: 10, hitPoints: hp,
});
const fixed = (value: number) => () => value;

describe("D&D 5e death saves", () => {
  it("counts a normal success and stabilizes at three successes", () => {
    const first = resolveDeathSavingThrow(creature(), createDeathSaveState(), fixed(0.5));
    expect(first.state.successes).toBe(1);
    const second = resolveDeathSavingThrow(creature(), first.state, fixed(0.5));
    const third = resolveDeathSavingThrow(creature(), second.state, fixed(0.5));
    expect(third.outcome).toBe("stable");
    expect(third.state.status).toBe("stable");
  });

  it("counts a natural 1 as two failures", () => {
    const result = resolveDeathSavingThrow(creature(), createDeathSaveState(), fixed(0));
    expect(result.state.failures).toBe(2);
    expect(result.outcome).toBe("critical_failure");
  });

  it("dies after three failures and revives with 1 HP on a natural 20", () => {
    const doomed = resolveDeathSavingThrow(creature(), { successes: 0, failures: 2, status: "unconscious" }, fixed(0.25));
    expect(doomed.state.status).toBe("dead");
    const revived = resolveDeathSavingThrow(creature(), createDeathSaveState(), fixed(0.99));
    expect(revived.creature.hitPoints).toBe(1);
    expect(revived.outcome).toBe("critical_success");
  });

  it("damage while down causes one or two failures, and massive damage kills", () => {
    const state = createDeathSaveState();
    expect(applyDamageToDownedState(state, 2, false, 10).failures).toBe(1);
    expect(applyDamageToDownedState(state, 2, true, 10).failures).toBe(2);
    expect(applyDamageToDownedState(state, 10, false, 10).status).toBe("dead");
  });

  it("allows stabilization and resets saves after healing", () => {
    const stable = stabilizeCreature(creature(), createDeathSaveState());
    expect(stable.state.status).toBe("stable");
    const recovered = recoverFromDeathSaves({ ...creature(4), conditions: ["unconscious"] }, stable.state);
    expect(recovered.state).toEqual(createDeathSaveState());
    expect(recovered.creature.conditions).not.toContain("unconscious");
  });
});
