import "server-only";

import { getNpcCombatSession } from "./npc-combat-session";
import { buildNpcMonsterProfiles } from "./npc-profile-builder";
import { planMonsterTurn, type MonsterIntent } from "./monster-tactics";

export type PlannedNpcTurn = {
  sessionId: string;
  activeCombatantId: string;
  intent: MonsterIntent;
};

export async function planNpcTurn(
  sessionId: string,
): Promise<PlannedNpcTurn> {
  const session = await getNpcCombatSession(sessionId);
  const activeCombatantId =
    session.combat.order[session.combat.turnIndex]?.creature.id;

  if (!activeCombatantId) {
    throw new Error("Combat has no active participant");
  }

  const activeCombatant = session.combatants[activeCombatantId];

  if (!activeCombatant) {
    throw new Error("Active combatant is missing");
  }

  if (
    activeCombatant.entityType !== "monster" &&
    activeCombatant.entityType !== "npc"
  ) {
    throw new Error("Active combatant is not an NPC or monster");
  }

  const profiles = buildNpcMonsterProfiles(session.combatants);
  const intent = planMonsterTurn(session, { profiles });

  if (intent.monsterId !== activeCombatantId) {
    throw new Error("Planner returned an intent for another combatant");
  }

  if (intent.kind === "attack" && !intent.attack.weaponId) {
    throw new Error("Planned attack has no persisted weapon ID");
  }

  return {
    sessionId,
    activeCombatantId,
    intent,
  };
}
