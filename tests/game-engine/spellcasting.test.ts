import { describe, expect, it } from "vitest";
import { createCreature, type Creature } from "../../lib/game-engine/creature";
import { startCreatureTurn } from "../../lib/game-engine/action-economy";
import {
  castSpell,
  checkConcentration,
  createSpellSlotState,
  getSpellSaveDC,
  type SpellDefinition,
  type SpellcastingProfile,
} from "../../lib/game-engine/spellcasting";

const makeCreature = (id: string, overrides: Partial<Parameters<typeof createCreature>[0]> = {}): Creature => createCreature({
  id,
  name: id,
  level: 5,
  abilities: { str: 10, dex: 14, con: 14, int: 16, wis: 12, cha: 10 },
  armorClass: 15,
  maxHitPoints: 30,
  ...overrides,
});

const profile: SpellcastingProfile = {
  ability: "int",
  knownSpellIds: ["arc-bolt", "mend"],
  preparedSpellIds: ["arc-bolt", "mend"],
};

const arcBolt: SpellDefinition = {
  id: "arc-bolt",
  name: "Arc Bolt",
  level: 1,
  castingTime: "action",
  targeting: "spell_attack",
  effects: [{ kind: "damage", dice: "2d6", damageType: "force" }],
};

const fixed = (...values: number[]) => {
  let index = 0;
  return () => values[index++] ?? 0;
};

describe("spellcasting", () => {
  it("calculates spell save DC using ability modifier and proficiency", () => {
    const caster = makeCreature("wizard");
    expect(getSpellSaveDC(caster, profile)).toBe(14);
  });

  it("spends a spell slot and an action when a spell attack hits", () => {
    const caster = makeCreature("wizard");
    const target = makeCreature("goblin", { armorClass: 10, maxHitPoints: 20 });
    const result = castSpell(
      caster,
      [target],
      arcBolt,
      profile,
      createSpellSlotState({ 1: 2 }),
      startCreatureTurn(caster),
      null,
      1,
      fixed(0.95, 0.2, 0.2, 0.2, 0.2),
    );
    expect(result.targets[0].hit).toBe(true);
    expect(result.targets[0].damageApplied).toBe(8);
    expect(result.targets[0].damageRolls[0]).toMatchObject({ notation: "2d6", total: 8, effectiveTotal: 8, damageApplied: 8 });
    expect(result.slotState.current[1]).toBe(1);
    expect(result.turnResources.actionUsed).toBe(true);
  });

  it("adds the spellcasting ability modifier to healing spells when requested", () => {
    const caster = makeCreature("cleric", { abilities: { str: 10, dex: 10, con: 14, int: 10, wis: 16, cha: 10 } });
    const target = makeCreature("ally", { hitPoints: 10, maxHitPoints: 30 });
    const spell: SpellDefinition = {
      id: "healing-word-test", name: "Healing Word", level: 1, castingTime: "bonus_action", targeting: "automatic",
      effects: [{ kind: "healing", dice: "1d4", addSpellcastingModifier: true }],
    };
    const result = castSpell(
      caster, [target], spell,
      { ability: "wis", knownSpellIds: [spell.id], preparedSpellIds: [spell.id] },
      createSpellSlotState({ 1: 1 }), startCreatureTurn(caster), null, 1, fixed(0.5),
    );
    expect(result.targets[0].healingApplied).toBe(6);
    expect(result.targets[0].healingRolls[0]).toMatchObject({ notation: "1d4", total: 3, modifier: 3, healingApplied: 6 });
    expect(result.turnResources.bonusActionUsed).toBe(true);
  });

  it("does not spend resources when the spell is not prepared", () => {
    const caster = makeCreature("wizard");
    expect(() => castSpell(
      caster,
      [makeCreature("target")],
      arcBolt,
      { ...profile, preparedSpellIds: [] },
      createSpellSlotState({ 1: 1 }),
      startCreatureTurn(caster),
    )).toThrow("Spell is not prepared");
  });

  it("applies half damage on a successful save", () => {
    const caster = makeCreature("wizard");
    const target = makeCreature("target", {
      abilities: { str: 10, dex: 14, con: 30, int: 10, wis: 10, cha: 10 },
      maxHitPoints: 30,
    });
    const spell: SpellDefinition = {
      id: "burst",
      name: "Burst",
      level: 1,
      castingTime: "action",
      targeting: "saving_throw",
      effects: [{ kind: "damage", dice: "2d6", damageType: "fire", savingThrow: { ability: "con", outcome: "half" } }],
    };
    const result = castSpell(
      caster, [target], spell, { ...profile, knownSpellIds: [...profile.knownSpellIds, "burst"], preparedSpellIds: [...profile.preparedSpellIds, "burst"] }, createSpellSlotState({ 1: 1 }), startCreatureTurn(caster), null, 1,
      fixed(0.5, 0.5, 0.5),
    );
    expect(result.targets[0].savingThrows[0].success).toBe(true);
    expect(result.targets[0].damageApplied).toBe(4);
    expect(result.targets[0].damageRolls[0]).toMatchObject({ notation: "2d6", total: 8, effectiveTotal: 4, halved: true });
  });

  it("starts concentration when casting a concentration spell", () => {
    const caster = makeCreature("wizard");
    const spell: SpellDefinition = {
      ...arcBolt,
      concentration: true,
    };
    const result = castSpell(
      caster, [makeCreature("target")], spell, profile, createSpellSlotState({ 1: 1 }), startCreatureTurn(caster), null, 1,
      fixed(0, 0.5, 0.5),
    );
    expect(result.concentration?.spellId).toBe("arc-bolt");
  });

  it("uses the concentration save DC of at least 10", () => {
    const result = checkConcentration(makeCreature("wizard"), 1, fixed(0.5));
    expect(result.dc).toBe(10);
    expect(result.maintained).toBe(true);
  });
});
