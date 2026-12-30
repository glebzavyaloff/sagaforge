/**
 * Deterministic tactical planner for monster turns (D&D 5e 2014 baseline).
 * It proposes one legal-looking intent; the combat/session layer must validate
 * and execute it. This module never mutates the combat session.
 */
import type { Creature } from "../creature";
import type { Weapon } from "../combat";
import type { CombatSession, CombatantState } from "../game-loop";
import { getGridDistance, validateTarget } from "../targeting";
import { getMovementCost, getReachableCells, type Point } from "../movement";
import {
  getDnd5e2014Spell,
  resolveDnd5e2014Spell,
} from "../dnd5e2014/spell-catalog";
import type {
  SpellcastingProfile,
  SpellSlotState,
} from "../spellcasting";

export type MonsterRole = "brute" | "skirmisher" | "artillery" | "support";

export interface MonsterAttack {
    weaponId?: string;
weapon: Weapon;
  /** Maximum normal range in feet. Melee attacks should use reachFeet. */
  rangeFeet?: number;
  /** Default melee reach is 5 feet. */
  reachFeet?: number;
  /** Whether the attack requires line of sight. Defaults to true. */
  requiresLineOfSight?: boolean;
  proficient?: boolean;
}

export interface MonsterProfile {
  creatureId: string;
  faction: string;
  role: MonsterRole;
  attacks: MonsterAttack[];
  spellcasting?: SpellcastingProfile;
  spellSlots?: SpellSlotState;
  spellIds?: string[];
  /** Whether a bonus-action spell was cast during the current turn. */
  bonusActionSpellUsed?: boolean;
  /** Whether a leveled action spell was cast during the current turn. */
  leveledActionSpellUsed?: boolean;
  /** Whether the creature has the focus required by the spell API. */
  hasMaterialFocus?: boolean;
}

export type MonsterIntent =
  | { kind: "attack"; monsterId: string; targetId: string; attack: MonsterAttack; rationale: string }
  | {
      kind: "cast_spell";
      monsterId: string;
      spellId: string;
      targetIds: string[];
      slotLevel: number;
      rationale: string;
    }
  | { kind: "move"; monsterId: string; targetId: string; path: Point[]; rationale: string }
  | { kind: "wait"; monsterId: string; rationale: string };

export interface MonsterPlannerOptions {
  /** Optional explicit profile lookup. Profiles must cover the active monster. */
  profiles: MonsterProfile[];
  /** Optional IDs that the planner must not select as targets. */
  excludedTargetIds?: string[];
}

function samePoint(a: Point, b: Point): boolean {
  return a.x === b.x && a.y === b.y;
}

function averageDamage(notation: string): number {
  const match = /^(\d{1,2})d(\d{1,3})([+-]\d{1,4})?$/i.exec(notation.trim());
  if (!match) return 0;
  return Number(match[1]) * (Number(match[2]) + 1) / 2 + Number(match[3] ?? 0);
}

function selectTarget(
  monster: CombatantState,
  monsterFaction: string,
  session: CombatSession,
  factions: Map<string, string>,
  excluded: Set<string>,
): Array<{ id: string; combatant: CombatantState; distance: number }> {
  return Object.entries(session.combatants)
    .filter(([id, candidate]) => id !== monster.creature.id)
    .filter(([id, candidate]) => candidate.creature.hitPoints > 0 && !excluded.has(id))
    .filter(([id, candidate]) => {
      const candidateFaction = candidate.team ?? factions.get(id);
      return candidateFaction !== undefined &&
        candidateFaction !== "neutral" &&
        candidateFaction !== monsterFaction;
    })
    .map(([id, candidate]) => ({
      id,
      combatant: candidate,
      distance: getGridDistance(monster.position, candidate.position),
    }))
    .sort((a, b) => a.distance - b.distance || a.combatant.creature.hitPoints - b.combatant.creature.hitPoints || a.id.localeCompare(b.id));
}

