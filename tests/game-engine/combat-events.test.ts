import { describe, expect, it } from "vitest";
import { appendCombatEvents, type CombatEventInput } from "../../lib/game-engine/combat-events";
import { createCreature } from "../../lib/game-engine/creature";
import { attackWithWeapon, createCombatSession, moveActiveCombatant } from "../../lib/game-engine/game-loop";

const event = (message: string): CombatEventInput => ({
  type: "movement", round: 1, turnIndex: 0, message,
});
const creature = (id: string, dex: number, hp = 20) => createCreature({
  id, name: id, level: 1,
  abilities: { str: 16, dex, con: 12, int: 10, wis: 10, cha: 10 },
  armorClass: 10, maxHitPoints: 20, hitPoints: hp, speed: 30,
});
const constant = (value: number) => () => value;

describe("combat event journal", () => {
  it("appends monotonically numbered events without mutating the old log", () => {
    const first = appendCombatEvents([], [event("first")]);
    const second = appendCombatEvents(first, [event("second"), event("third")]);
    expect(first.map((item) => item.id)).toEqual([1]);
    expect(second.map((item) => item.id)).toEqual([1, 2, 3]);
    expect(second.map((item) => item.message)).toEqual(["first", "second", "third"]);
  });

  it("records combat start and movement", () => {
    const session = createCombatSession({ width: 8, height: 8 }, [
      { creature: creature("hero", 16), position: { x: 1, y: 1 } },
      { creature: creature("orc", 10), position: { x: 5, y: 5 } },
    ], constant(0.9));
    expect(session.eventLog[0].type).toBe("combat_started");
    const moved = moveActiveCombatant(session, [{ x: 1, y: 1 }, { x: 2, y: 1 }]);
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    expect(moved.session.eventLog.at(-1)?.type).toBe("movement");
    expect(moved.session.eventLog.at(-1)?.actorId).toBe("hero");
  });

  it("records attack outcomes and applied damage", () => {
    const session = createCombatSession({ width: 8, height: 8 }, [
      { creature: creature("hero", 16), position: { x: 1, y: 1 } },
      { creature: creature("orc", 10), position: { x: 2, y: 1 } },
    ], constant(0.9));
    const result = attackWithWeapon(session, "orc", { name: "sword", damageDice: "1d8", damageType: "slashing" }, { proficient: true }, constant(0.99));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.session.eventLog.some((item) => item.type === "attack" && item.actorId === "hero")).toBe(true);
    expect(result.session.eventLog.some((item) => item.type === "damage" && item.targetId === "orc")).toBe(true);
  });
  it("records damage received against a creature already at 0 HP", () => {
    const session = createCombatSession({ width: 8, height: 8 }, [
      { creature: creature("hero", 16), position: { x: 1, y: 1 } },
      { creature: creature("orc", 10, 0), position: { x: 2, y: 1 } },
    ], constant(0.9));

    const result = attackWithWeapon(
      session, "orc",
      { name: "sword", damageDice: "1d8", damageType: "slashing" },
      { proficient: true },
      constant(0.99),
    );

    expect(result.ok).toBe(true);
    if (!result.ok || !result.attack) return;

    expect(result.attack.damageApplied).toBe(0);
    expect(result.attack.damageReceived).toBeGreaterThan(0);

    const damageEvent = result.session.eventLog.find(
      (item) => item.type === "damage" && item.targetId === "orc",
    );
    expect(damageEvent).toBeDefined();
    expect(damageEvent?.data).toMatchObject({
      amount: 0,
      received: result.attack.damageReceived,
    });
    expect(result.session.deathSaves.orc.failures).toBe(2);
  });
});
