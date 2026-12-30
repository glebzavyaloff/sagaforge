import type { CreatureCondition } from "../creature";

export type DurationUnit = "rounds" | "minutes" | "hours" | "until_removed";

export interface TimedEffect {
  id: string;
  targetCreatureId: string;
  name: string;
  condition?: CreatureCondition;
  remaining: number | null;
  unit: DurationUnit;
  sourceCreatureId?: string;
}

export interface EffectState {
  effects: TimedEffect[];
}

export function createEffectState(effects: TimedEffect[] = []): EffectState {
  return { effects: effects.map((effect) => ({ ...effect })) };
}

export function addTimedEffect(state: EffectState, effect: TimedEffect): EffectState {
  if (!effect.id.trim()) throw new Error("Effect id is required");
  if (!effect.targetCreatureId.trim()) throw new Error("Target creature id is required");
  if (state.effects.some((item) => item.id === effect.id)) {
    throw new Error(`Effect id already exists: ${effect.id}`);
  }
  if (effect.unit === "until_removed") {
    if (effect.remaining !== null) throw new Error("until_removed effects must use remaining: null");
  } else if (effect.remaining === null || !Number.isInteger(effect.remaining) || effect.remaining < 1) {
    throw new RangeError("Timed effects require a positive integer duration");
  }
  return { effects: [...state.effects, { ...effect }] };
}

/** Decreases only effects using the requested clock; expired effects are removed. */
export function tickEffects(state: EffectState, unit: Exclude<DurationUnit, "until_removed">): EffectState {
  return {
    effects: state.effects.flatMap((effect) => {
      if (effect.unit !== unit || effect.remaining === null) return [effect];
      const remaining = effect.remaining - 1;
      return remaining <= 0 ? [] : [{ ...effect, remaining }];
    }),
  };
}

export function removeEffect(state: EffectState, effectId: string): EffectState {
  return { effects: state.effects.filter((effect) => effect.id !== effectId) };
}
