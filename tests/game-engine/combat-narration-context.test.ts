import { describe, expect, it } from "vitest";
import { createCreature } from "../../lib/game-engine/creature";
import { createCombatSession } from "../../lib/game-engine/game-loop";
import { appendCombatEvents } from "../../lib/game-engine/combat-events";
import { buildCombatNarrationContext, COMBAT_NARRATION_SYSTEM_GUIDANCE } from "../../lib/game-engine/ai/combat-narration-context";

const creature = (id: string, name: string) => createCreature({
  id, name, level: 1,
  abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
  armorClass: 12, maxHitPoints: 8,
});

describe("combat narration context", () => {
  it("creates a bounded read-only projection with current combatant state", () => {
    const session = createCombatSession({ width: 5, height: 5 }, [
      { creature: creature("hero", "Hero"), position: { x: 0, y: 0 }, team: "party" },
      { creature: creature("goblin", "Goblin"), position: { x: 1, y: 0 }, team: "foes" },
    ], () => 0.5);
    const withEvents = {
      ...session,
      eventLog: appendCombatEvents(session.eventLog, [
        { type: "attack" as const, round: 1, turnIndex: 0, actorId: "hero", targetId: "goblin", message: "Hero attacks Goblin" },
        { type: "damage" as const, round: 1, turnIndex: 0, actorId: "hero", targetId: "goblin", message: "Goblin takes 4 damage", data: { amount: 4 } },
      ]),
    };
    const context = buildCombatNarrationContext(withEvents, { recentEventLimit: 1 });
    expect(context.ruleset).toBe("D&D 5e (2014)");
    expect(context.combatants).toHaveLength(2);
    expect(context.combatants.find((item) => item.id === "hero")?.hitPoints).toBe(8);
    expect(context.recentEvents).toHaveLength(1);
    expect(context.recentEvents[0].type).toBe("damage");
    expect(context.eventSummary.omittedEvents).toBe(2);
    expect(session.eventLog).not.toBe(context.recentEvents);
  });

  it("rejects invalid limits and provides explicit anti-hallucination guidance", () => {
    const session = createCombatSession({ width: 5, height: 5 }, [
      { creature: creature("a", "A"), position: { x: 0, y: 0 } },
      { creature: creature("b", "B"), position: { x: 1, y: 0 } },
    ], () => 0.5);
    expect(() => buildCombatNarrationContext(session, { recentEventLimit: -1 })).toThrow();
    expect(COMBAT_NARRATION_SYSTEM_GUIDANCE).toContain("Never invent rolls");
  });
});
