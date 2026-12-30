import { describe, expect, it } from "vitest";
import { createCreature } from "../../../lib/game-engine/creature";
import { resolveDamage } from "../../../lib/game-engine/effects/damage";

const creature = () => createCreature({
  id: "orc", name: "Orc", abilities: { str: 16, dex: 12, con: 14, int: 7, wis: 11, cha: 10 },
  armorClass: 13, maxHitPoints: 20, proficiencyBonus: 2,
});

describe("resolveDamage", () => {
  it("applies resistance and rounds down", () => {
    const result = resolveDamage(creature(), 7, "fire", { resistance: ["fire"] });
    expect(result.adjustedDamage).toBe(3);
    expect(result.remainingHitPoints).toBe(17);
    expect(result.resisted).toBe(true);
  });

  it("applies vulnerability", () => {
    const result = resolveDamage(creature(), 4, "cold", { vulnerability: ["cold"] });
    expect(result.adjustedDamage).toBe(8);
  });

  it("immunity prevents damage", () => {
    const result = resolveDamage(creature(), 9, "poison", { immunity: ["poison"] });
    expect(result.adjustedDamage).toBe(0);
    expect(result.remainingHitPoints).toBe(20);
    expect(result.immune).toBe(true);
  });

  it("resistance and vulnerability cancel", () => {
    const result = resolveDamage(creature(), 7, "fire", {
      resistance: ["fire"], vulnerability: ["fire"],
    });
    expect(result.adjustedDamage).toBe(7);
    expect(result.resisted).toBe(false);
    expect(result.vulnerable).toBe(false);
  });

  it("applies damage to temporary hit points first", () => {
    const target = { ...creature(), temporaryHitPoints: 5 };
    const result = resolveDamage(target, 8, "slashing");
    expect(result.creature.temporaryHitPoints).toBe(0);
    expect(result.remainingHitPoints).toBe(17);
  });

  it("tracks received damage separately from applied HP damage and overkill", () => {
    const target = {
      ...creature(),
      hitPoints: 4,
      temporaryHitPoints: 2,
    };

    const result = resolveDamage(target, 10, "slashing");

    expect(result.damageReceived).toBe(10);
    expect(result.damageApplied).toBe(6);
    expect(result.overkillDamage).toBe(4);
    expect(result.creature.hitPoints).toBe(0);
    expect(result.creature.temporaryHitPoints).toBe(0);
  });

  it("does not count immune damage as received damage or overkill", () => {
    const target = { ...creature(), hitPoints: 0 };

    const result = resolveDamage(
      target,
      10,
      "poison",
      { immunity: ["poison"] },
    );

    expect(result.damageReceived).toBe(0);
    expect(result.damageApplied).toBe(0);
    expect(result.overkillDamage).toBe(0);
  });
  it("calculates massive-damage overkill after resistance and temporary HP", () => {
    const target = {
      ...creature(),
      hitPoints: 4,
      temporaryHitPoints: 2,
    };

    const exactThreshold = resolveDamage(
      target,
      32,
      "fire",
      { resistance: ["fire"] },
    );

    const belowThreshold = resolveDamage(
      target,
      30,
      "fire",
      { resistance: ["fire"] },
    );

    expect(exactThreshold.damageReceived).toBe(16);
    expect(exactThreshold.damageApplied).toBe(6);
    expect(exactThreshold.overkillDamage).toBe(10);

    expect(belowThreshold.damageReceived).toBe(15);
    expect(belowThreshold.overkillDamage).toBe(9);
  });
});
