import { describe, expect, it } from "vitest";
import {
  addTimedEffect, createEffectState, removeEffect, tickEffects,
} from "../../../lib/game-engine/effects/duration";

describe("timed effects", () => {
  it("expires an effect after its duration ticks", () => {
    const state = addTimedEffect(createEffectState(), {
      id: "bless-1", targetCreatureId: "hero", name: "Bless",
      remaining: 2, unit: "rounds",
    });
    const once = tickEffects(state, "rounds");
    expect(once.effects[0].remaining).toBe(1);
    expect(tickEffects(once, "rounds").effects).toHaveLength(0);
  });

  it("does not tick effects on another clock", () => {
    const state = addTimedEffect(createEffectState(), {
      id: "torch", targetCreatureId: "hero", name: "Torch",
      remaining: 2, unit: "hours",
    });
    expect(tickEffects(state, "rounds").effects[0].remaining).toBe(2);
  });

  it("keeps until-removed effects until explicitly removed", () => {
    const state = addTimedEffect(createEffectState(), {
      id: "curse", targetCreatureId: "hero", name: "Curse",
      remaining: null, unit: "until_removed",
    });
    expect(tickEffects(state, "hours").effects).toHaveLength(1);
    expect(removeEffect(state, "curse").effects).toHaveLength(0);
  });
});
