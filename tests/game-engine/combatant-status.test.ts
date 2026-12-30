import { describe, expect, it } from "vitest";
import { areCombatantsHostile, getCombatantSide, isCombatantDefeated, isCombatantHostile, isCombatantTargetable } from "@/lib/game-engine/combatant-status";

describe("combatant status", () => {
  it("keeps defeated monsters as corpses but makes them untargetable", () => {
    const goblin = { entityType: "monster" as const, hitPoints: 0 };
    expect(isCombatantDefeated(goblin)).toBe(true);
    expect(isCombatantTargetable(goblin)).toBe(false);
  });

  it("keeps living monsters targetable", () => {
    const goblin = { entityType: "monster" as const, hitPoints: 4 };
    expect(isCombatantDefeated(goblin)).toBe(false);
    expect(isCombatantTargetable(goblin)).toBe(true);
  });

  it("does not treat an unconscious player at 0 HP as dead", () => {
    const hero = { entityType: "player" as const, hitPoints: 0, deathStatus: "unconscious" };
    expect(isCombatantDefeated(hero)).toBe(false);
    expect(isCombatantTargetable(hero)).toBe(true);
  });

  it("treats a player as dead only after the death state says dead", () => {
    const hero = { entityType: "player" as const, hitPoints: 0, deathStatus: "dead" };
    expect(isCombatantDefeated(hero)).toBe(true);
    expect(isCombatantTargetable(hero)).toBe(false);
  });

  it("allows an unconscious player to be targeted but not a dead one", () => {
    expect(isCombatantTargetable({ entityType: "player", hitPoints: 0, deathStatus: "active" })).toBe(true);
    expect(isCombatantTargetable({ entityType: "player", hitPoints: 0, deathStatus: "dead" })).toBe(false);
  });
});


describe("combatant hostility", () => {
  it("treats monsters as hostile and NPCs according to their assigned side", () => {
    expect(isCombatantHostile({ entityType: "monster", hitPoints: 1, combatSide: "neutral" })).toBe(true);
    expect(isCombatantHostile({ entityType: "npc", hitPoints: 1, combatSide: "enemy" })).toBe(true);
    expect(isCombatantHostile({ entityType: "npc", hitPoints: 1, combatSide: "ally" })).toBe(false);
    expect(isCombatantHostile({ entityType: "npc", hitPoints: 1, combatSide: "neutral" })).toBe(false);
    expect(isCombatantHostile({ entityType: "npc", hitPoints: 1 })).toBe(false);
    expect(isCombatantHostile({ entityType: "player", hitPoints: 1 })).toBe(false);
  });
});


describe("combatant sides", () => {
  it("maps players and monsters to opposing sides and preserves NPC allegiance", () => {
    expect(getCombatantSide({ entityType: "player" })).toBe("ally");
    expect(getCombatantSide({ entityType: "monster" })).toBe("enemy");
    expect(getCombatantSide({ entityType: "npc", combatSide: "ally" })).toBe("ally");
    expect(getCombatantSide({ entityType: "npc", combatSide: "neutral" })).toBe("neutral");
  });

  it("allows opportunity attacks only between opposing non-neutral sides", () => {
    expect(areCombatantsHostile({ entityType: "monster" }, { entityType: "player" })).toBe(true);
    expect(areCombatantsHostile({ entityType: "npc", combatSide: "enemy" }, { entityType: "npc", combatSide: "ally" })).toBe(true);
    expect(areCombatantsHostile({ entityType: "npc", combatSide: "neutral" }, { entityType: "player" })).toBe(false);
    expect(areCombatantsHostile({ entityType: "npc", combatSide: "ally" }, { entityType: "player" })).toBe(false);
  });
});