/** Finds a cheapest legal path to a destination among cells reachable this turn. */
function findPath(start: Point, destination: Point, session: CombatSession, monsterId: string, budget: number): Point[] | undefined {
  if (samePoint(start, destination)) return [start];
  const occupied = Object.entries(session.combatants)
    .filter(([id]) => id !== monsterId)
    .map(([, item]) => item.position);
  const map = { ...session.map, occupied };
  const queue: Point[][] = [[start]];
  const best = new Map<string, number>([[`${start.x},${start.y}`, 0]]);
  const directions = [[-1,-1],[0,-1],[1,-1],[-1,0],[1,0],[-1,1],[0,1],[1,1]];
  while (queue.length) {
    const path = queue.shift()!;
    const current = path[path.length - 1];
    for (const [dx, dy] of directions) {
      const next = { x: current.x + dx, y: current.y + dy };
      const candidate = [...path, next];
      const cost = getMovementCost(candidate, map, budget);
      if (!cost.legal) continue;
      if (samePoint(next, destination)) return candidate;
      const key = `${next.x},${next.y}`;
      if (cost.cost >= (best.get(key) ?? Infinity)) continue;
      best.set(key, cost.cost);
      queue.push(candidate);
    }
  }
  return undefined;
}

type SpellPlan = {
  intent: Extract<MonsterIntent, { kind: "cast_spell" }>;
  score: number;
};

function availableSpellSlot(
  spellLevel: number,
  slots: SpellSlotState,
): number | null {
  if (spellLevel === 0) return 0;

  for (let level = spellLevel; level <= 9; level += 1) {
    const current = slots.current[level as keyof typeof slots.current] ?? 0;
    if (current > 0) return level;
  }

  return null;
}

