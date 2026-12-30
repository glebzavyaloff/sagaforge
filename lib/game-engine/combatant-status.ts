export interface CombatantStatusInput {
  entityType: "player" | "monster" | "npc";
  hitPoints: number;
  deathStatus?: unknown;
  combatSide?: unknown;
}

/** Monsters and NPCs at 0 HP are defeated tokens; player characters use death-save state. */
export function isCombatantDefeated(input: CombatantStatusInput): boolean {
  if (input.entityType === "player") return input.deathStatus === "dead";
  return input.hitPoints <= 0;
}

/** Defeated non-player combatants remain on the map as corpses, but cannot be targeted. */
export function isCombatantTargetable(input: CombatantStatusInput): boolean {
  return !isCombatantDefeated(input) && (input.entityType === "player" || input.hitPoints > 0);
}

/** Monsters are hostile by definition; NPCs are hostile only when explicitly assigned to enemies. */
export function isCombatantHostile(input: CombatantStatusInput): boolean {
  return input.entityType === "monster"
    || (input.entityType === "npc" && input.combatSide === "enemy");
}

export type CombatSide = "enemy" | "ally" | "neutral";

export function getCombatantSide(input: Pick<CombatantStatusInput, "entityType" | "combatSide">): CombatSide {
  if (input.entityType === "monster") return "enemy";
  if (input.entityType === "player") return "ally";
  return input.combatSide === "enemy" || input.combatSide === "ally" ? input.combatSide : "neutral";
}

/** A creature provokes an opportunity attack only from a creature on the opposing non-neutral side. */
export function areCombatantsHostile(
  first: Pick<CombatantStatusInput, "entityType" | "combatSide">,
  second: Pick<CombatantStatusInput, "entityType" | "combatSide">,
): boolean {
  const firstSide = getCombatantSide(first);
  const secondSide = getCombatantSide(second);
  return firstSide !== "neutral" && secondSide !== "neutral" && firstSide !== secondSide;
}
