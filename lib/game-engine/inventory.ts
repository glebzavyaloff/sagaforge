import { parseWeaponProfile } from "@/lib/game-engine/weapon-profile";
import type { CreatureWeapon } from "@/lib/game-engine/creature";
import { DND5E_2014_ARMOR } from "@/lib/game-engine/dnd5e2014/character-calculations";

export const INVENTORY_CATEGORIES = ["weapon", "armor", "shield", "consumable", "gear", "treasure"] as const;
export type InventoryCategory = (typeof INVENTORY_CATEGORIES)[number];
export type InventoryEquipSlot = "main_hand" | "off_hand" | "body" | "shield" | "focus" | "other" | null;
export type ConsumableKind = "healing_potion" | "greater_healing_potion" | "superior_healing_potion" | "supreme_healing_potion" | "resurrection_scroll";

export interface CharacterInventoryItem {
  id: string;
  name: string;
  category: InventoryCategory;
  quantity: number;
  equippedSlot: InventoryEquipSlot;
  notes: string;
  weapon?: CreatureWeapon;
  armor?: { armorId: string; proficient: boolean };
  consumable?: { kind: ConsumableKind };
}

export interface CharacterInventory {
  items: CharacterInventoryItem[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Validate user-entered inventory and keep weapon data compatible with the combat engine. */
export function parseCharacterInventory(value: unknown): CharacterInventory {
  if (!isRecord(value) || !Array.isArray(value.items) || value.items.length > 100) {
    throw new Error("Инвентарь должен содержать массив не более чем из 100 предметов");
  }

  const ids = new Set<string>();
  const items = value.items.map((raw, index): CharacterInventoryItem => {
    if (!isRecord(raw)) throw new Error(`Предмет ${index + 1}: ожидается объект`);
    const id = typeof raw.id === "string" ? raw.id.trim() : "";
    const name = typeof raw.name === "string" ? raw.name.trim() : "";
    const category = raw.category;
    const quantity = raw.quantity;
    const equippedSlot = raw.equippedSlot === undefined ? null : raw.equippedSlot as InventoryEquipSlot;
    const notes = typeof raw.notes === "string" ? raw.notes.trim() : "";

    if (!id || id.length > 80 || ids.has(id)) throw new Error(`Предмет ${index + 1}: некорректный или повторяющийся ID`);
    ids.add(id);
    if (!name || name.length > 100) throw new Error(`Предмет ${index + 1}: название должно содержать от 1 до 100 символов`);
    if (typeof category !== "string" || !(INVENTORY_CATEGORIES as readonly string[]).includes(category)) {
      throw new Error(`Предмет «${name}»: неизвестная категория`);
    }
    if (typeof quantity !== "number" || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 100000) {
      throw new Error(`Предмет «${name}»: количество должно быть от 1 до 100000`);
    }
    if (equippedSlot !== null && (typeof equippedSlot !== "string" || !( ["main_hand", "off_hand", "body", "shield", "focus", "other"] as string[]).includes(equippedSlot))) {
      throw new Error(`Предмет «${name}»: неизвестный слот экипировки`);
    }
    if (notes.length > 1000) throw new Error(`Предмет «${name}»: заметка слишком длинная`);

    if (category === "weapon") {
      if (equippedSlot !== null && equippedSlot !== "main_hand" && equippedSlot !== "off_hand") throw new Error(`Оружие «${name}» можно экипировать только в руку`);
      if (!isRecord(raw.weapon)) throw new Error(`Оружие «${name}»: заполни боевые характеристики`);
      const weaponInput = { ...raw.weapon, id, name, hand: equippedSlot === "off_hand" ? "off" : "main" };
      const parsed = parseWeaponProfile([weaponInput]).weapons[0];

      return { id, name, category: category as InventoryCategory, quantity, equippedSlot, notes, weapon: parsed };
    }

    if (raw.weapon !== undefined) throw new Error(`Предмет «${name}»: боевой профиль разрешён только для оружия`);
    if (category === "armor") {
      if (equippedSlot !== null && equippedSlot !== "body" && equippedSlot !== "other") throw new Error(`Доспех «${name}» можно надеть только в слот тела`);
      const armorData = raw.armor;
      if (!isRecord(armorData) || typeof armorData.armorId !== "string" || !DND5E_2014_ARMOR.some((entry) => entry.id === armorData.armorId) || typeof armorData.proficient !== "boolean") throw new Error(`Доспех «${name}»: выбери тип и укажи владение`);
      return { id, name, category: category as InventoryCategory, quantity, equippedSlot, notes, armor: { armorId: armorData.armorId, proficient: armorData.proficient } };
    }
    if (raw.armor !== undefined) throw new Error(`Предмет «${name}»: параметры доспеха допустимы только для категории «броня»`);
    if (category === "consumable" && raw.consumable !== undefined) {
      if (!isRecord(raw.consumable) || !["healing_potion", "greater_healing_potion", "superior_healing_potion", "supreme_healing_potion", "resurrection_scroll"].includes(String(raw.consumable.kind))) {
        throw new Error(`Предмет «${name}»: неизвестный тип расходника`);
      }
      return { id, name, category: category as InventoryCategory, quantity, equippedSlot, notes,
        consumable: { kind: raw.consumable.kind as ConsumableKind } };
    }
    if (raw.consumable !== undefined && category !== "consumable") throw new Error(`Предмет «${name}»: эффект расходника допустим только для категории «расходник»`);
    if (equippedSlot === "focus" && category !== "gear") throw new Error(`Фокус заклинаний «${name}» должен быть предметом категории «снаряжение»`);
    if (category === "shield") {
      if (equippedSlot !== null && equippedSlot !== "shield" && equippedSlot !== "other") throw new Error(`Щит «${name}» можно экипировать только в слот щита`);
      return { id, name, category: category as InventoryCategory, quantity, equippedSlot, notes };
    }
    if (equippedSlot === "main_hand" || equippedSlot === "off_hand" || equippedSlot === "body" || equippedSlot === "shield") {
      throw new Error(`Предмет «${name}»: для этой категории недопустим выбранный слот`);
    }
    return { id, name, category: category as InventoryCategory, quantity, equippedSlot, notes };
  });

  if (items.filter((item) => item.equippedSlot === "main_hand").length > 1) {
    throw new Error("В основной руке может находиться только одно оружие");
  }
  if (items.filter((item) => item.equippedSlot === "off_hand").length > 1) {
    throw new Error("Во второй руке может находиться только одно оружие");
  }

  if (items.filter((item) => item.category === "armor" && item.equippedSlot === "body").length > 1) throw new Error("В слот тела можно надеть только один доспех");
  if (items.filter((item) => item.category === "shield" && item.equippedSlot === "shield").length > 1) throw new Error("Можно экипировать только один щит");

  const equippedWeapons = items.filter((item) => item.category === "weapon" && item.equippedSlot !== null);
  parseWeaponProfile(equippedWeapons.map((item) => ({
    ...item.weapon,
    id: item.id,
    name: item.name,
    hand: item.equippedSlot === "off_hand" ? "off" : "main",
  })));

  return { items };
}

export function getEquippedInventoryWeapons(inventory: CharacterInventory): CreatureWeapon[] {
  return inventory.items
    .filter((item) => item.category === "weapon" && item.equippedSlot !== null && item.weapon)
    .map((item) => ({
      ...item.weapon!,
      id: item.id,
      name: item.name,
      hand: item.equippedSlot === "off_hand" ? "off" : "main",
    }));
}
