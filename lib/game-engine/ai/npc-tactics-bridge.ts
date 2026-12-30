import type { CombatSession } from "../game-loop";
import {
  planMonsterTurn,
  type MonsterProfile,
  type MonsterIntent,
} from "./monster-tactics";

/**
 * Runs the existing monster tactical planner.
 * Does not modify combat state or execute actions.
 */
export function planNpcTacticalTurn(
  session: CombatSession,
  profiles: MonsterProfile[],
): MonsterIntent {
  return planMonsterTurn(session, { profiles });
}