function planSpell(
  session: CombatSession,
  monster: CombatantState,
  profile: MonsterProfile,
  targets: Array<{ id: string; combatant: CombatantState; distance: number }>,
): SpellPlan | null {
  if (
    !profile.spellcasting ||
    !profile.spellSlots ||
    !profile.spellIds?.length
  ) {
    return null;
  }

  const spellcasting = profile.spellcasting;
  const candidates: SpellPlan[] = [];

  for (const spellId of profile.spellIds) {
    const spell = getDnd5e2014Spell(spellId);
    if (!spell) continue;

    // Reactions are handled by reaction-specific automation, not turn planning.
    if (spell.castingTime === "reaction") continue;

    // The planner emits one intent per turn. It can select an available
    // action or bonus action, but does not pretend to combine both.
    if (
      spell.castingTime === "action" &&
      session.turnResources.actionUsed
    ) {
      continue;
    }

    if (
      spell.castingTime === "bonus_action" &&
      session.turnResources.bonusActionUsed
    ) {
      continue;
    }

    // D&D 5e 2014: after a leveled action spell, no bonus-action spell.
    if (
      spell.castingTime === "bonus_action" &&
      profile.leveledActionSpellUsed
    ) {
      continue;
    }

    // After a bonus-action spell, only a cantrip may be cast as an action.
    if (
      spell.castingTime === "action" &&
      spell.level > 0 &&
      profile.bonusActionSpellUsed
    ) {
      continue;
    }

    if (
      spellcasting.requiresKnownSpell !== false &&
      !spellcasting.knownSpellIds.includes(spell.id)
    ) {
      continue;
    }

    if (
      spellcasting.requiresPreparation !== false &&
      !spellcasting.preparedSpellIds.includes(spell.id)
    ) {
      continue;
    }

    // Match the spell API's material-focus requirement.
    const requiresFocus =
      spell.components.material &&
      (!spell.components.materialCostGp ||
        spell.components.materialCostGp <= 0) &&
      spell.components.consumesMaterial !== true;

    if (requiresFocus && profile.hasMaterialFocus !== true) {
      continue;
    }

    const slotLevel = availableSpellSlot(spell.level, profile.spellSlots);
    if (slotLevel === null) continue;

    const healingOnly =
      spell.effects.length > 0 &&
      spell.effects.every((effect) => effect.kind === "healing");

    const supportsMultiTargetHealing =
      spell.id === "mass-healing-word" &&
      healingOnly &&
      (spell.maxTargets ?? 1) > 1;

    // No area geometry is implemented yet. The only multi-target spell
    // currently supported is mass-healing-word, whose targets are selected
    // individually and each checked against the spell's range.
    if ((spell.maxTargets ?? 1) > 1 && !supportsMultiTargetHealing) {
      continue;
    }

    const resolved = resolveDnd5e2014Spell(spell, slotLevel);

    let baseScore = 0;

    for (const effect of resolved.effects) {
      if (effect.kind === "damage" || effect.kind === "healing") {
        baseScore += averageDamage(effect.dice);
      } else if (effect.kind === "condition") {
        baseScore += 4;
      }
    }

    if (baseScore <= 0) continue;

    const possibleTargets = healingOnly
      ? Object.entries(session.combatants)
          .filter(([id, ally]) => {
            const allyFaction = ally.team ?? profileFaction(profile, id);
            return (
              id !== monster.creature.id &&
              allyFaction === (monster.team ?? profile.faction) &&
              allyFaction !== "neutral" &&
              ally.creature.hitPoints > 0 &&
              ally.creature.hitPoints < ally.creature.maxHitPoints
            );
          })
          .map(([id, ally]) => ({
            id,
            combatant: ally,
            distance: getGridDistance(monster.position, ally.position),
          }))
      : targets;

    const eligible = possibleTargets
      .filter((target) => {
        if (!healingOnly) {
          const targetFaction =
            target.combatant.team ?? profileFaction(profile, target.id);

          if (
            targetFaction === (monster.team ?? profile.faction) ||
            targetFaction === "neutral"
          ) {
            return false;
          }
        }

        return validateTarget(
          session.map,
          monster.position,
          target.combatant.position,
          spell.rangeFeet,
        ).legal;
      })
      .map((target) => {
        let score = baseScore;

        if (healingOnly) {
          const missingHp =
            target.combatant.creature.maxHitPoints -
            target.combatant.creature.hitPoints;

          score = Math.min(baseScore, missingHp) * 1.5;
        }

        return { ...target, score };
      })
      .filter((target) => target.score > 0)
      .sort(
        (a, b) =>
          b.score - a.score ||
          a.distance - b.distance ||
          a.id.localeCompare(b.id),
      );

    if (supportsMultiTargetHealing) {
      const selected = eligible.slice(0, spell.maxTargets ?? 1);
      if (selected.length === 0) continue;

      candidates.push({
        intent: {
          kind: "cast_spell",
          monsterId: monster.creature.id,
          spellId: spell.id,
          targetIds: selected.map((target) => target.id),
          slotLevel,
          rationale: "heal_multiple_injured_allies",
        },
        score: selected.reduce((total, target) => total + target.score, 0),
      });

      continue;
    }

    for (const target of eligible) {
      candidates.push({
        intent: {
          kind: "cast_spell",
          monsterId: monster.creature.id,
          spellId: spell.id,
          targetIds: [target.id],
          slotLevel,
          rationale: healingOnly
            ? "heal_injured_ally"
            : "use_best_available_spell",
        },
        score: target.score,
      });
    }
  }

  return candidates.sort(
    (a, b) =>
      b.score - a.score ||
      a.intent.spellId.localeCompare(b.intent.spellId) ||
      a.intent.targetIds.join(",").localeCompare(b.intent.targetIds.join(",")),
  )[0] ?? null;
}

