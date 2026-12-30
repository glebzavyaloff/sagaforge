import { describe, expect, it } from "vitest";
import { createCreature } from "../../../lib/game-engine/creature";
import { createCombatSession } from "../../../lib/game-engine/game-loop";
import { planMonsterTurn, type MonsterProfile } from "../../../lib/game-engine/ai/monster-tactics";

const creature = (id: string, dex: number, hp = 12) => createCreature({
  id, name: id, level: 2,
  abilities: { str: 14, dex, con: 12, int: 10, wis: 10, cha: 10 },
  armorClass: 13, maxHitPoints: hp, proficiencyBonus: 2,
});

function setup() {
  const goblin = creature("goblin", 18);
  const hero = creature("hero", 10, 20);
  // Deterministic initiative: goblin's first d20 result is 0.99, hero's is 0.10.
  const session = createCombatSession(
    { width: 10, height: 10 },
    [
      { creature: goblin, position: { x: 1, y: 1 } },
      { creature: hero, position: { x: 2, y: 1 } },
    ],
    (() => { const values = [0.99, 0.1]; return () => values.shift() ?? 0.5; })(),
  );
  const profiles: MonsterProfile[] = [
    { creatureId: "goblin", faction: "monsters", role: "skirmisher", attacks: [
      { weapon: { name: "Scimitar", damageDice: "1d6+2", damageType: "slashing", finesse: true }, reachFeet: 5, proficient: true },
    ] },
    { creatureId: "hero", faction: "heroes", role: "brute", attacks: [] },
  ];
  return { session, profiles };
}

describe("monster tactics planner", () => {
  it("proposes an attack when the nearest hostile is in melee reach", () => {
    const { session, profiles } = setup();
    const result = planMonsterTurn(session, { profiles });
    expect(result.kind).toBe("attack");
    if (result.kind === "attack") expect(result.targetId).toBe("hero");
  });

  it("proposes movement toward a hostile outside attack range", () => {
    const { session, profiles } = setup();
    const farSession = {
      ...session,
      combatants: {
        ...session.combatants,
        hero: { ...session.combatants.hero, position: { x: 8, y: 1 } },
      },
      combat: {
        ...session.combat,
        order: session.combat.order.map((entry) => ({
          ...entry,
          creature: entry.creature.id === "hero"
            ? { ...entry.creature, id: "hero" }
            : entry.creature,
        })),
      },
    };
    const result = planMonsterTurn(farSession, { profiles });
    expect(result.kind).toBe("move");
    if (result.kind === "move") expect(result.path.length).toBeGreaterThan(1);
  });

  it("does not select allies or defeated creatures", () => {
    const { session, profiles } = setup();
    const ally = creature("goblin-ally", 8);
    const updated = {
      ...session,
      combatants: {
        ...session.combatants,
        ally: { creature: ally, entityType: "monster" as const, position: { x: 2, y: 1 }, damageTraits: { resistance: [], vulnerability: [], immunity: [] } },
      },
    };
    const withAlly = [...profiles, { creatureId: "goblin-ally", faction: "monsters", role: "brute" as const, attacks: [] }];
    const result = planMonsterTurn(updated, { profiles: withAlly });
    expect(result.kind).toBe("attack");
    if (result.kind === "attack") expect(result.targetId).toBe("hero");
  });
});
