import { describe, expect, it } from "vitest";
import { parseNonPlayerCombatantRequest } from "@/lib/game-engine/combatant-input";

const options = { id: "server-generated-id", mapWidth: 20, mapHeight: 15 };
const validRequest = () => ({
  entityType: "monster",
  name: "Goblin",
  positionX: 4,
  positionY: 7,
  initiative: 2,
  statBlock: {
    abilities: { str: 8, dex: 14, con: 10, int: 10, wis: 8, cha: 8 },
    armorClass: 15,
    maxHitPoints: 7,
    proficiencyBonus: 2,
    speed: 30,
    size: "small",
    skillProficiencies: ["stealth"],
  },
  conditions: ["prone"],
  resources: { arrows: 2 },
});

describe("parseNonPlayerCombatantRequest", () => {
  it("creates a canonical Creature with the server-provided ID", () => {
    const result = parseNonPlayerCombatantRequest(validRequest(), options);
    expect(result.statBlock.id).toBe(options.id);
    expect(result.statBlock.name).toBe("Goblin");
    expect(result.statBlock.hitPoints).toBe(7);
    expect(result.conditions).toEqual(["prone"]);
    expect(result.resources).toEqual({ arrows: 2, combat_side: "enemy" });
  });

  it("ignores legacy ammunition counters for non-player combatants", () => {
    const parsed = parseNonPlayerCombatantRequest({ ...validRequest(), resources: { ammunition: { arrows: -2 } } }, options);
    expect(parsed.resources).toEqual({ combat_side: "enemy" });
  });

  it("stores the selected NPC side and forces monsters to be hostile", () => {
    const ally = parseNonPlayerCombatantRequest({ ...validRequest(), entityType: "npc", combatSide: "ally" }, options);
    expect(ally.resources.combat_side).toBe("ally");
    const monster = parseNonPlayerCombatantRequest({ ...validRequest(), entityType: "monster", combatSide: "neutral" }, options);
    expect(monster.resources.combat_side).toBe("enemy");
    expect(() => parseNonPlayerCombatantRequest({ ...validRequest(), entityType: "npc", combatSide: "friends" }, options)).toThrow(/combatSide/);
  });

  it("rejects player characters until a DB-backed character adapter exists", () => {
    expect(() => parseNonPlayerCombatantRequest({ ...validRequest(), entityType: "player" }, options))
      .toThrow(/персонажи игроков добавляются отдельно/);
  });

  it("rejects coordinates outside the map", () => {
    expect(() => parseNonPlayerCombatantRequest({ ...validRequest(), positionX: 20 }, options))
      .toThrow(/positionX/);
  });

  it("rejects invalid ability scores and unknown conditions", () => {
    const badStats = validRequest();
    badStats.statBlock.abilities.dex = 31;
    expect(() => parseNonPlayerCombatantRequest(badStats, options)).toThrow(/abilities.dex/);

    expect(() => parseNonPlayerCombatantRequest({ ...validRequest(), conditions: ["sleeping"] }, options))
      .toThrow(/conditions/);
  });

  it("does not trust an ID supplied by the request", () => {
    const result = parseNonPlayerCombatantRequest({ ...validRequest(), id: "client-id" }, options);
    expect(result.statBlock.id).toBe(options.id);
  });
});
