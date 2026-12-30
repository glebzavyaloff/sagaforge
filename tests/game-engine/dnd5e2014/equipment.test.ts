import { describe, expect, it } from "vitest";
import { calculateEquippedArmorClass } from "@/lib/game-engine/dnd5e2014/equipment";
import type { CharacterInventory } from "@/lib/game-engine/inventory";

const character = (class_name = "Fighter") => ({
  class_name,
  abilities: { str: 14, dex: 16, con: 14, int: 10, wis: 12, cha: 10 },
});
const inventory = (items: CharacterInventory["items"]): CharacterInventory => ({ items });

describe("D&D 5e 2014 equipped armor class", () => {
  it("uses unarmored AC when no armor or shield is equipped", () => {
    expect(calculateEquippedArmorClass(character(), inventory([]))).toBe(13);
  });
  it("adds a shield to unarmored AC", () => {
    expect(calculateEquippedArmorClass(character(), inventory([
      { id: "shield", name: "Щит", category: "shield", quantity: 1, equippedSlot: "shield", notes: "" },
    ]))).toBe(15);
  });
  it("applies the armor dexterity cap and shield bonus", () => {
    expect(calculateEquippedArmorClass(character(), inventory([
      { id: "armor", name: "Кольчуга", category: "armor", quantity: 1, equippedSlot: "body", notes: "", armor: { armorId: "chain-mail", proficient: true } },
      { id: "shield", name: "Щит", category: "shield", quantity: 1, equippedSlot: "shield", notes: "" },
    ]))).toBe(18);
  });
  it("uses Barbarian Unarmored Defense with a shield", () => {
    expect(calculateEquippedArmorClass(character("Barbarian"), inventory([
      { id: "shield", name: "Щит", category: "shield", quantity: 1, equippedSlot: "shield", notes: "" },
    ]))).toBe(17);
  });
  it("does not grant Monk Unarmored Defense while a shield is equipped", () => {
    expect(calculateEquippedArmorClass(character("Monk"), inventory([
      { id: "shield", name: "Щит", category: "shield", quantity: 1, equippedSlot: "shield", notes: "" },
    ]))).toBe(15);
  });
});
