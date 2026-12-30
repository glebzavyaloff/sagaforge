import type { NpcTurnSnapshot, NpcTurnActor } from "./npc-turn-coordinator";

export type NpcCombatantSource = {
  id: string;
  entityType: "player" | "monster" | "npc";
  hp: number;
  deathStatus?: "alive" | "stable" | "dead";
};

export type NpcCombatStateSource = {
  sessionId: string;
  version: number;
  combatActive: boolean;
  activeCombatantId: string | null;
  combatants: NpcCombatantSource[];
};

/**
 * Converts the loaded combat state into the compact snapshot
 * consumed by the NPC turn coordinator.
 *
 * Player characters are defeated only when dead.
 * Monsters and NPCs are defeated when their HP reaches zero.
 */
export function adaptNpcCombatState(
  source: NpcCombatStateSource,
): NpcTurnSnapshot {
  if (!source.sessionId.trim()) {
    throw new Error("NPC adapter: sessionId is required");
  }

  if (!Number.isInteger(source.version) || source.version < 0) {
    throw new Error("NPC adapter: invalid combat version");
  }

  if (
    source.activeCombatantId !== null &&
    !source.combatants.some(
      (combatant) => combatant.id === source.activeCombatantId,
    )
  ) {
    throw new Error("NPC adapter: active combatant does not exist");
  }

  const seenIds = new Set<string>();

  const combatants: NpcTurnActor[] = source.combatants.map((combatant) => {
    if (!combatant.id.trim()) {
      throw new Error("NPC adapter: combatant id is required");
    }

    if (seenIds.has(combatant.id)) {
      throw new Error(`NPC adapter: duplicate combatant id: ${combatant.id}`);
    }

    seenIds.add(combatant.id);

    if (!Number.isFinite(combatant.hp)) {
      throw new Error(
        `NPC adapter: invalid HP for combatant ${combatant.id}`,
      );
    }

    const defeated =
      combatant.entityType === "player"
        ? combatant.deathStatus === "dead"
        : combatant.hp <= 0;

    return {
      id: combatant.id,
      entityType: combatant.entityType,
      defeated,
    };
  });

  return {
    sessionId: source.sessionId,
    version: source.version,
    combatActive: source.combatActive,
    activeCombatantId: source.activeCombatantId,
    combatants,
  };
}
