import { describe, expect, it } from "vitest";
import { createCreature } from "../../lib/game-engine/creature";
import { createCombatSession } from "../../lib/game-engine/game-loop";
import type { DamageTraits } from "../../lib/game-engine/effects/damage";
import { castSpellInSession } from "../../lib/game-engine/spell-session";
import { createSpellSlotState, type SpellDefinition, type SpellcastingProfile } from "../../lib/game-engine/spellcasting";

const makeCreature = (id: string, dex: number, hitPoints = 30) => createCreature({
  id, name: id, level: 5,
  abilities: { str: 10, dex, con: 14, int: 16, wis: 12, cha: 10 },
  armorClass: 12, maxHitPoints: 30, hitPoints,
});
const fixed = (value: number) => () => value;
const profile: SpellcastingProfile = { ability: "int", knownSpellIds: ["test-bolt"], preparedSpellIds: ["test-bolt"] };
const spell: SpellDefinition = {
  id: "test-bolt", name: "Test Bolt", level: 1, castingTime: "action", targeting: "automatic",
  effects: [{ kind: "damage", dice: "2d6", damageType: "fire" }],
};

describe("spell integration in combat session", () => {
  const setup = (targetTraits: DamageTraits = {}) => createCombatSession(
    { width: 8, height: 8 },
    [
      { creature: makeCreature("mage", 16), position: { x: 1, y: 1 } },
      { creature: makeCreature("target", 10), position: { x: 2, y: 1 }, damageTraits: targetTraits },
    ],
    fixed(0.99),
  );

  it.each(["monster", "npc"] as const)(
    "does not apply player death saves when a %s reaches 0 HP",
    (entityType) => {
      const session = createCombatSession(
        { width: 8, height: 8 },
        [
          { creature: makeCreature("mage", 16), position: { x: 1, y: 1 } },
          {
            creature: makeCreature("target", 10, 2),
            entityType,
            position: { x: 2, y: 1 },
          },
        ],
        fixed(0.99),
      );

      const lethalSpell: SpellDefinition = {
        ...spell,
        id: "non-player-lethal",
        effects: [{ kind: "damage", dice: "10d6", damageType: "fire" }],
      };

      const result = castSpellInSession(
        session,
        ["target"],
        lethalSpell,
        {
          ...profile,
          knownSpellIds: [...profile.knownSpellIds, "non-player-lethal"],
          preparedSpellIds: [...profile.preparedSpellIds, "non-player-lethal"],
        },
        createSpellSlotState({ 1: 1 }),
        60,
        null,
        1,
        fixed(0.99),
      );

      expect(result.ok).toBe(true);
      if (!result.ok) return;

      expect(result.session.combatants.target.creature.hitPoints).toBe(0);
      expect(result.session.combatants.target.creature.conditions).not.toContain("unconscious");
      expect(result.session.deathSaves?.target).toBeUndefined();
      expect(result.session.eventLog.some((event) => event.type === "unconscious" && event.targetId === "target")).toBe(false);
      expect(result.session.eventLog.some((event) => event.type === "death" && event.targetId === "target")).toBe(false);
    },
  );

  it.each(["monster", "npc"] as const)(
    "does not allow ordinary healing of a defeated %s",
    (entityType) => {
      const session = createCombatSession(
        { width: 8, height: 8 },
        [
          { creature: makeCreature("mage", 16), position: { x: 1, y: 1 } },
          {
            creature: makeCreature("target", 10, 0),
            entityType,
            position: { x: 2, y: 1 },
          },
        ],
        fixed(0.99),
      );

      const healingSpell: SpellDefinition = {
        ...spell,
        id: "ordinary-healing",
        effects: [{ kind: "healing", dice: "1d4" }],
      };

      const result = castSpellInSession(
        session,
        ["target"],
        healingSpell,
        {
          ...profile,
          knownSpellIds: [...profile.knownSpellIds, "ordinary-healing"],
          preparedSpellIds: [...profile.preparedSpellIds, "ordinary-healing"],
        },
        createSpellSlotState({ 1: 1 }),
        60,
        null,
        1,
        fixed(0.99),
      );

      expect(result.ok).toBe(false);
      expect(result.session.combatants.target.creature.hitPoints).toBe(0);
      expect(result.session.turnResources.actionUsed).toBe(false);
    },
  );

  it.each(["monster", "npc"] as const)(
    "does not let a later healing effect revive a defeated %s",
    (entityType) => {
      const session = createCombatSession(
        { width: 8, height: 8 },
        [
          { creature: makeCreature("mage", 16), position: { x: 1, y: 1 } },
          {
            creature: makeCreature("target", 10, 2),
            entityType,
            position: { x: 2, y: 1 },
          },
        ],
        fixed(0.99),
      );

      const lethalThenHealing: SpellDefinition = {
        ...spell,
        id: "non-player-lethal-then-healing",
        effects: [
          { kind: "damage", dice: "10d6", damageType: "fire" },
          { kind: "healing", dice: "1d4" },
        ],
      };

      const result = castSpellInSession(
        session,
        ["target"],
        lethalThenHealing,
        {
          ...profile,
          knownSpellIds: [...profile.knownSpellIds, "non-player-lethal-then-healing"],
          preparedSpellIds: [...profile.preparedSpellIds, "non-player-lethal-then-healing"],
        },
        createSpellSlotState({ 1: 1 }),
        60,
        null,
        1,
        fixed(0.99),
      );

      expect(result.ok).toBe(true);
      if (!result.ok) return;

      expect(result.session.combatants.target.creature.hitPoints).toBe(0);
      expect(result.session.deathSaves?.target).toBeUndefined();
      expect(result.session.eventLog.some((event) => event.type === "healing" && event.targetId === "target")).toBe(false);
    },
  );

  it("casts a spell, spends a slot/action, and applies target resistance", () => {
    const result = castSpellInSession(
      setup({ resistance: ["fire"] }), ["target"], spell, profile,
      createSpellSlotState({ 1: 2 }), 60, null, 1, fixed(0.99),
    );
    expect(result.ok).toBe(true);
    if (!result.ok || !result.cast) return;
    expect(result.session.combatants.target.creature.hitPoints).toBe(24);
    expect(result.slotState?.current[1]).toBe(1);
    expect(result.session.turnResources.actionUsed).toBe(true);
  });

  it("rejects out-of-range targets without spending resources", () => {
    const session = createCombatSession(
      { width: 10, height: 10 },
      [
        { creature: makeCreature("mage", 16), position: { x: 0, y: 0 } },
        { creature: makeCreature("target", 10), position: { x: 8, y: 8 } },
      ],
      fixed(0.99),
    );
    const result = castSpellInSession(session, ["target"], spell, profile, createSpellSlotState({ 1: 1 }), 30);
    expect(result.ok).toBe(false);
    expect(result.session.turnResources.actionUsed).toBe(false);
    expect(result.session.combatants.target.creature.hitPoints).toBe(30);
  });

  it("rejects a target behind blocked terrain", () => {
    const session = createCombatSession(
      { width: 5, height: 5, terrain: { "2,1": "blocked" } },
      [
        { creature: makeCreature("mage", 16), position: { x: 1, y: 1 } },
        { creature: makeCreature("target", 10), position: { x: 3, y: 1 } },
      ],
      fixed(0.99),
    );
    const result = castSpellInSession(session, ["target"], spell, profile, createSpellSlotState({ 1: 1 }), 60);
    expect(result.ok).toBe(false);
    expect(result.session.turnResources.actionUsed).toBe(false);
  });

  it("does not revive a creature killed by massive spell damage", () => {
    const session = createCombatSession(
      { width: 8, height: 8 },
      [
        { creature: makeCreature("mage", 16), position: { x: 1, y: 1 } },
        { creature: makeCreature("target", 10, 2), position: { x: 2, y: 1 } },
      ],
      fixed(0.99),
    );

    const lethalSpell: SpellDefinition = {
      ...spell,
      id: "lethal-then-healing",
      name: "Lethal Then Healing",
      effects: [
        { kind: "damage", dice: "10d6", damageType: "fire" },
        { kind: "healing", dice: "1d4" },
      ],
    };

    const result = castSpellInSession(
      session,
      ["target"],
      lethalSpell,
      {
        ...profile,
        knownSpellIds: [...profile.knownSpellIds, "lethal-then-healing"],
        preparedSpellIds: [...profile.preparedSpellIds, "lethal-then-healing"],
      },
      createSpellSlotState({ 1: 1 }),
      60,
      null,
      1,
      fixed(0.99),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.session.combatants.target.creature.hitPoints).toBe(0);
    expect(result.session.combatants.target.creature.conditions).toContain("unconscious");
    expect(result.session.deathSaves?.target?.status).toBe("dead");
  });
  it("recovers a creature when a spell damages it to 0 HP and then heals it", () => {
    const session = createCombatSession(
      { width: 8, height: 8 },
      [
        { creature: makeCreature("mage", 16), position: { x: 1, y: 1 } },
        { creature: makeCreature("target", 10, 2), position: { x: 2, y: 1 } },
      ],
      fixed(0.99),
    );

    const damageThenHealing: SpellDefinition = {
      ...spell,
      id: "damage-then-healing",
      name: "Damage Then Healing",
      effects: [
        { kind: "damage", dice: "2d6", damageType: "fire" },
        { kind: "healing", dice: "1d4" },
      ],
    };

    const result = castSpellInSession(
      session,
      ["target"],
      damageThenHealing,
      {
        ...profile,
        knownSpellIds: [...profile.knownSpellIds, "damage-then-healing"],
        preparedSpellIds: [...profile.preparedSpellIds, "damage-then-healing"],
      },
      createSpellSlotState({ 1: 1 }),
      60,
      null,
      1,
      fixed(0.99),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const target = result.session.combatants.target.creature;
    expect(target.hitPoints).toBe(4);
    expect(target.conditions).not.toContain("unconscious");
    expect(result.session.deathSaves?.target).toEqual({
      successes: 0,
      failures: 0,
      status: "active",
    });
  });
  it("checks concentration separately for each damage effect", () => {
    const session = setup();
    const concentratedSession = {
      ...session,
      concentrationBy: {
        target: {
          spellId: "maintained-spell",
          spellName: "Maintained Spell",
          startedByCreatureId: "target",
        },
      },
    };
    const multiHitSpell: SpellDefinition = {
      ...spell,
      id: "two-hits",
      name: "Two Hits",
      effects: [
        { kind: "damage", dice: "2d6", damageType: "fire" },
        { kind: "damage", dice: "1d6", damageType: "cold" },
      ],
    };

    const result = castSpellInSession(
      concentratedSession,
      ["target"],
      multiHitSpell,
      {
        ...profile,
        knownSpellIds: [...profile.knownSpellIds, "two-hits"],
        preparedSpellIds: [...profile.preparedSpellIds, "two-hits"],
      },
      createSpellSlotState({ 1: 1 }),
      60,
      null,
      1,
      fixed(0.99),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.concentrationChecks).toHaveLength(2);
    expect(result.concentrationChecks?.map((check) => check.dc)).toEqual([10, 10]);
    expect(result.session.concentrationBy?.target?.spellId).toBe("maintained-spell");
  });

  it("persists the final concentration state when the caster damages itself", () => {
    const session = setup();
    const selfTargetSpell: SpellDefinition = {
      ...spell,
      id: "self-concentration-test",
      name: "Self Concentration Test",
      concentration: true,
      effects: [{ kind: "damage", dice: "2d6", damageType: "fire" }],
    };

    const result = castSpellInSession(
      session,
      ["mage"],
      selfTargetSpell,
      {
        ...profile,
        knownSpellIds: [...profile.knownSpellIds, "self-concentration-test"],
        preparedSpellIds: [...profile.preparedSpellIds, "self-concentration-test"],
      },
      createSpellSlotState({ 1: 1 }),
      60,
      null,
      1,
      fixed(0),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    // The cast initially establishes concentration, but self-inflicted damage
    // causes a failed Constitution save and breaks it during session resolution.
    expect(result.concentration?.spellId).toBe("self-concentration-test");
    expect(result.concentrationChecks).toHaveLength(1);
    expect(result.concentrationChecks?.[0].maintained).toBe(false);
    expect(result.session.concentrationBy?.mage).toBeNull();
  });
});