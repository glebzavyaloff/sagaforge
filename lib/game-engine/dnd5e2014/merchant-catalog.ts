import type { CharacterInventoryItem } from "@/lib/game-engine/inventory";

export interface MerchantCatalogItem {
  id: string;
  name: string;
  priceGold: number;
  item: Omit<CharacterInventoryItem, "quantity">;
  description: string;
}

export const DND5E_2014_MERCHANT_CATALOG: MerchantCatalogItem[] = [
  { id: "healing-potion", name: "Зелье лечения", priceGold: 50, description: "2к4+2 HP", item: { id: "shop-healing-potion", name: "Зелье лечения", category: "consumable", equippedSlot: "other", notes: "", consumable: { kind: "healing_potion" } } },
  { id: "greater-healing-potion", name: "Большое зелье лечения", priceGold: 150, description: "4к4+4 HP", item: { id: "shop-greater-healing-potion", name: "Большое зелье лечения", category: "consumable", equippedSlot: "other", notes: "", consumable: { kind: "greater_healing_potion" } } },
  { id: "superior-healing-potion", name: "Превосходное зелье лечения", priceGold: 500, description: "8к4+8 HP", item: { id: "shop-superior-healing-potion", name: "Превосходное зелье лечения", category: "consumable", equippedSlot: "other", notes: "", consumable: { kind: "superior_healing_potion" } } },
  { id: "supreme-healing-potion", name: "Высшее зелье лечения", priceGold: 1350, description: "10к4+20 HP", item: { id: "shop-supreme-healing-potion", name: "Высшее зелье лечения", category: "consumable", equippedSlot: "other", notes: "", consumable: { kind: "supreme_healing_potion" } } },
  { id: "resurrection-scroll", name: "Свиток воскрешения", priceGold: 1000, description: "Возвращает погибшего персонажа с 1 HP", item: { id: "shop-resurrection-scroll", name: "Свиток воскрешения", category: "consumable", equippedSlot: "other", notes: "", consumable: { kind: "resurrection_scroll" } } },
  { id: "healers-kit", name: "Набор целителя", priceGold: 5, description: "Снаряжение", item: { id: "shop-healers-kit", name: "Набор целителя", category: "gear", equippedSlot: "other", notes: "Набор целителя" } },
  { id: "rations", name: "Дорожный паёк", priceGold: 5, description: "Снаряжение", item: { id: "shop-rations", name: "Дорожный паёк", category: "gear", equippedSlot: "other", notes: "Один день питания" } },
  { id: "torch", name: "Факел", priceGold: 1, description: "Снаряжение", item: { id: "shop-torch", name: "Факел", category: "gear", equippedSlot: "other", notes: "Источник света" } },
  { id: "rope-hempen", name: "Пеньковая верёвка (15 м)", priceGold: 1, description: "Снаряжение", item: { id: "shop-rope-hempen", name: "Пеньковая верёвка (15 м)", category: "gear", equippedSlot: "other", notes: "Пеньковая верёвка длиной 15 м" } },
];

export function getMerchantCatalogItem(id: string): MerchantCatalogItem | null {
  return DND5E_2014_MERCHANT_CATALOG.find((item) => item.id === id) ?? null;
}
