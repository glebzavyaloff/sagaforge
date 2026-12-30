import { describe, expect, it } from "vitest";
import { createCreature, type Creature } from "@/lib/game-engine/creature";
import {
  advanceTurn,
  getCurrentTurn,
  resolveWeaponAttack,
  rollDice,
  rollInitiative,
  startCombat,
} from "@/lib/game-engine/combat";

const makeCreature = (id: string, dex = 14, hp = 20) => createCreature({
  id,
  name: id,
  level: 5,
  abilities: { str: 16, dex, con: 14, int: 10, wis: 12, cha: 8 },
  armorClass: 15,
  maxHitPoints: hp,
});
const sequence = (...values: number[]) => {
  let index = 0;
  return () => values[index++] ?? 0;
};
const longsword = { name: "Longsword", damageDice: "1d8", damageType: "slashing" };

describe("game engine combat", () => {
  it("rolls dice notation and applies its modifier", () => {
    expect(rollDice("2d6+3", sequence(0, 0.99))).toEqual({
      notation: "2d6+3", rolls: [1, 6], modifier: 3, total: 10,
    });
  });

  it("orders initiative from highest total, then higher Dexterity", () => {
    const slowDex = makeCreature("slow-dex", 12);
    const fastDex = makeCreature("fast-dex", 16);
    const entries = rollInitiative([slowDex, fastDex], sequence(0.5, 0.5));
    expect(entries[0].creature.id).toBe("fast-dex");
  });

  it("advances turns and increments the round after the final participant", () => {
    const state = startCombat([makeCreature("a"), makeCreature("b")], sequence(0.5, 0.4));
    expect(getCurrentTurn(state).creature.id).toBe("a");
    const second = advanceTurn(state);
    expect(second.turnIndex).toBe(1);
    const nextRound = advanceTurn(second);
    expect(nextRound).toMatchObject({ round: 2, turnIndex: 0 });
  });

  it("misses when a natural 1 is rolled", () => {
    const result = resolveWeaponAttack(makeCreature("hero"), makeCreature("target"), longsword, {}, sequence(0));
    expect(result.hit).toBe(false);
    expect(result.naturalRoll).toBe(1);
  });

  it("hits, adds the Strength modifier and applies damage", () => {
    const target = makeCreature("target", 10, 20);
    const result = resolveWeaponAttack(makeCreature("hero"), target, longsword, {}, sequence(0.75, 0.5));
    expect(result.hit).toBe(true);
    expect(result.damage?.total).toBe(8); // 1d8 roll 5 + Strength modifier 3
    expect(result.target.hitPoints).toBe(12);
  });

  it("omits the ability modifier from off-hand damage unless the fighting style is enabled", () => {
    const attacker = makeCreature("hero");
    const target = makeCreature("target", 10, 20);
    const offhandWithoutStyle = resolveWeaponAttack(attacker, target, { name: "Dagger", damageDice: "1d4", damageType: "piercing" },
      { addAbilityModifierToDamage: false }, sequence(0.75, 0.5));
    const offhandWithStyle = resolveWeaponAttack(attacker, target, { name: "Dagger", damageDice: "1d4", damageType: "piercing" },
      { addAbilityModifierToDamage: true }, sequence(0.75, 0.5));
    expect(offhandWithoutStyle.damage?.total).toBe(3);
    expect(offhandWithStyle.damage?.total).toBe(6);
  });

  it("doubles weapon damage dice on a critical hit, but not the ability modifier", () => {
    const result = resolveWeaponAttack(makeCreature("hero"), makeCreature("target"), longsword, {}, sequence(0.99, 0, 0.99));
    expect(result.critical).toBe(true);
    expect(result.damage?.rolls).toEqual([1, 8]);
    expect(result.damage?.total).toBe(12); // 1 + 8 + 3
  });

  it("turns a successful close melee hit against a paralyzed target into a critical", () => {
    const target: Creature = { ...makeCreature("target"), conditions: ["paralyzed"] };
    const result = resolveWeaponAttack(makeCreature("hero"), target, longsword,
      { criticalOnHit: true }, sequence(0.75, 0, 0));
    expect(result.hit).toBe(true);
    expect(result.critical).toBe(true);
    expect(result.damage?.rolls).toHaveLength(2);
  });

  it("uses the higher d20 with advantage", () => {
    const result = resolveWeaponAttack(
      makeCreature("hero"), makeCreature("target", 10), longsword,
      { advantage: "advantage" }, sequence(0, 0.95, 0.5),
    );
    expect(result.d20Rolls).toEqual([1, 20]);
    expect(result.naturalRoll).toBe(20);
    expect(result.critical).toBe(true);
  });

  it("preserves received damage and overkill separately from HP loss", () => {
    const target = {
      ...makeCreature("target", 10, 5),
      hitPoints: 5,
      temporaryHitPoints: 2,
    };

    const result = resolveWeaponAttack(
      makeCreature("hero"),
      target,
      longsword,
      {},
      sequence(0.75, 0.5),
    );

    expect(result.damageReceived).toBe(8);
    expect(result.damageApplied).toBe(7);
    expect(result.overkillDamage).toBe(1);
    expect(result.target.hitPoints).toBe(0);
  });
});
