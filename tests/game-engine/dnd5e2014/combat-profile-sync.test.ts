import { describe, expect, it } from "vitest";
import { synchronizePlayerCombatProfile } from "@/lib/game-engine/dnd5e2014/combat-profile-sync";
import type { PlayerCombatProfile } from "@/lib/game-engine/player-character-adapter";
import type { CharacterInventory } from "@/lib/game-engine/inventory";

const character = {
  class_name: "Fighter",
  level: 11,
  abilities: { str: 16, dex: 14, con: 14, int: 10, wis: 12, cha: 8 },
};
const profile: PlayerCombatProfile = {
  armorClass: 10,
  maxHitPoints: 90,
  hitPoints: 37,
  temporaryHitPoints: 4,
  speed: 30,
  size: "medium",
  savingThrowProficiencies: ["str", "con"],
  skillProficiencies: ["athletics"],
  weapons: [],
  attackProfile: { attacksPerAction: 1 },
};
const inventory: CharacterInventory = {
  items: [
    {
      id: "longsword", name: "Длинный меч", category: "weapon", quantity: 1,
      equippedSlot: "main_hand", notes: "",
      weapon: {
        id: "longsword", name: "Длинный меч", damageDice: "1d8", damageType: "slashing",
        proficient: true, reachFeet: 5, rangeFeet: 5, weaponType: "melee", hand: "main",
      },
    },
    {
      id: "chain-mail", name: "Кольчуга", category: "armor", quantity: 1,
      equippedSlot: "body", notes: "", armor: { armorId: "chain-mail", proficient: true },
    },
  ],
};

describe("player combat profile synchronization", () => {
  it("derives equipped weapons, armor class and class Extra Attack from canonical data", () => {
    const result = synchronizePlayerCombatProfile(profile, character, inventory);
    expect(result.armorClass).toBe(16);
    expect(result.weapons).toHaveLength(1);
    expect(result.weapons?.[0].id).toBe("longsword");
    expect(result.attackProfile).toEqual({ attacksPerAction: 3 });
  });

  it("preserves wounds, temporary HP and selected proficiencies", () => {
    const result = synchronizePlayerCombatProfile(profile, character, inventory);
    expect(result.hitPoints).toBe(37);
    expect(result.maxHitPoints).toBe(90);
    expect(result.temporaryHitPoints).toBe(4);
    expect(result.savingThrowProficiencies).toEqual(["str", "con"]);
    expect(result.skillProficiencies).toEqual(["athletics"]);
  });

  it("treats arrows as unlimited while preserving the bow's attack profile", () => {
    const bowInventory: CharacterInventory = {
      items: [{
        id: "longbow", name: "Длинный лук", category: "weapon", quantity: 1,
        equippedSlot: "main_hand", notes: "",
        weapon: {
          id: "longbow", name: "Длинный лук", damageDice: "1d8", damageType: "piercing",
          proficient: true, ability: "dex", reachFeet: 5, rangeFeet: 600,
          normalRangeFeet: 150, longRangeFeet: 600, weaponType: "ranged",
          ammunitionType: "arrow",
        },
      }],
    };
    const result = synchronizePlayerCombatProfile(profile, character, bowInventory);
    expect(result.weapons).toHaveLength(1);
    expect(result.weapons?.[0].name).toBe("Длинный лук");
    expect(result.weapons?.[0].ammunitionType).toBeUndefined();
  });

  it("treats crossbow bolts as unlimited and strips ammunition metadata", () => {
    const crossbowInventory: CharacterInventory = {
      items: [{
        id: "light-crossbow", name: "Лёгкий арбалет", category: "weapon", quantity: 1,
        equippedSlot: "main_hand", notes: "",
        weapon: {
          id: "light-crossbow", name: "Лёгкий арбалет", damageDice: "1d8", damageType: "piercing",
          proficient: true, ability: "dex", reachFeet: 5, rangeFeet: 320,
          normalRangeFeet: 80, longRangeFeet: 320, weaponType: "ranged",
          ammunitionType: "bolt", loading: true,
        },
      }],
    };
    const result = synchronizePlayerCombatProfile(profile, character, crossbowInventory);
    expect(result.weapons?.[0]).toMatchObject({ id: "light-crossbow", loading: true });
    expect(result.weapons?.[0].ammunitionType).toBeUndefined();
  });

  it("removes a stale monster multiattack sequence from a player profile", () => {
    const stale = { ...profile, attackProfile: { attacksPerAction: 2, multiattack: [{ weaponId: "old", count: 2 }] } };
    const result = synchronizePlayerCombatProfile(stale, { ...character, level: 1 }, inventory);
    expect(result.attackProfile).toEqual({ attacksPerAction: 1 });
  });
});
