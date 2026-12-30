/** Session-level spell resolution: validates targets, then delegates deterministic effects. */
import type { Creature } from "./creature";
import { createDeathSaveState } from "./death-saves";
import { applyDamageLifecycle, applyHealingLifecycle } from "./effects/combat-lifecycle";
import type { CombatSession, SessionResult } from "./game-loop";
import { appendCombatEvents, eventContext, type CombatEventInput } from "./combat-events";
import { getCurrentTurn, type RandomSource } from "./combat";
import type { TargetRange } from "./targeting";
import { validateTarget } from "./targeting";
import {
  castSpell,
  checkConcentration,
  type CastSpellResult,
  type ConcentrationState,
  type SpellDefinition,
  type SpellcastingProfile,
  type SpellSlotState,
} from "./spellcasting";

export type SpellSessionResult = SessionResult & {
  cast?: CastSpellResult;
  slotState?: SpellSlotState;
  concentration?: ConcentrationState | null;
  concentrationChecks?: Array<{ creatureId: string; dc: number; roll: number; total: number; maintained: boolean }>;
};

/**
 * Resolves a spell during the active combatant's turn. The caller must supply
 * the spell's actual range from its rules definition. Every selected target is
 * checked for range and line of sight before resources or dice are consumed.
 */
export function castSpellInSession(
  session: CombatSession,
  targetIds: string[],
  spell: SpellDefinition,
  profile: SpellcastingProfile,
  slotState: SpellSlotState,
  range: TargetRange,
  currentConcentration: ConcentrationState | null = session.concentrationBy?.[getCurrentTurn(session.combat).creature.id] ?? null,
  slotLevel: number = spell.level,
  random: RandomSource = Math.random,
): SpellSessionResult {
  const activeId = getCurrentTurn(session.combat).creature.id;
  const casterState = session.combatants[activeId];
  if (!casterState) return { ok: false, session, reason: "active_caster_not_found" };
  if (targetIds.length === 0) return { ok: false, session, reason: "no_targets_selected" };
  if (new Set(targetIds).size !== targetIds.length) return { ok: false, session, reason: "duplicate_target" };

  const targets: Creature[] = [];
  const traits: Record<string, import("./effects/damage").DamageTraits> = {};
  for (const id of targetIds) {
    const target = session.combatants[id];
    if (!target) return { ok: false, session, reason: `target_not_found:${id}` };
    if (target.creature.hitPoints <= 0) {
      const isHealingOnly = spell.effects.length > 0 && spell.effects.every((effect) => effect.kind === "healing");

      // Only players use death saves and can be restored from 0 HP by healing.
      if (
        target.entityType !== "player"
        || session.deathSaves?.[id]?.status === "dead"
        || !isHealingOnly
      ) {
        return { ok: false, session, reason: `target_unconscious_or_dead:${id}` };
      }
    }
    const validation = validateTarget(session.map, casterState.position, target.position, range);
    if (!validation.legal) return { ok: false, session, reason: `invalid_target:${id}:${validation.reason}` };
    targets.push(target.creature);
    traits[id] = target.damageTraits;
  }

  try {
    const cast = castSpell(
      casterState.creature,
      targets,
      spell,
      profile,
      slotState,
      session.turnResources,
      currentConcentration,
      slotLevel,
      random,
      traits,
    );

    const nextCombatants = { ...session.combatants };
    const nextConcentration = { ...(session.concentrationBy ?? {}) };
    const nextDeathSaves = { ...(session.deathSaves ?? {}) };
    // A newly cast concentration spell replaces the caster's previous spell.
    nextConcentration[activeId] = cast.concentration;
    const concentrationChecks: NonNullable<SpellSessionResult["concentrationChecks"]> = [];
    const eventBase = eventContext(session.combat.round, session.combat.turnIndex);
    const additions: CombatEventInput[] = [{ type: "spell_cast", ...eventBase, actorId: activeId, message: `${casterState.creature.name} casts ${spell.name}`, data: { spell: spell.name, level: slotLevel, targets: targetIds.length } }];
    for (const result of cast.targets) {
      const existing = nextCombatants[result.creature.id];
      if (!existing) continue;
      const originalCreature = existing.creature;
      const isPlayer = existing.entityType === "player";
      const deathState = isPlayer
        ? nextDeathSaves[result.creature.id] ?? createDeathSaveState()
        : undefined;
      let updatedCreature = originalCreature;
      let updatedDeathState = deathState;

      // Replay the already-resolved effects in their original order.
      // Non-player entities remain defeated after reaching 0 HP.
      for (const effectEvent of result.effectEvents) {
        const isAlreadyDefeatedNonPlayer =
          !isPlayer && updatedCreature.hitPoints <= 0;

        const eventAfter: Creature = {
          ...effectEvent.after,
          hitPoints: isAlreadyDefeatedNonPlayer
            ? 0
            : effectEvent.after.hitPoints,
          conditions: [...new Set([...effectEvent.after.conditions, ...updatedCreature.conditions])],
        };

        if (effectEvent.kind === "damage") {
          if (isPlayer) {
            const lifecycle = applyDamageLifecycle(
              updatedCreature,
              eventAfter,
              effectEvent.damageReceived,
              effectEvent.critical,
              updatedDeathState!,
              effectEvent.overkillDamage,
            );
            updatedCreature = lifecycle.creature;
            updatedDeathState = lifecycle.deathSaveState;
          } else {
            updatedCreature = eventAfter;
          }

          if (effectEvent.damageReceived > 0) {
            additions.push({
              type: "damage",
              ...eventBase,
              actorId: activeId,
              targetId: result.creature.id,
              message: `${originalCreature.name} takes ${effectEvent.damageReceived} damage from ${spell.name}`,
              data: {
                amount: effectEvent.damageApplied,
                received: effectEvent.damageReceived,
                damageType: effectEvent.damageType,
                spell: spell.name,
              },
            });
          }

          // A separate concentration save is required for each damage event.
          // Reaching 0 HP or becoming incapacitated ends concentration without a save.
          const maintainedSpell = nextConcentration[result.creature.id];
          if (
            maintainedSpell
            && effectEvent.damageReceived > 0
            && updatedCreature.hitPoints > 0
            && !updatedCreature.conditions.includes("incapacitated")
          ) {
            const check = checkConcentration(updatedCreature, effectEvent.damageReceived, random);
            concentrationChecks.push({ creatureId: result.creature.id, ...check });
            if (!check.maintained) {
              nextConcentration[result.creature.id] = null;
              additions.push({
                type: "concentration_broken",
                ...eventBase,
                targetId: result.creature.id,
                message: `${updatedCreature.name} loses concentration`,
                data: { dc: check.dc, roll: check.roll, total: check.total },
              });
            }
          }
        } else if (effectEvent.kind === "healing") {
          // Ordinary healing cannot restore a defeated monster or NPC.
          if (isAlreadyDefeatedNonPlayer) {
            // Keep the entity at 0 HP.
          } else if (isPlayer) {
            const lifecycle = applyHealingLifecycle(
              updatedCreature,
              eventAfter,
              updatedDeathState!,
            );
            updatedCreature = lifecycle.creature;
            updatedDeathState = lifecycle.deathSaveState;
          } else {
            updatedCreature = eventAfter;
          }

          if (
            !isAlreadyDefeatedNonPlayer
            && effectEvent.healingApplied > 0
          ) {
            additions.push({
              type: "healing",
              ...eventBase,
              actorId: activeId,
              targetId: result.creature.id,
              message: `${originalCreature.name} regains ${effectEvent.healingApplied} HP from ${spell.name}`,
              data: { amount: effectEvent.healingApplied, spell: spell.name },
            });
          }
        } else {
          updatedCreature = eventAfter;
        }

        // Incapacitation or dropping to 0 HP ends concentration immediately.
        if (
          updatedCreature.hitPoints <= 0
          || updatedCreature.conditions.includes("incapacitated")
        ) {
          if (nextConcentration[result.creature.id]) {
            additions.push({
              type: "concentration_broken",
              ...eventBase,
              targetId: result.creature.id,
              message: `${updatedCreature.name} loses concentration due to incapacitation`,
            });
          }
          nextConcentration[result.creature.id] = null;
        }
      }

      if (isPlayer) {
        nextDeathSaves[result.creature.id] = updatedDeathState!;

        if (originalCreature.hitPoints > 0 && updatedCreature.hitPoints === 0) {
          additions.push({
            type: "unconscious",
            ...eventBase,
            targetId: result.creature.id,
            message: `${updatedCreature.name} falls unconscious`,
          });
        }
        if (updatedDeathState!.status === "dead") {
          additions.push({
            type: "death",
            ...eventBase,
            targetId: result.creature.id,
            message: `${updatedCreature.name} dies`,
          });
        }
        if (originalCreature.hitPoints === 0 && updatedCreature.hitPoints > 0) {
          additions.push({
            type: "recovered",
            ...eventBase,
            actorId: activeId,
            targetId: result.creature.id,
            message: `${updatedCreature.name} regains consciousness`,
            data: { hitPoints: updatedCreature.hitPoints },
          });
        }
      }

      nextCombatants[result.creature.id] = { ...existing, creature: updatedCreature };
    }
    // Keep the initiative snapshot synchronized with updated creature HP/conditions.
    const nextCombat = {
      ...session.combat,
      order: session.combat.order.map((entry) => ({
        ...entry,
        creature: nextCombatants[entry.creature.id]?.creature ?? entry.creature,
      })),
    };
    return {
      ok: true,
      session: { ...session, combat: nextCombat, combatants: nextCombatants, turnResources: cast.turnResources, concentrationBy: nextConcentration, deathSaves: nextDeathSaves, eventLog: appendCombatEvents(session.eventLog, additions) },
      cast,
      slotState: cast.slotState,
      concentration: cast.concentration,
      concentrationChecks,
    };
  } catch (error) {
    return {
      ok: false,
      session,
      reason: error instanceof Error ? error.message : "spell_resolution_failed",
    };
  }
}
