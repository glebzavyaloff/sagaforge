import { describe, expect, it } from "vitest";
import {
  DND5E_2014_SPELLS,
  getDnd5e2014Spell,
  getDnd5e2014SpellsForClass,
  resolveDnd5e2014Spell,
} from "@/lib/game-engine/dnd5e2014/spell-catalog";

describe("D&D 5e (2014) spell catalog", () => {
  it("contains unique stable spell IDs and valid class lists", () => {
    const ids = DND5E_2014_SPELLS.map((spell) => spell.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(DND5E_2014_SPELLS.length).toBeGreaterThanOrEqual(15);
    for (const spell of DND5E_2014_SPELLS) {
      expect(spell.classes.length).toBeGreaterThan(0);
      expect(spell.rangeFeet).toBeGreaterThanOrEqual(0);
      expect(spell.effects.length).toBeGreaterThan(0);
    }
  });

  it("filters spells by the character class", () => {
    expect(getDnd5e2014SpellsForClass("Cleric").map((spell) => spell.id)).toContain("cure-wounds");
    expect(getDnd5e2014SpellsForClass("Cleric").map((spell) => spell.id)).not.toContain("fire-bolt");
    expect(getDnd5e2014SpellsForClass("Unknown class")).toEqual([]);
  });

  it("resolves upcast damage and healing at the selected slot level", () => {
    const burningHands = getDnd5e2014Spell("burning-hands");
    const cureWounds = getDnd5e2014Spell("cure-wounds");
    expect(burningHands).not.toBeNull();
    expect(cureWounds).not.toBeNull();
    expect(resolveDnd5e2014Spell(burningHands!, 3).effects[0]).toMatchObject({ kind: "damage", dice: "5d6" });
    expect(resolveDnd5e2014Spell(cureWounds!, 2).effects[0]).toMatchObject({ kind: "healing", dice: "2d8" });
    expect(() => resolveDnd5e2014Spell(burningHands!, 0)).toThrow();
  });
});
