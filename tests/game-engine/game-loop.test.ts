import { describe, expect, it } from "vitest";
import { createCreature } from "../../lib/game-engine/creature";
import {
  attackWithWeapon,
  createCombatSession,
  endActiveTurn,
  getActiveCombatant,
  moveActiveCombatant,
  stabilizeCombatant,
} from "../../lib/game-engine/game-loop";

const creature = (id: string, dex: number, hp = 20) => createCreature({
  id,
  name: id,
  level: 1,
  abilities: { str: 16, dex, con: 12, int: 10, wis: 10, cha: 10 },
  armorClass: 12,
  maxHitPoints: 20,
  hitPoints: hp,
  speed: 30,
});

const constant = (value: number) => () => value;

describe("game loop orchestration", () => {
  it("creates initiative and resources for the first combatant", () => {
    const session = createCombatSession(
      { width: 8, height: 8 },
      [
        { creature: creature("hero", 16), position: { x: 1, y: 1 } },
        { creature: creature("orc", 10), position: { x: 5, y: 5 } },
      ],
      constant(0.9),
    );
    expect(getActiveCombatant(session).creature.id).toBe("hero");
    expect(session.turnResources.creatureId).toBe("hero");
    expect(session.turnResources.movementRemaining).toBe(30);
  });

  it("moves only the active creature and spends movement", () => {
    const session = createCombatSession(
      { width: 8, height: 8 },
      [
        { creature: creature("hero", 16), position: { x: 1, y: 1 } },
        { creature: creature("orc", 10), position: { x: 5, y: 5 } },
      ],
      constant(0.9),
    );
    const moved = moveActiveCombatant(session, [{ x: 1, y: 1 }, { x: 2, y: 1 }, { x: 3, y: 1 }]);
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    expect(moved.session.combatants.hero.position).toEqual({ x: 3, y: 1 });
    expect(moved.session.turnResources.movementRemaining).toBe(20);
  });

  it("rejects movement through another combatant", () => {
    const session = createCombatSession(
      { width: 8, height: 8 },
      [
        { creature: creature("hero", 16), position: { x: 1, y: 1 } },
        { creature: creature("orc", 10), position: { x: 2, y: 1 } },
      ],
      constant(0.9),
    );
    const result = moveActiveCombatant(session, [{ x: 1, y: 1 }, { x: 2, y: 1 }]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("movement_occupied");
  });

  it("resolves an attack, applies target defenses and consumes the action", () => {
    const session = createCombatSession(
      { width: 8, height: 8 },
      [
        { creature: creature("hero", 16), position: { x: 1, y: 1 } },
        { creature: creature("orc", 10), position: { x: 2, y: 1 }, damageTraits: { resistance: ["slashing"] } },
      ],
      constant(0.9),
    );
    const result = attackWithWeapon(
      session,
      "orc",
      { name: "sword", damageDice: "1d8", damageType: "slashing" },
      { proficient: true },
      constant(0.99),
    );
    expect(result.ok).toBe(true);
    if (!result.ok || !result.attack) return;
    expect(result.attack.hit).toBe(true);
    expect(result.session.turnResources.actionUsed).toBe(true);
    expect(result.session.combatants.orc.creature.hitPoints).toBeLessThan(20);
  });

  it("advances initiative and refreshes the next creature's turn resources", () => {
    const session = createCombatSession(
      { width: 8, height: 8 },
      [
        { creature: creature("hero", 16), position: { x: 1, y: 1 } },
        { creature: creature("orc", 10), position: { x: 5, y: 5 } },
      ],
      constant(0.9),
    );
    const next = endActiveTurn(session);
    expect(getActiveCombatant(next).creature.id).toBe("orc");
    expect(next.turnResources.creatureId).toBe("orc");
    expect(next.turnResources.actionUsed).toBe(false);
  });

  it("does not apply player death saves or stabilization to a defeated monster", () => {
    const session = createCombatSession(
      { width: 8, height: 8 },
      [
        { creature: creature("hero", 16), position: { x: 1, y: 1 } },
        {
          creature: creature("orc", 10, 1),
          entityType: "monster",
          position: { x: 2, y: 1 },
        },
      ],
      constant(0.9),
    );

    expect(session.deathSaves.orc).toBeUndefined();

    const attacked = attackWithWeapon(
      session,
      "orc",
      { name: "sword", damageDice: "1d8", damageType: "slashing" },
      { proficient: true },
      constant(0.99),
    );

    expect(attacked.ok).toBe(true);
    if (!attacked.ok) return;

    expect(attacked.session.combatants.orc.creature.hitPoints).toBe(0);
    expect(attacked.session.combatants.orc.creature.conditions).not.toContain("unconscious");
    expect(attacked.session.deathSaves.orc).toBeUndefined();
    expect(attacked.session.eventLog.some((event) =>
      event.targetId === "orc" &&
      ["unconscious", "death", "death_save"].includes(event.type),
    )).toBe(false);

    const stabilized = stabilizeCombatant(attacked.session, "orc");
    expect(stabilized.ok).toBe(false);
    if (!stabilized.ok) {
      expect(stabilized.reason).toBe("target_does_not_use_death_saves");
    }

    const next = endActiveTurn(attacked.session, constant(0.99));
    expect(next.deathSaves.orc).toBeUndefined();
    expect(next.eventLog.some((event) =>
      event.type === "death_save" && event.targetId === "orc",
    )).toBe(false);
  });
});
