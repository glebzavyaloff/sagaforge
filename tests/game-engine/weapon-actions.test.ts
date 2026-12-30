import { describe, expect, it } from "vitest";
import type { CreatureWeapon } from "../../lib/game-engine/creature";
import { isLoadingWeaponAvailable, validateAmmunition, validateOffhandWeapon } from "../../lib/game-engine/weapon-actions";

const weapons: CreatureWeapon[] = [
  { id: "main", name: "Shortsword", damageDice: "1d6", damageType: "piercing", proficient: true, reachFeet: 5, rangeFeet: 5, weaponType: "melee", light: true, hand: "main" },
  { id: "off", name: "Dagger", damageDice: "1d4", damageType: "piercing", proficient: true, reachFeet: 5, rangeFeet: 20, weaponType: "melee", light: true, hand: "off" },
  { id: "heavy", name: "Longsword", damageDice: "1d8", damageType: "slashing", proficient: true, reachFeet: 5, rangeFeet: 5, weaponType: "melee", hand: "off" },
  { id: "bow", name: "Longbow", damageDice: "1d8", damageType: "piercing", proficient: true, reachFeet: 5, rangeFeet: 600, weaponType: "ranged", ammunitionType: "arrows", loading: true },
];

describe("weapon action rules", () => {
  it("allows an off-hand light melee weapon after a main-hand light melee attack", () => {
    expect(validateOffhandWeapon(weapons, "off", 1, true, false)).toBeNull();
  });
  it("rejects off-hand attacks without a qualifying main-hand attack or free bonus action", () => {
    expect(validateOffhandWeapon(weapons, "off", 0, false, false)).toBe("main_hand_attack_required");
    expect(validateOffhandWeapon(weapons, "heavy", 1, true, false)).toBe("offhand_requires_light_melee_weapon");
    expect(validateOffhandWeapon(weapons, "off", 1, true, true)).toBe("bonus_action_already_used");
  });
  it("keeps ammunition unlimited even when legacy stores are empty or missing", () => {
    expect(validateAmmunition(weapons[3], { arrows: 2 })).toEqual({ ok: true, remaining: -1 });
    expect(validateAmmunition(weapons[3], { arrows: 0, bolts: 0 })).toEqual({ ok: true, remaining: -1 });
    expect(validateAmmunition(weapons[3], undefined)).toEqual({ ok: true, remaining: -1 });
  });
  it("allows a Loading weapon once per Attack action", () => {
    expect(isLoadingWeaponAvailable(weapons[3], "1:0:abc", {})).toBe(true);
    expect(isLoadingWeaponAvailable(weapons[3], "1:0:abc", { loading_turn_key: "1:0:abc", loading_weapon_ids: ["bow"] })).toBe(false);
    expect(isLoadingWeaponAvailable(weapons[3], "1:1:abc", { loading_turn_key: "1:0:abc", loading_weapon_ids: ["bow"] })).toBe(true);
  });
});