/** Resolve a profile faction for combatants without an explicit team. */
function profileFaction(profile: MonsterProfile, creatureId: string): string | undefined {
  return profile.creatureId === creatureId ? profile.faction : undefined;
}
/**
 * Chooses the nearest hostile target, attacks if an available attack can reach
 * it, otherwise moves closer. Faction membership is supplied by the caller;
 * the engine does not infer allegiance from creature names or types.
 */
export function planMonsterTurn(
  session: CombatSession,
  options: MonsterPlannerOptions,
): MonsterIntent {
  const activeId = session.combat.order[session.combat.turnIndex]?.creature.id;
  if (!activeId) throw new Error("Combat has no active participant");
  const profile = options.profiles.find((item) => item.creatureId === activeId);
  if (!profile) throw new Error("No monster profile exists for the active creature");
  if (!profile.faction.trim()) throw new Error("Monster faction is required");
  const monster = session.combatants[activeId];
  if (!monster) throw new Error("Active monster is missing from combatants");
  if (monster.creature.hitPoints <= 0) return { kind: "wait", monsterId: activeId, rationale: "monster_is_defeated" };

  const factions = new Map(options.profiles.map((item) => [item.creatureId, item.faction]));
  const excluded = new Set(options.excludedTargetIds ?? []);
  const monsterFaction = monster.team ?? profile.faction;
  if (!monsterFaction || monsterFaction === "neutral") {
    return { kind: "wait", monsterId: activeId, rationale: "active_combatant_has_no_hostile_faction" };
  }
  const targets = selectTarget(monster, monsterFaction, session, factions, excluded);
  const target = targets[0];
  if (!target) return { kind: "wait", monsterId: activeId, rationale: "no_known_hostile_targets" };

  const availableAttacks = profile.attacks
    .filter((attack) => attack.weapon && attack.weapon.name.trim())
    .sort((a, b) => averageDamage(b.weapon.damageDice) - averageDamage(a.weapon.damageDice));

  const inRangeAttack = availableAttacks.find((attack) => {
    const range = attack.rangeFeet ?? attack.reachFeet ?? 5;
    const validation = validateTarget(
      session.map,
      monster.position,
      target.combatant.position,
      range,
      { requireLineOfSight: attack.requiresLineOfSight !== false },
    );
    return validation.legal;
  });

  const spellPlan = planSpell(session, monster, profile, targets);

  const weaponScore = inRangeAttack
    ? averageDamage(inRangeAttack.weapon.damageDice)
    : 0;

  if (spellPlan && spellPlan.score > weaponScore) {
    return spellPlan.intent;
  }

  if (inRangeAttack && !session.turnResources.actionUsed) {
    return {
      kind: "attack",
      monsterId: activeId,
      targetId: target.id,
      attack: inRangeAttack,
      rationale: "best_available_attack_against_nearest_hostile",
    };
  }

  if (spellPlan) {
    return spellPlan.intent;
  }

  const reachable = getReachableCells(
    monster.position,
    { ...session.map, occupied: Object.entries(session.combatants).filter(([id]) => id !== activeId).map(([, item]) => item.position) },
    session.turnResources.movementRemaining,
  );
  const movementGoal = reachable
    .map((cell) => ({ cell, distance: getGridDistance(cell, target.combatant.position) }))
    .filter((item) => item.distance < target.distance)
    .sort((a, b) => a.distance - b.distance || a.cell.y - b.cell.y || a.cell.x - b.cell.x)[0];

  if (movementGoal) {
    const path = findPath(monster.position, movementGoal.cell, session, activeId, session.turnResources.movementRemaining);
    if (path) return { kind: "move", monsterId: activeId, targetId: target.id, path, rationale: "move_toward_nearest_hostile" };
  }


  return { kind: "wait", monsterId: activeId, rationale: "no_legal_improving_move_or_attack" };
}

/** Convenience helper for caller-side validation of an intent's actor. */
export function isMonsterIntentActor(intent: MonsterIntent, creature: Creature): boolean {
  return intent.monsterId === creature.id;
}
