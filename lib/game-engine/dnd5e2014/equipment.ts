import {
  DND5E_2014_CLASSES,
  calculateArmorClass,
  calculateUnarmoredDefense,
  type DndAbilities,
} from "./character-calculations";
import type { CharacterInventory } from "@/lib/game-engine/inventory";

export interface EquipmentCharacter {
  class_name: string;
  abilities: Record<string, unknown>;
}

const CLASS_ALIASES: Record<string, keyof typeof DND5E_2014_CLASSES> = {
  barbarian: "Barbarian", bard: "Bard", cleric: "Cleric", druid: "Druid",
  fighter: "Fighter", monk: "Monk", paladin: "Paladin", ranger: "Ranger",
  rogue: "Rogue", sorcerer: "Sorcerer", warlock: "Warlock", wizard: "Wizard",
  варвар: "Barbarian", бард: "Bard", жрец: "Cleric", друид: "Druid",
  воин: "Fighter", монах: "Monk", паладин: "Paladin", следопыт: "Ranger",
  плут: "Rogue", разбойник: "Rogue", чародей: "Sorcerer", колдун: "Warlock",
  волшебник: "Wizard", маг: "Wizard",
};

function getAbilities(value: Record<string, unknown>): DndAbilities {
  const keys = ["str", "dex", "con", "int", "wis", "cha"] as const;
  const result = {} as DndAbilities;
  for (const key of keys) {
    const score = value[key];
    if (typeof score !== "number" || !Number.isInteger(score) || score < 1 || score > 30) {
      throw new Error(`Некорректная характеристика ${key.toUpperCase()} для расчёта экипировки`);
    }
    result[key] = score;
  }
  return result;
}

/** Derives D&D 5e (2014) AC from the currently equipped inventory. */
export function calculateEquippedArmorClass(
  character: EquipmentCharacter,
  inventory: CharacterInventory,
): number {
  const armor = inventory.items.find((item) => item.category === "armor" && item.equippedSlot === "body");
  const shieldEquipped = inventory.items.some((item) => item.category === "shield" && item.equippedSlot === "shield");
  if (inventory.items.filter((item) => item.category === "armor" && item.equippedSlot === "body").length > 1) {
    throw new Error("Можно экипировать только один доспех");
  }
  if (inventory.items.filter((item) => item.category === "shield" && item.equippedSlot === "shield").length > 1) {
    throw new Error("Можно экипировать только один щит");
  }

  const abilities = getAbilities(character.abilities);
  const className = CLASS_ALIASES[character.class_name.trim().toLocaleLowerCase("ru-RU")]
    ?? (Object.keys(DND5E_2014_CLASSES) as Array<keyof typeof DND5E_2014_CLASSES>)
      .find((name) => name.toLowerCase() === character.class_name.trim().toLowerCase());

  if (!armor) {
    if (className === "Barbarian") {
      return calculateUnarmoredDefense({ className, dexterity: abilities.dex, constitution: abilities.con, shieldEquipped });
    }
    if (className === "Monk" && !shieldEquipped) {
      return calculateUnarmoredDefense({ className, dexterity: abilities.dex, wisdom: abilities.wis });
    }
    return calculateArmorClass({ armorId: "unarmored", dexterity: abilities.dex, shieldEquipped });
  }

  if (!armor.armor?.armorId) throw new Error(`У предмета «${armor.name}" не выбран тип доспеха`);
  return calculateArmorClass({ armorId: armor.armor.armorId, dexterity: abilities.dex, shieldEquipped });
}
