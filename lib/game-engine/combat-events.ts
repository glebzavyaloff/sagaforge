/** Immutable, serializable combat event journal for AI narration, replay and debugging. */
export type CombatEventType =
  | "combat_started" | "movement" | "attack" | "damage" | "healing"
  | "death_save" | "stabilized" | "unconscious" | "death" | "recovered"
  | "spell_cast" | "concentration_broken" | "turn_ended";

export interface CombatEvent {
  id: number;
  type: CombatEventType;
  round: number;
  turnIndex: number;
  actorId?: string;
  targetId?: string;
  message: string;
  data?: Record<string, string | number | boolean | null>;
}

export type CombatEventInput = Omit<CombatEvent, "id">;

/** Appends events without mutating the previous session journal. */
export function appendCombatEvents(
  current: readonly CombatEvent[] | undefined,
  additions: readonly CombatEventInput[],
): CombatEvent[] {
  const existing = current ?? [];
  let nextId = existing.reduce((max, event) => Math.max(max, event.id), 0);
  return [...existing, ...additions.map((event) => ({ ...event, id: ++nextId, data: event.data ? { ...event.data } : undefined }))];
}

export function eventContext(round: number, turnIndex: number) {
  return { round, turnIndex };
}
