import { describe, expect, it } from "vitest";
import { DND5E_2014_MERCHANT_CATALOG, getMerchantCatalogItem } from "@/lib/game-engine/dnd5e2014/merchant-catalog";
import { parseCharacterInventory } from "@/lib/game-engine/inventory";

describe("D&D 5e merchant catalog", () => {
  it("has unique item IDs and non-negative gold prices", () => {
    const ids = DND5E_2014_MERCHANT_CATALOG.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(DND5E_2014_MERCHANT_CATALOG.every((item) => Number.isInteger(item.priceGold) && item.priceGold >= 0)).toBe(true);
  });

  it("contains inventory items accepted by the canonical inventory parser", () => {
    const parsed = parseCharacterInventory({ items: DND5E_2014_MERCHANT_CATALOG.map((entry) => ({ ...entry.item, quantity: 1 })) });
    expect(parsed.items).toHaveLength(DND5E_2014_MERCHANT_CATALOG.length);
    expect(parsed.items.find((item) => item.consumable?.kind === "resurrection_scroll")).toBeTruthy();
  });

  it("returns null for unknown catalog items", () => {
    expect(getMerchantCatalogItem("not-a-shop-item")).toBeNull();
  });
});
