import { describe, expect, it } from "vitest";
import { getDnd5e2014AttacksPerAction } from "@/lib/game-engine/dnd5e2014/initial-combat-profile";
import { parsePlayerCharacterCombatantRequest, parsePlayerCombatProfile } from "@/lib/game-engine/player-character-adapter";

const character = {
  id: "character-1",
  campaign_id: "campaign-1",
  name: "Arin",
  class_name: "Fighter",
  level: 5,
  abilities: { str: 16, dex: 14, con: 14, int: 10, wis: 12, cha: 8 },
};
const options = { id: "server-creature-id", campaignId: "campaign-1", mapWidth: 20, mapHeight: 15 };
const body = () => ({
  characterId: "character-1",
  positionX: 4,
  positionY: 7,
  initiative: 2,
  initiativeOrder: 1,
  combatProfile: {
    armorClass: 16, maxHitPoints: 38, hitPoints: 31, temporaryHitPoints: 4,
    speed: 30, size: "medium", savingThrowProficiencies: ["str", "con"],
    skillProficiencies: ["athletics", "perception"],
  },
});

describe("D&D 5e (2014) Extra Attack progression", () => {
  it("calculates Fighter progression", () => {
    expect(getDnd5e2014AttacksPerAction("Fighter", 4)).toBe(1);
    expect(getDnd5e2014AttacksPerAction("Fighter", 5)).toBe(2);
    expect(getDnd5e2014AttacksPerAction("Fighter", 11)).toBe(3);
    expect(getDnd5e2014AttacksPerAction("Fighter", 20)).toBe(4);
  });

  it("calculates Extra Attack for Barbarian, Monk, Paladin and Ranger", () => {
    for (const className of ["Barbarian", "Monk", "Paladin", "Ranger"]) {
      expect(getDnd5e2014AttacksPerAction(className, 4)).toBe(1);
      expect(getDnd5e2014AttacksPerAction(className, 5)).toBe(2);
    }
  });

  it("does not grant standard Extra Attack to other classes", () => {
    for (const className of [
      "Bard", "Cleric", "Druid", "Rogue",
      "Sorcerer", "Warlock", "Wizard",
    ]) {
      expect(getDnd5e2014AttacksPerAction(className, 20)).toBe(1);
    }
  });

  it("supports the Russian Fighter alias", () => {
    expect(getDnd5e2014AttacksPerAction("Воин", 5)).toBe(2);
  });

  it("rejects unsupported classes and invalid levels", () => {
    expect(() => getDnd5e2014AttacksPerAction("Unknown", 5)).toThrow();
    expect(() => getDnd5e2014AttacksPerAction("Fighter", 0)).toThrow();
    expect(() => getDnd5e2014AttacksPerAction("Fighter", 21)).toThrow();
  });
});
describe("parsePlayerCharacterCombatantRequest", () => {
  it("uses the canonical class and level instead of a supplied attack profile", () => {
    const base = body();
    const input = {
      ...base,
      combatProfile: {
        ...base.combatProfile,
        attackProfile: { attacksPerAction: 8 },
      },
    };

    const result = parsePlayerCharacterCombatantRequest(input, character, options);
    expect(result.statBlock.attackProfile?.attacksPerAction).toBe(2);
  });
  it("maps generator identity and abilities into a canonical Creature", () => {
    const result = parsePlayerCharacterCombatantRequest(body(), character, options);
    expect(result.entityType).toBe("player");
    expect(result.characterId).toBe(character.id);
    expect(result.statBlock.id).toBe(options.id);
    expect(result.statBlock.name).toBe("Arin");
    expect(result.statBlock.abilities).toEqual(character.abilities);
    expect(result.statBlock.level).toBe(5);
    expect(result.statBlock.proficiencyBonus).toBe(3);
    expect(result.statBlock.hitPoints).toBe(31);
    expect(result.statBlock.temporaryHitPoints).toBe(4);
  });

  it("stores spellcasting configuration and restores slots when creating a session combatant", () => {
    const base = body();
    const input = {
      ...base,
      combatProfile: {
        ...base.combatProfile,
        spellcasting: {
          profile: { ability: "wis", knownSpellIds: ["cure-wounds"], preparedSpellIds: ["cure-wounds"] },
          slots: { current: { 1: 1 }, maximum: { 1: 2 } },
          focusItemId: "focus-1",
        },
      },
    };
    const result = parsePlayerCharacterCombatantRequest(input, character, options);
    expect(result.resources.spellcasting).toMatchObject({ ability: "wis", knownSpellIds: ["cure-wounds"] });
    expect(result.resources.spell_slots).toEqual({ current: { 1: 2 }, maximum: { 1: 2 } });
    expect(result.resources.spell_focus_item_id).toBe("focus-1");
  });

  it("requires explicit combat stats instead of inventing AC or HP", () => {
    const input = body();
    delete (input as { combatProfile?: unknown }).combatProfile;
    expect(() => parsePlayerCharacterCombatantRequest(input, character, options)).toThrow(/combatProfile обязателен/);
  });

  it("rejects characters from another campaign", () => {
    expect(() => parsePlayerCharacterCombatantRequest(body(), { ...character, campaign_id: "other" }, options))
      .toThrow(/не принадлежит этой кампании/);
  });

  it("rejects invalid level, ability scores, map positions and combat profile values", () => {
    expect(() => parsePlayerCharacterCombatantRequest(body(), { ...character, level: 21 }, options)).toThrow(/level/);
    expect(() => parsePlayerCharacterCombatantRequest(body(), { ...character, abilities: { ...character.abilities, dex: 31 } }, options)).toThrow(/abilities.dex/);
    expect(() => parsePlayerCharacterCombatantRequest({ ...body(), positionX: 20 }, character, options)).toThrow(/positionX/);
    const invalid = body(); invalid.combatProfile.armorClass = 31;
    expect(() => parsePlayerCharacterCombatantRequest(invalid, character, options)).toThrow(/Armor Class/);
  });
});


