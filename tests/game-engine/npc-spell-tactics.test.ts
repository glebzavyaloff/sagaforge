import { describe, expect, it } from "vitest";
import { createCreature } from "../../lib/game-engine/creature";
import { createCombatSession } from "../../lib/game-engine/game-loop";
import { planMonsterTurn } from "../../lib/game-engine/ai/monster-tactics";
import type { MonsterProfile } from "../../lib/game-engine/ai/monster-tactics";

const fixed = (value: number) => () => value;

function makeCreature(id: string, dex: number, hp = 30) {
  return createCreature({
    id,
    name: id,
    level: 5,
    abilities: {
      str: 10,
      dex,
      con: 14,
      int: 16,
      wis: 12,
      cha: 10,
    },
    armorClass: 12,
    maxHitPoints: 30,
    hitPoints: hp,
    speed: 30,
  });
}


function planSpellWithTurnFlags(
  spellId: string,
  flags: {
    bonusActionSpellUsed?: boolean;
    leveledActionSpellUsed?: boolean;
  } = {},
) {
  const session = createCombatSession(
    { width: 12, height: 12 },
    [
      {
        creature: makeCreature("mage", 20),
        entityType: "monster",
        team: "enemy",
        position: { x: 1, y: 1 },
      },
      {
        creature: makeCreature("hero", 10),
        entityType: "player",
        team: "ally",
        position: { x: 3, y: 1 },
      },
    ],
    fixed(0.99),
  );

  const level = spellId === "magic-missile" ? 1 : 0;

  const profile: MonsterProfile = {
    creatureId: "mage",
    faction: "enemy",
    role: "artillery",
    attacks: [],
    spellIds: [spellId],
    spellcasting: {
      ability: "int",
      knownSpellIds: [spellId],
      preparedSpellIds: [spellId],
    },
    spellSlots: {
      current: level === 1 ? { 1: 1 } : {},
      maximum: level === 1 ? { 1: 1 } : {},
    },
    ...flags,
  };

  return planMonsterTurn(session, { profiles: [profile] });
}
describe("NPC spell tactics", () => {
  it("chooses a damaging spell when it is better than an available weapon", () => {
    const session = createCombatSession(
      { width: 12, height: 12 },
      [
        {
          creature: makeCreature("mage", 20),
          entityType: "monster",
          team: "enemy",
          position: { x: 1, y: 1 },
        },
        {
          creature: makeCreature("hero", 10),
          entityType: "player",
          team: "ally",
          position: { x: 3, y: 1 },
        },
      ],
      fixed(0.99),
    );

    const profile: MonsterProfile = {
      creatureId: "mage",
      faction: "enemy",
      role: "artillery",
      attacks: [],
      spellIds: ["fire-bolt"],
      spellcasting: {
        ability: "int",
        knownSpellIds: ["fire-bolt"],
        preparedSpellIds: ["fire-bolt"],
      },
      spellSlots: {
        current: {},
        maximum: {},
      },
    };

    const intent = planMonsterTurn(session, { profiles: [profile] });

    expect(intent.kind).toBe("cast_spell");

    if (intent.kind === "cast_spell") {
      expect(intent.spellId).toBe("fire-bolt");
      expect(intent.targetIds).toEqual(["hero"]);
      expect(intent.slotLevel).toBe(0);
    }
  });

  it("does not select an unavailable leveled spell", () => {
    const session = createCombatSession(
      { width: 12, height: 12 },
      [
        {
          creature: makeCreature("mage", 20),
          entityType: "monster",
          team: "enemy",
          position: { x: 1, y: 1 },
        },
        {
          creature: makeCreature("hero", 10),
          entityType: "player",
          team: "ally",
          position: { x: 3, y: 1 },
        },
      ],
      fixed(0.99),
    );

    const profile: MonsterProfile = {
      creatureId: "mage",
      faction: "enemy",
      role: "artillery",
      attacks: [],
      spellIds: ["magic-missile"],
      spellcasting: {
        ability: "int",
        knownSpellIds: ["magic-missile"],
        preparedSpellIds: ["magic-missile"],
      },
      spellSlots: {
        current: { 1: 0 },
        maximum: { 1: 1 },
      },
    };

    const intent = planMonsterTurn(session, { profiles: [profile] });

    expect(intent.kind).not.toBe("cast_spell");
  });

  it("does not cast a leveled action spell after a bonus-action spell", () => {
    const intent = planSpellWithTurnFlags("magic-missile", {
      bonusActionSpellUsed: true,
    });

    expect(intent.kind).not.toBe("cast_spell");
  });

  it("does not cast a bonus-action spell after a leveled action spell", () => {
    const intent = planSpellWithTurnFlags("healing-word", {
      leveledActionSpellUsed: true,
    });

    expect(intent.kind).not.toBe("cast_spell");
  });

  it("allows an action cantrip after a bonus-action spell", () => {
    const intent = planSpellWithTurnFlags("fire-bolt", {
      bonusActionSpellUsed: true,
    });

    expect(intent.kind).toBe("cast_spell");

    if (intent.kind === "cast_spell") {
      expect(intent.spellId).toBe("fire-bolt");
      expect(intent.slotLevel).toBe(0);
    }
  });});