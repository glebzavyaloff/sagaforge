import { describe, expect, it } from "vitest";
import { addCondition, createCreature } from "../../lib/game-engine/creature";
import {
  startCreatureTurn,
  spendAction,
  spendBonusAction,
  spendReaction,
  spendMovement,
} from "../../lib/game-engine/action-economy";
import type { BattleMap } from "../../lib/game-engine/movement";

const hero = () => createCreature({
  id: "hero",
  name: "Hero",
  level: 5,
  abilities: { str: 16, dex: 14, con: 14, int: 10, wis: 12, cha: 10 },
  armorClass: 16,
  maxHitPoints: 40,
  speed: 30,
});

const map: BattleMap = { width: 8, height: 8 };

describe("turn action economy", () => {
  it("refreshes action, bonus action, reaction and movement at turn start", () => {
    expect(startCreatureTurn(hero())).toEqual({
      creatureId: "hero",
      actionUsed: false,
      bonusActionUsed: false,
      reactionUsed: false,
      movementRemaining: 30,
      dashCount: 0,
    });
  });

  it("allows only one action per turn", () => {
    const creature = hero();
    const first = spendAction(startCreatureTurn(creature), creature, "attack");
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(spendAction(first.resources, creature, "dodge")).toMatchObject({ ok: false, reason: "action_already_used" });
  });

  it("adds speed when taking the Dash action", () => {
    const creature = hero();
    const result = spendAction(startCreatureTurn(creature), creature, "dash");
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.resources.movementRemaining).toBe(60);
      expect(result.resources.dashCount).toBe(1);
    }
  });

  it("allows an action Dash and a bonus-action Dash in the same turn", () => {
    const creature = hero();
    const actionDash = spendAction(startCreatureTurn(creature), creature, "dash");
    expect(actionDash.ok).toBe(true);
    if (!actionDash.ok) return;

    const bonusDash = spendBonusAction(actionDash.resources, creature, "dash");
    expect(bonusDash.ok).toBe(true);
    if (bonusDash.ok) {
      expect(bonusDash.resources.movementRemaining).toBe(creature.speed * 3);
      expect(bonusDash.resources.dashCount).toBe(2);
    }
  });

  it("adds one speed allowance for a bonus-action Dash", () => {
    const creature = hero();
    const resources = startCreatureTurn(creature);
    const result = spendBonusAction(resources, creature, "dash");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.resources.movementRemaining).toBe(creature.speed * 2);
    expect(result.resources.bonusActionUsed).toBe(true);
    expect(result.resources.dashCount).toBe(1);
  });

  it("tracks bonus action and reaction independently", () => {
    const creature = hero();
    const resources = startCreatureTurn(creature);
    const bonus = spendBonusAction(resources, creature, "class_feature");
    expect(bonus.ok).toBe(true);
    if (!bonus.ok) return;
    expect(spendBonusAction(bonus.resources, creature, "offhand_attack")).toMatchObject({ ok: false, reason: "bonus_action_already_used" });
    const reaction = spendReaction(bonus.resources, creature);
    expect(reaction.ok).toBe(true);
    if (reaction.ok) expect(spendReaction(reaction.resources, creature)).toMatchObject({ ok: false, reason: "reaction_already_used" });
  });

  it("deducts movement along a legal path", () => {
    const creature = hero();
    const result = spendMovement(startCreatureTurn(creature), creature, [{ x: 1, y: 1 }, { x: 2, y: 1 }, { x: 3, y: 1 }], map);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.resources.movementRemaining).toBe(20);
  });

  it("prevents movement while grappled", () => {
    const creature = addCondition(hero(), "grappled");
    const resources = startCreatureTurn(creature);
    expect(resources.movementRemaining).toBe(0);
    expect(spendMovement(resources, creature, [{ x: 1, y: 1 }, { x: 2, y: 1 }], map)).toMatchObject({ ok: false, reason: "movement_not_available" });
  });

  it("does not restore movement with Dash while grappled", () => {
    const creature = addCondition(hero(), "grappled");
    const result = spendAction(startCreatureTurn(creature), creature, "dash");
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.resources.movementRemaining).toBe(0);
  });

  it("prevents actions while incapacitated", () => {
    const creature = addCondition(hero(), "stunned");
    const resources = startCreatureTurn(creature);
    expect(spendAction(resources, creature, "attack")).toMatchObject({ ok: false, reason: "incapacitated" });
    expect(spendReaction(resources, creature)).toMatchObject({ ok: false, reason: "incapacitated" });
  });
});
