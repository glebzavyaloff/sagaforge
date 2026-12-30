import { describe, expect, it } from "vitest";
import { createCreature, type CreatureWeapon } from "../../lib/game-engine/creature";
import {
  checkOpportunityAttack,
  createCombatSession,
  endActiveTurn,
  resolveOpportunityAttack,
} from "../../lib/game-engine/game-loop";

const sword = {
  id: "sword", name: "Longsword", damageDice: "1d8", damageType: "slashing" as const,
  proficient: true, reachFeet: 5, rangeFeet: 5, weaponType: "melee" as const,
};
const bow = {
  id: "bow", name: "Longbow", damageDice: "1d8", damageType: "piercing" as const,
  proficient: true, reachFeet: 5, rangeFeet: 150, weaponType: "ranged" as const,
};
const makeCreature = (id: string, dex: number, weapons: CreatureWeapon[] = [sword], hp = 20) => createCreature({
  id, name: id, level: 1,
  abilities: { str: 16, dex, con: 12, int: 10, wis: 10, cha: 10 },
  armorClass: 12, maxHitPoints: 20, hitPoints: hp, speed: 30, weapons,
});
const constant = (value: number) => () => value;
const setup = () => createCombatSession(
  { width: 8, height: 8 },
  [
    { creature: makeCreature("guard", 16), position: { x: 2, y: 2 }, team: "guards" },
    { creature: makeCreature("hero", 10), position: { x: 3, y: 2 }, team: "heroes" },
  ],
  constant(0.9),
);

describe("opportunity attacks and off-turn reactions", () => {
  it("detects leaving melee reach between two grid cells", () => {
    const session = setup();
    expect(checkOpportunityAttack(session, "guard", "hero", { x: 3, y: 2 }, { x: 4, y: 2 })).toEqual({ eligible: true });
  });

  it("does not trigger when the mover stays within reach", () => {
    const session = setup();
    expect(checkOpportunityAttack(session, "guard", "hero", { x: 3, y: 2 }, { x: 3, y: 3 })).toMatchObject({
      eligible: false, reason: "target_not_leaving_reach",
    });
  });

  it("requires known hostile teams and line of sight", () => {
    const session = setup();
    expect(checkOpportunityAttack(session, "guard", "hero", { x: 3, y: 2 }, { x: 4, y: 2 }, { canSeeTarget: false }))
      .toMatchObject({ eligible: false, reason: "cannot_see_target" });
    const unaligned = createCombatSession(
      { width: 8, height: 8 },
      [
        { creature: makeCreature("guard", 16), position: { x: 2, y: 2 } },
        { creature: makeCreature("hero", 10), position: { x: 3, y: 2 }, team: "heroes" },
      ], constant(0.9),
    );
    expect(checkOpportunityAttack(unaligned, "guard", "hero", { x: 3, y: 2 }, { x: 4, y: 2 }))
      .toMatchObject({ eligible: false, reason: "not_hostile" });
  });

  it("honors Disengage and prevents a second reaction before the next turn", () => {
    const session = setup();
    expect(checkOpportunityAttack(session, "guard", "hero", { x: 3, y: 2 }, { x: 4, y: 2 }, { disengaged: true }))
      .toMatchObject({ eligible: false, reason: "disengaged" });
    const first = resolveOpportunityAttack(session, "guard", "hero", { x: 3, y: 2 }, { x: 4, y: 2 }, "sword", {}, constant(0.99));
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.session.reactionUsedBy.guard).toBe(true);
    expect(resolveOpportunityAttack(first.session, "guard", "hero", { x: 3, y: 2 }, { x: 4, y: 2 }, "sword"))
      .toMatchObject({ ok: false, reason: "reaction_already_used" });
    const afterGuardTurn = endActiveTurn(first.session);
    const afterHeroTurn = endActiveTurn(afterGuardTurn);
    expect(afterHeroTurn.reactionUsedBy.guard).toBe(false);
  });

  it("rejects ranged weapons for opportunity attacks", () => {
    const session = createCombatSession(
      { width: 8, height: 8 },
      [
        { creature: makeCreature("guard", 16, [bow]), position: { x: 2, y: 2 }, team: "guards" },
        { creature: makeCreature("hero", 10), position: { x: 3, y: 2 }, team: "heroes" },
      ], constant(0.9),
    );
    expect(resolveOpportunityAttack(session, "guard", "hero", { x: 3, y: 2 }, { x: 4, y: 2 }, "bow"))
      .toMatchObject({ ok: false, reason: "weapon_not_melee" });
  });
  it("records opportunity-attack damage against a creature already at 0 HP", () => {
    const session = createCombatSession(
      { width: 8, height: 8 },
      [
        { creature: makeCreature("guard", 16), position: { x: 2, y: 2 }, team: "guards" },
        { creature: makeCreature("hero", 10, [sword], 0), position: { x: 3, y: 2 }, team: "heroes" },
      ],
      constant(0.9),
    );

    const result = resolveOpportunityAttack(
      session, "guard", "hero",
      { x: 3, y: 2 }, { x: 4, y: 2 },
      "sword", {}, constant(0.99),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const damageEvent = result.session.eventLog.find(
      (item) => item.type === "damage" && item.targetId === "hero",
    );
    expect(damageEvent).toBeDefined();
    expect(damageEvent?.data?.amount).toBe(0);
    expect(Number(damageEvent?.data?.received)).toBeGreaterThan(0);
    expect(result.session.deathSaves.hero.failures).toBe(2);
  });

  it("does not apply player death lifecycle to a monster hit by an opportunity attack", () => {
    const session = createCombatSession(
      { width: 8, height: 8 },
      [
        { creature: makeCreature("guard", 16), position: { x: 2, y: 2 }, team: "guards" },
        {
          creature: makeCreature("orc", 10, [sword], 1),
          entityType: "monster",
          position: { x: 3, y: 2 },
          team: "heroes",
        },
      ],
      constant(0.9),
    );

    expect(session.deathSaves.orc).toBeUndefined();

    const result = resolveOpportunityAttack(
      session, "guard", "orc",
      { x: 3, y: 2 }, { x: 4, y: 2 },
      "sword", {}, constant(0.99),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.session.combatants.orc.creature.hitPoints).toBe(0);
    expect(result.session.combatants.orc.creature.conditions).not.toContain("unconscious");
    expect(result.session.deathSaves.orc).toBeUndefined();
    expect(result.session.eventLog.some((event) =>
      event.targetId === "orc" &&
      ["unconscious", "death", "death_save"].includes(event.type),
    )).toBe(false);
  });
});
