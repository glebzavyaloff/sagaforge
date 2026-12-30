import "server-only";

import { getGameSession } from "@/lib/db/gameSessions";
import { adaptNpcCombatState } from "./npc-state-adapter";
import type { NpcTurnSnapshot } from "./npc-turn-coordinator";

type UnknownRecord = Record<string, unknown>;

function asRecord(value: unknown): UnknownRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as UnknownRecord
    : {};
}

function readHp(statBlock: UnknownRecord, resources: UnknownRecord): number {
  const candidates = [
    statBlock.hp,
    statBlock.currentHp,
    statBlock.current_hp,
    statBlock.hitPoints,
    resources.hp,
    resources.current_hp,
  ];

  const hp = candidates.find(
    (value): value is number =>
      typeof value === "number" && Number.isFinite(value),
  );

  if (hp === undefined) {
    throw new Error("NPC snapshot: combatant HP field is missing");
  }

  return hp;
}

function readDeathStatus(
  statBlock: UnknownRecord,
  resources: UnknownRecord,
): "alive" | "stable" | "dead" | undefined {
  const deathSaves =
    resources.death_saves !== null &&
    typeof resources.death_saves === "object"
      ? resources.death_saves as UnknownRecord
      : {};

  const value =
    deathSaves.status ??
    resources.death_status ??
    resources.deathStatus ??
    statBlock.death_status ??
    statBlock.deathStatus;

  if (value === "alive" || value === "stable" || value === "dead") {
    return value;
  }

  return undefined;
}

/**
 * Loads the current persisted game session and converts it
 * into the snapshot expected by the NPC turn coordinator.
 */
export async function getNpcTurnSnapshot(
  sessionId: string,
): Promise<NpcTurnSnapshot> {
  const game = await getGameSession(sessionId);

  if (!game) {
    throw new Error("NPC snapshot: game session not found");
  }

  const session = asRecord(game.session);

  if (session.mode !== "combat" || session.status !== "active") {
    return {
      sessionId,
      version: Number(session.state_version ?? 0),
      combatActive: false,
      activeCombatantId: null,
      combatants: [],
    };
  }

  const sourceCombatants = game.combatants.map((combatant) => {
    const statBlock = asRecord(combatant.stat_block);
    const resources = asRecord(combatant.resources);

    return {
      id: combatant.id,
      entityType: combatant.entity_type,
      hp: readHp(statBlock, resources),
      deathStatus: readDeathStatus(statBlock, resources),
    };
  });

  return adaptNpcCombatState({
    sessionId: String(session.id),
    version: Number(session.state_version),
    combatActive: true,
    activeCombatantId:
      typeof session.active_combatant_id === "string"
        ? session.active_combatant_id
        : null,
    combatants: sourceCombatants,
  });
}
