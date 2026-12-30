import { describe, expect, it } from "vitest";
import { parseAttackRoutine, getAttackSlotWeaponId, validateAttackWeapon } from "../../lib/game-engine/attack-routine";
import type { CreatureWeapon } from "../../lib/game-engine/creature";

const weapons = [
  { id: "claw", name: "Claw", damageDice: "1d4", damageType: "slashing", proficient: true, reachFeet: 5, rangeFeet: 5 },
  { id: "bite", name: "Bite", damageDice: "1d6", damageType: "piercing", proficient: true, reachFeet: 5, rangeFeet: 5 },
] as CreatureWeapon[];

describe("persisted attack routines", () => {
  it("defaults to one attack and does not infer class features", () => {
    expect(parseAttackRoutine(undefined)).toEqual({ attacksPerAction: 1 });
  });

  it("supports a validated Extra Attack budget", () => {
    const routine = parseAttackRoutine({ attacksPerAction: 2 });
    expect(routine.attacksPerAction).toBe(2);
    validateAttackWeapon(routine, weapons, 0, "bite");
    validateAttackWeapon(routine, weapons, 1, "claw");
    expect(() => validateAttackWeapon(routine, weapons, 2, "claw")).toThrow(/уже выполнены/);
  });

  it("enforces ordered monster Multiattack weapon slots", () => {
    const routine = parseAttackRoutine({
      attacksPerAction: 3,
      multiattack: [{ weaponId: "bite", count: 1 }, { weaponId: "claw", count: 2 }],
    });
    expect(getAttackSlotWeaponId(routine, 0)).toBe("bite");
    expect(getAttackSlotWeaponId(routine, 1)).toBe("claw");
    expect(getAttackSlotWeaponId(routine, 2)).toBe("claw");
    expect(() => validateAttackWeapon(routine, weapons, 0, "claw")).toThrow(/Следующая атака/);
  });

  it("rejects malformed or internally inconsistent routines", () => {
    expect(() => parseAttackRoutine({ attacksPerAction: 0 })).toThrow(/от 1 до 8/);
    expect(() => parseAttackRoutine({ attacksPerAction: 2, multiattack: [{ weaponId: "bite", count: 1 }] })).toThrow(/совпадать/);
    expect(() => parseAttackRoutine({ attacksPerAction: 2, multiattack: [{ weaponId: "bite", count: 1 }, { weaponId: "bite", count: 1 }] })).toThrow(/дублироваться/);
  });
});
