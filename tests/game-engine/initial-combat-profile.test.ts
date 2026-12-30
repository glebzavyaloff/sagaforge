import { describe, expect, it } from "vitest";
import { assertSupportedDnd5e2014Race, createInitialDnd5eCombatProfile } from "@/lib/game-engine/dnd5e2014/initial-combat-profile";

describe("initial D&D 5e 2014 combat profile", () => {
  it("creates a level-one fighter profile for a standard race", () => {
    const profile = createInitialDnd5eCombatProfile({
      class_name: "Fighter",
      race_name: "Human",
      background_name: "Soldier",
      level: 1,
      abilities: { str: 16, dex: 12, con: 14, int: 10, wis: 11, cha: 8 },
    });
    expect(profile.maxHitPoints).toBe(12);
    expect(profile.hitPoints).toBe(12);
    expect(profile.armorClass).toBe(11);
    expect(profile.speed).toBe(30);
    expect(profile.size).toBe("medium");
    expect(profile.savingThrowProficiencies).toEqual(["str", "con"]);
    expect(profile.skillProficiencies).toEqual(["athletics", "intimidation"]);
    expect(profile.weapons).toEqual([]);
  });

  it("uses Barbarian unarmored defense", () => {
    const profile = createInitialDnd5eCombatProfile({
      class_name: "Barbarian", race_name: "Dwarf", background_name: "Soldier", level: 1,
      abilities: { str: 15, dex: 14, con: 16, int: 8, wis: 10, cha: 8 },
    });
    expect(profile.armorClass).toBe(15);
    expect(profile.speed).toBe(25);
  });

  it("rejects Skyrim races even when a saved combat profile might already exist", () => {
    expect(() => assertSupportedDnd5e2014Race("Nord")).toThrow(/не поддерживается в D&D 5e 2014/);
    expect(() => assertSupportedDnd5e2014Race("Bosmer")).toThrow(/не поддерживается в D&D 5e 2014/);
    expect(() => assertSupportedDnd5e2014Race("Human")).not.toThrow();
  });

  it("does not invent rules for Skyrim races", () => {
    expect(() => createInitialDnd5eCombatProfile({
      class_name: "Fighter", race_name: "Nord", background_name: "Soldier", level: 1,
      abilities: { str: 15, dex: 14, con: 16, int: 8, wis: 10, cha: 8 },
    })).toThrow(/не поддерживается в D&D 5e 2014/);
  });
});
