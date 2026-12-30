import { describe, expect, it } from "vitest";
import {
  addCondition,
  applyDamage,
  applyHealing,
  createCreature,
  getAbilityModifier,
  getInitiativeBonus,
  getProficiencyBonus,
  getSavingThrowBonus,
  getSkillCheckBonus,
  removeCondition,
} from "@/lib/game-engine/creature";

const hero = () => createCreature({
  id: "hero-1",
  name: "Arin",
  level: 5,
  abilities: { str: 16, dex: 14, con: 14, int: 10, wis: 12, cha: 8 },
  armorClass: 16,
  maxHitPoints: 38,
  savingThrowProficiencies: ["str", "con"],
  skillProficiencies: ["athletics", "perception"],
});

describe("game engine creature", () => {
  it("calculates ability modifiers using floor((score - 10) / 2)", () => {
    expect(getAbilityModifier(8)).toBe(-1);
    expect(getAbilityModifier(10)).toBe(0);
    expect(getAbilityModifier(15)).toBe(2);
    expect(getAbilityModifier(20)).toBe(5);
  });

  it("calculates proficiency bonus by character level", () => {
    expect(getProficiencyBonus(1)).toBe(2);
    expect(getProficiencyBonus(5)).toBe(3);
    expect(getProficiencyBonus(9)).toBe(4);
    expect(getProficiencyBonus(17)).toBe(6);
  });

  it("supports monsters with an explicit proficiency bonus and no character level", () => {
    const monster = createCreature({
      id: "goblin-1",
      name: "Goblin",
      abilities: { str: 8, dex: 14, con: 10, int: 10, wis: 8, cha: 8 },
      armorClass: 15,
      maxHitPoints: 7,
      proficiencyBonus: 2,
    });
    expect(monster.level).toBeUndefined();
    expect(monster.proficiencyBonus).toBe(2);
  });

  it("creates a creature with defaults and derived proficiency", () => {
    const creature = hero();
    expect(creature.proficiencyBonus).toBe(3);
    expect(creature.hitPoints).toBe(38);
    expect(creature.temporaryHitPoints).toBe(0);
    expect(creature.speed).toBe(30);
    expect(creature.conditions).toEqual([]);
  });

  it("adds proficiency to proficient saving throws and skills", () => {
    const creature = hero();
    expect(getSavingThrowBonus(creature, "str")).toBe(6);
    expect(getSavingThrowBonus(creature, "dex")).toBe(2);
    expect(getSkillCheckBonus(creature, "athletics")).toBe(6);
    expect(getSkillCheckBonus(creature, "stealth")).toBe(2);
    expect(getInitiativeBonus(creature)).toBe(2);
  });

  it("uses temporary hit points before ordinary hit points", () => {
    const creature = { ...hero(), hitPoints: 20, temporaryHitPoints: 5 };
    const result = applyDamage(creature, 8);
    expect(result.creature.temporaryHitPoints).toBe(0);
    expect(result.creature.hitPoints).toBe(17);
    expect(result.amountApplied).toBe(8);
  });

  it("does not heal above maximum hit points", () => {
    const result = applyHealing({ ...hero(), hitPoints: 35 }, 10);
    expect(result.creature.hitPoints).toBe(38);
    expect(result.amountApplied).toBe(3);
  });

  it("adds and removes conditions without duplicates", () => {
    const creature = addCondition(addCondition(hero(), "prone"), "prone");
    expect(creature.conditions).toEqual(["prone"]);
    expect(removeCondition(creature, "prone").conditions).toEqual([]);
  });

  it("rejects invalid ability scores and hit points", () => {
    expect(() => getAbilityModifier(0)).toThrow(RangeError);
    expect(() => createCreature({
      ...hero(),
      abilities: { str: 31, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
    })).toThrow(RangeError);
    expect(() => createCreature({
      id: "bad",
      name: "Bad",
      level: 1,
      abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
      armorClass: 10,
      maxHitPoints: 5,
      hitPoints: 6,
    })).toThrow(RangeError);
  });
});
