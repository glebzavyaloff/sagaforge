import { describe, expect, it } from "vitest";
import { parseCombatantStateUpdate } from "@/lib/game-engine/combatant-state";

describe("parseCombatantStateUpdate", () => {
  it("accepts valid HP, temporary HP and unique conditions", () => {
    expect(parseCombatantStateUpdate({
      hitPoints: 7,
      temporaryHitPoints: 3,
      conditions: ["prone", "poisoned"],
    }, 12)).toEqual({
      hitPoints: 7,
      temporaryHitPoints: 3,
      conditions: ["prone", "poisoned"],
    });
  });

  it("allows zero HP but never HP above maximum", () => {
    expect(parseCombatantStateUpdate({ hitPoints: 0, temporaryHitPoints: 0, conditions: [] }, 12).hitPoints).toBe(0);
    expect(() => parseCombatantStateUpdate({ hitPoints: 13, temporaryHitPoints: 0, conditions: [] }, 12)).toThrow(/hitPoints/);
  });

  it("rejects fractional and negative HP values", () => {
    for (const hitPoints of [-1, 1.5, Number.NaN]) {
      expect(() => parseCombatantStateUpdate({ hitPoints, temporaryHitPoints: 0, conditions: [] }, 12)).toThrow(/hitPoints/);
    }
  });

  it("rejects unknown and duplicate conditions", () => {
    expect(() => parseCombatantStateUpdate({ hitPoints: 1, temporaryHitPoints: 0, conditions: ["sleeping"] }, 12)).toThrow(/состояние/);
    expect(() => parseCombatantStateUpdate({ hitPoints: 1, temporaryHitPoints: 0, conditions: ["prone", "prone"] }, 12)).toThrow(/дубликаты/);
  });

  it("rejects invalid temporary HP and max HP", () => {
    expect(() => parseCombatantStateUpdate({ hitPoints: 1, temporaryHitPoints: -1, conditions: [] }, 12)).toThrow(/temporaryHitPoints/);
    expect(() => parseCombatantStateUpdate({ hitPoints: 1, temporaryHitPoints: 0, conditions: [] }, 0)).toThrow(/максимальное HP/);
  });
});