describe("parsePlayerCombatProfile", () => {
  it("normalizes missing current HP and temporary HP for persistent storage", () => {
    const parsed = parsePlayerCombatProfile({
      armorClass: 15, maxHitPoints: 28, speed: 30, size: "medium",
      savingThrowProficiencies: ["dex"], skillProficiencies: ["stealth"],
    });
    expect(parsed.hitPoints).toBe(28);
    expect(parsed.temporaryHitPoints).toBe(0);
  });

  it("ignores legacy ammunition counters and preserves the fighting style", () => {
    const parsed = parsePlayerCombatProfile({
      armorClass: 15, maxHitPoints: 28, speed: 30, size: "medium",
      savingThrowProficiencies: [], skillProficiencies: [],
      ammunition: { arrows: -1, bolts: 999 }, twoWeaponFightingStyle: true,
    });
    expect("ammunition" in parsed).toBe(false);
    expect(parsed.twoWeaponFightingStyle).toBe(true);
  });

  it("validates spell lists, preparation, slots and focus selection", () => {
    const parsed = parsePlayerCombatProfile({
      armorClass: 15, maxHitPoints: 28, speed: 30, size: "medium",
      savingThrowProficiencies: [], skillProficiencies: [],
      spellcasting: {
        profile: { ability: "int", knownSpellIds: ["fire-bolt", "cure-wounds"], preparedSpellIds: ["cure-wounds"], requiresPreparation: true },
        slots: { current: { 1: 2 }, maximum: { 1: 2 } },
        focusItemId: "arcane-focus-1",
      },
    });
    expect(parsed.spellcasting?.profile.knownSpellIds).toEqual(["fire-bolt", "cure-wounds"]);
    expect(parsed.spellcasting?.slots.current[1]).toBe(2);
    expect(parsed.spellcasting?.focusItemId).toBe("arcane-focus-1");
    expect(() => parsePlayerCombatProfile({
      armorClass: 15, maxHitPoints: 28, speed: 30, size: "medium",
      savingThrowProficiencies: [], skillProficiencies: [],
      spellcasting: { profile: { ability: "int", knownSpellIds: ["unknown-spell"], preparedSpellIds: [] }, slots: { current: {}, maximum: {} } },
    })).toThrow(/неизвестное заклинание/);
    expect(() => parsePlayerCombatProfile({
      armorClass: 15, maxHitPoints: 28, speed: 30, size: "medium",
      savingThrowProficiencies: [], skillProficiencies: [],
      spellcasting: { profile: { ability: "int", knownSpellIds: ["fire-bolt"], preparedSpellIds: ["cure-wounds"] }, slots: { current: {}, maximum: {} } },
    })).toThrow(/Подготовить можно только известные/);
  });

  it("rejects current HP above maximum and unsupported proficiencies", () => {
    expect(() => parsePlayerCombatProfile({
      armorClass: 15, maxHitPoints: 28, hitPoints: 29, speed: 30, size: "medium",
      savingThrowProficiencies: [], skillProficiencies: [],
    })).toThrow(/hitPoints/);
    expect(() => parsePlayerCombatProfile({
      armorClass: 15, maxHitPoints: 28, speed: 30, size: "medium",
      savingThrowProficiencies: ["luck"], skillProficiencies: [],
    })).toThrow(/savingThrowProficiencies/);
  });
});
