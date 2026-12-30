import { describe, expect, it } from "vitest";
import { parseWeaponProfile } from "@/lib/game-engine/weapon-profile";

describe("canonical combat weapon profiles", () => {
  it("validates and normalizes weapons and damage defenses", () => {
    const result = parseWeaponProfile([
      { id: "longsword", name: "Longsword", damageDice: "1d8", damageType: "slashing", proficient: true, reachFeet: 5, rangeFeet: 5, versatile: true },
    ], { resistance: ["fire"], immunity: ["poison"] });
    expect(result.weapons[0]).toMatchObject({ id: "longsword", damageDice: "1d8", proficient: true, reachFeet: 5 });
    expect(result.damageTraits).toEqual({ resistance: ["fire"], immunity: ["poison"] });
  });
  it("validates explicit normal and long ranges for ranged weapons", () => {
    const result = parseWeaponProfile([{
      id: "longbow", name: "Longbow", damageDice: "1d8", damageType: "piercing",
      proficient: true, reachFeet: 5, rangeFeet: 600, normalRangeFeet: 150, longRangeFeet: 600,
    }]);
    expect(result.weapons[0]).toMatchObject({ normalRangeFeet: 150, longRangeFeet: 600, rangeFeet: 600 });
    expect(() => parseWeaponProfile([{
      id: "bad-bow", name: "Bad Bow", damageDice: "1d8", damageType: "piercing",
      proficient: true, reachFeet: 5, rangeFeet: 600, normalRangeFeet: 150,
    }])).toThrow(/должны быть заданы вместе/);
  });
  it("normalizes hand, light, ranged weapons and Loading metadata", () => {
    const result = parseWeaponProfile([
      { id: "shortsword-main", name: "Shortsword", damageDice: "1d6", damageType: "piercing", proficient: true, weaponType: "melee", light: true, hand: "main" },
      { id: "shortsword-off", name: "Shortsword", damageDice: "1d6", damageType: "piercing", proficient: true, weaponType: "melee", light: true, hand: "off" },
      { id: "crossbow", name: "Crossbow", damageDice: "1d8", damageType: "piercing", proficient: true, reachFeet: 5, rangeFeet: 320, normalRangeFeet: 80, longRangeFeet: 320, weaponType: "ranged", ammunitionType: "bolts", loading: true },
    ]);
    expect(result.weapons[0]).toMatchObject({ weaponType: "melee", light: true, hand: "main" });
    expect(result.weapons[1]).toMatchObject({ hand: "off" });
    expect(result.weapons[2]).toMatchObject({ loading: true, weaponType: "ranged" });
    expect(result.weapons[2].ammunitionType).toBeUndefined();
    const legacy = parseWeaponProfile([{ id: "legacy", name: "Legacy", damageDice: "1d6", damageType: "piercing", proficient: true, weaponType: "melee", ammunitionType: "arrows" }]);
    expect(legacy.weapons[0].ammunitionType).toBeUndefined();
    expect(() => parseWeaponProfile([{ id: "bad-loading", name: "Bad", damageDice: "1d6", damageType: "piercing", proficient: true, weaponType: "melee", loading: true }])).toThrow(/loading/);
    expect(() => parseWeaponProfile([{ id: "bad-off", name: "Bad", damageDice: "1d6", damageType: "piercing", proficient: true, weaponType: "melee", hand: "off" }])).toThrow(/слот off/);
  });
  it("rejects invalid dice and unknown damage types", () => {
    expect(() => parseWeaponProfile([{ id: "x", name: "Bad", damageDice: "d8", damageType: "fire", proficient: true }])).toThrow();
    expect(() => parseWeaponProfile([{ id: "x", name: "Bad", damageDice: "1d8", damageType: "laser", proficient: true }])).toThrow();
  });
  it("rejects duplicate weapon identifiers", () => {
    const weapon = { id: "x", name: "Weapon", damageDice: "1d6", damageType: "piercing", proficient: true };
    expect(() => parseWeaponProfile([weapon, weapon])).toThrow(/id/);
  });
});
