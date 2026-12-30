export type NpcTurnActor = {
  id: string;
  entityType: "player" | "monster" | "npc";
  defeated: boolean;
};

export type NpcTurnIntent =
  | { type: "attack"; targetId: string; attackId: string }
  | { type: "move"; x: number; y: number }
  | { type: "wait" };

export type NpcTurnSnapshot = {
  sessionId: string;
  version: number;
  combatActive: boolean;
  activeCombatantId: string | null;
  combatants: NpcTurnActor[];
};

export type NpcTurnResult = {
  status: "completed" | "player_turn" | "combat_ended" | "stopped";
  turnsExecuted: number;
  reason?: string;
};

export type NpcTurnDependencies = {
  getSnapshot(sessionId: string): Promise<NpcTurnSnapshot>;
  planTurn(snapshot: NpcTurnSnapshot, actor: NpcTurnActor): Promise<NpcTurnIntent>;
  executeIntent(
    snapshot: NpcTurnSnapshot,
    actor: NpcTurnActor,
    intent: NpcTurnIntent,
  ): Promise<void>;
  endTurn(snapshot: NpcTurnSnapshot): Promise<void>;
};

const MAX_NPC_TURNS_PER_RUN = 20;
const activeSessions = new Set<string>();

export async function runNpcTurns(
  sessionId: string,
  dependencies: NpcTurnDependencies,
): Promise<NpcTurnResult> {
  if (activeSessions.has(sessionId)) {
    return {
      status: "stopped",
      turnsExecuted: 0,
      reason: "NPC turn loop is already running",
    };
  }

  activeSessions.add(sessionId);
  let turnsExecuted = 0;

  try {
    while (turnsExecuted < MAX_NPC_TURNS_PER_RUN) {
      const snapshot = await dependencies.getSnapshot(sessionId);

      if (!snapshot.combatActive) {
        return { status: "combat_ended", turnsExecuted };
      }

      if (!snapshot.activeCombatantId) {
        return {
          status: "stopped",
          turnsExecuted,
          reason: "No active combatant",
        };
      }

      const actor = snapshot.combatants.find(
        (combatant) => combatant.id === snapshot.activeCombatantId,
      );

      if (!actor || actor.defeated) {
        return {
          status: "stopped",
          turnsExecuted,
          reason: "Active combatant is missing or defeated",
        };
      }

      if (actor.entityType === "player") {
        return { status: "player_turn", turnsExecuted };
      }

      const intent = await dependencies.planTurn(snapshot, actor);

      await dependencies.executeIntent(snapshot, actor, intent);

      const updatedSnapshot = await dependencies.getSnapshot(sessionId);

      if (!updatedSnapshot.combatActive) {
        return {
          status: "combat_ended",
          turnsExecuted: turnsExecuted + 1,
        };
      }

      // An attack or movement must persist a state change.
      // Waiting is a valid decision and does not require one.
      if (
        intent.type !== "wait" &&
        updatedSnapshot.version === snapshot.version
      ) {
        return {
          status: "stopped",
          turnsExecuted,
          reason: "NPC action did not change combat state",
        };
      }

      await dependencies.endTurn(updatedSnapshot);
      turnsExecuted++;
    }

    return {
      status: "stopped",
      turnsExecuted,
      reason: "NPC turn limit reached",
    };
  } finally {
    activeSessions.delete(sessionId);
  }
}
