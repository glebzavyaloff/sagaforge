import { describe, expect, it } from "vitest";
import { createCreature } from "../../../lib/game-engine/creature";
import {
  checkConcentration, getConcentrationDC,
} from "../../../lib/game-engine/effects/concentration";

const caster = () => createCreature({
  id: "mage", name: "Mage", abilities: { str: 8, dex: 14, con: 14, int: 16, wis: 12, cha: 10 },
  armorClass: 12, maxHitPoints: 12, proficiencyBonus: 2,
  savingThrowProficiencies: ["con"],
});

describe("concentration", () => {
  it("uses DC 10 or half damage, whichever is higher", () => {
    expect(getConcentrationDC(5)).toBe(10);
    expect(getConcentrationDC(24)).toBe(12);
  });

  it("adds Constitution save proficiency", () => {
    const result = checkConcentration(caster(), 20, () => 0.5);
    expect(result.dc).toBe(10);
    expect(result.bonus).toBe(4);
    expect(result.roll).toBe(11);
    expect(result.maintained).toBe(true);
  });
});
