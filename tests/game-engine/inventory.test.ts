import { describe, expect, it } from "vitest";
import { getEquippedInventoryWeapons, parseCharacterInventory } from "@/lib/game-engine/inventory";

const dagger = {
  id: "weapon-1", name: "Кинжал", category: "weapon", quantity: 1,
  equippedSlot: "main_hand", notes: "",
  weapon: {
    id: "weapon-1", name: "Кинжал", damageDice: "1d4", damageType: "piercing",
    ability: "dex", finesse: true, proficient: true, reachFeet: 5, rangeFeet: 60,
    normalRangeFeet: 20, longRangeFeet: 60, weaponType: "melee", light: true,
  },
};

describe("character inventory", () => {
  it("keeps unequipped weapons in inventory but excludes them from combat weapons", () => {
    const inventory = parseCharacterInventory({ items: [dagger, { ...dagger, id: "weapon-2", weapon: { ...dagger.weapon, id: "weapon-2" }, equippedSlot: null }] });
    expect(inventory.items).toHaveLength(2);
    expect(getEquippedInventoryWeapons(inventory)).toHaveLength(1);
    expect(getEquippedInventoryWeapons(inventory)[0].id).toBe("weapon-1");
  });

  it("rejects two weapons in the same hand", () => {
    expect(() => parseCharacterInventory({ items: [dagger, { ...dagger, id: "weapon-2", weapon: { ...dagger.weapon, id: "weapon-2" } }] })).toThrow("В основной руке");
  });

  it("rejects an off-hand weapon without the light property", () => {
    expect(() => parseCharacterInventory({ items: [{ ...dagger, equippedSlot: "off_hand", weapon: { ...dagger.weapon, light: false } }] })).toThrow("слот off требует light melee-оружие");
  });

  it("accepts an equipped armor item with a known 2014 armor type", () => {
    const inventory = parseCharacterInventory({ items: [{ id: "armor-1", name: "Кольчуга", category: "armor", quantity: 1, equippedSlot: "body", notes: "", armor: { armorId: "chain-mail", proficient: true } }] });
    expect(inventory.items[0].armor?.armorId).toBe("chain-mail");
  });

  it("rejects an unknown armor type", () => {
    expect(() => parseCharacterInventory({ items: [{ id: "armor-1", name: "Неизвестный доспех", category: "armor", quantity: 1, equippedSlot: "body", notes: "", armor: { armorId: "unknown", proficient: true } }] })).toThrow("выбери тип и укажи владение");
  });

  it("rejects equipping two armor items at once", () => {
    const armor = { id: "armor-1", name: "Кольчуга", category: "armor", quantity: 1, equippedSlot: "body", notes: "", armor: { armorId: "chain-mail", proficient: true } };
    expect(() => parseCharacterInventory({ items: [armor, { ...armor, id: "armor-2", name: "Кожаный доспех", armor: { armorId: "leather", proficient: true } }] })).toThrow("только один доспех");
  });

  it("validates healing potion kinds and keeps their effect metadata", () => {
    const inventory = parseCharacterInventory({ items: [{
      id: "potion-1", name: "Зелье лечения", category: "consumable", quantity: 2,
      equippedSlot: "other", notes: "", consumable: { kind: "healing_potion" },
    }] });
    expect(inventory.items[0].consumable).toEqual({ kind: "healing_potion" });
    const scroll = parseCharacterInventory({ items: [{ id: "scroll-1", name: "Свиток воскрешения", category: "consumable", quantity: 1, equippedSlot: "other", notes: "", consumable: { kind: "resurrection_scroll" } }] });
    expect(scroll.items[0].consumable).toEqual({ kind: "resurrection_scroll" });
    expect(() => parseCharacterInventory({ items: [{
      id: "potion-2", name: "Неизвестное зелье", category: "consumable", quantity: 1,
      equippedSlot: "other", notes: "", consumable: { kind: "instant_death" },
    }] })).toThrow("неизвестный тип расходника");
  });

  it("allows manually added non-weapon items", () => {
    const inventory = parseCharacterInventory({ items: [{ id: "potion-1", name: "Зелье", category: "consumable", quantity: 2, equippedSlot: "other", notes: "" }] });
    expect(inventory.items[0].quantity).toBe(2);
    expect(getEquippedInventoryWeapons(inventory)).toEqual([]);
  });
});
