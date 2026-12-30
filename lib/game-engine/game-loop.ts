/**
 * Combat-session orchestration for SagaForge Engine.
 * D&D 5e (2014): this module connects existing deterministic rule primitives.
 * It deliberately does not implement AI decisions, spell targeting geometry,
 * legendary actions or effect-clock policy.
 */
import { isIncapacitated } from "./action-economy";
import type { Creature, CreatureWeapon } from "./creature";
import {
  advanceTurn,
  getCurrentTurn,
  resolveWeaponAttack,
  startCombat,
  type AttackOptions,
  type CombatState,
  type RandomSource,
  type Weapon,
} from "./combat";
import {
  spendMovement,
  startCreatureTurn,
  spendReaction,
  spendAction,
  type TurnResources,
} from "./action-economy";
import type { BattleMap, Point } from "./movement";
import type { DamageTraits } from "./effects/damage";
import type { ConcentrationState } from "./spellcasting";
import { createDeathSaveState, resolveDeathSavingThrow, stabilizeCreature, type DeathSaveState } from "./death-saves";
import { applyDamageLifecycle } from "./effects/combat-lifecycle";
import { appendCombatEvents, type CombatEvent, type CombatEventInput, eventContext } from "./combat-events";

export interface CombatantSetup {
  creature: Creature;
  entityType?: "player" | "monster" | "npc";
  /** Combatants with different, explicitly supplied teams are hostile to one another. */
  team?: string;
  position: Point;
  damageTraits?: DamageTraits;
}

export interface CombatantState {
  creature: Creature;
  entityType: "player" | "monster" | "npc";
  team?: string;
  position: Point;
  damageTraits: DamageTraits;
}

export interface CombatSession {
  combat: CombatState;
  map: BattleMap;
  combatants: Record<string, CombatantState>;
  turnResources: TurnResources;
  /** Reactions are tracked independently because they are normally used off-turn. */
  reactionUsedBy: Record<string, boolean>;
  /** Active concentration spell, keyed by the creature maintaining it. */
  concentrationBy: Record<string, ConcentrationState | null>;
  /** Death-save counters and terminal state, keyed by combatant id. */
  deathSaves: Record<string, DeathSaveState>;
  /** Append-only, serializable history of combat outcomes. */
  eventLog: CombatEvent[];
}

export type SessionResult =
  | { ok: true; session: CombatSession }
  | { ok: false; session: CombatSession; reason: string };

function assertMap(map: BattleMap): void {
  if (!Number.isInteger(map.width) || map.width < 1 || !Number.isInteger(map.height) || map.height < 1) {
    throw new RangeError("Map width and height must be positive integers");
  }
}

function isInside(point: Point, map: BattleMap): boolean {
  return Number.isInteger(point.x) && Number.isInteger(point.y) &&
    point.x >= 0 && point.y >= 0 && point.x < map.width && point.y < map.height;
}

function samePoint(a: Point, b: Point): boolean {
  return a.x === b.x && a.y === b.y;
}

function syncInitiativeCreatures(session: CombatSession, combatants: Record<string, CombatantState>): CombatState {
  return {
    ...session.combat,
    order: session.combat.order.map((entry) => ({
      ...entry,
      creature: combatants[entry.creature.id].creature,
    })),
  };
}

export function createCombatSession(
  map: BattleMap,
  setups: CombatantSetup[],
  random: RandomSource = Math.random,
): CombatSession {
  assertMap(map);
  if (setups.length < 2) throw new Error("Combat requires at least two combatants");

  const combatants: Record<string, CombatantState> = {};
  for (const setup of setups) {
    const id = setup.creature.id;
    if (!id.trim()) throw new Error("Combatant id is required");
    if (combatants[id]) throw new Error(`Duplicate combatant id: ${id}`);
    if (!isInside(setup.position, map)) throw new Error(`Combatant ${id} is outside the map`);
    if (Object.values(combatants).some((item) => samePoint(item.position, setup.position))) {
      throw new Error(`Two combatants cannot occupy the same cell: ${setup.position.x},${setup.position.y}`);
    }
    combatants[id] = {
      creature: setup.creature,
      entityType: setup.entityType ?? "player",
      team: setup.team,
      position: { ...setup.position },
      damageTraits: {
        resistance: [...(setup.damageTraits?.resistance ?? [])],
        vulnerability: [...(setup.damageTraits?.vulnerability ?? [])],
        immunity: [...(setup.damageTraits?.immunity ?? [])],
      },
    };
  }

  const combat = startCombat(setups.map((item) => item.creature), random);
  const activeCreature = getCurrentTurn(combat).creature;
  return {
    combat,
    map: { ...map, terrain: { ...(map.terrain ?? {}) }, occupied: undefined },
    combatants,
    turnResources: startCreatureTurn(activeCreature),
    reactionUsedBy: Object.fromEntries(setups.map(({ creature }) => [creature.id, false])),
    concentrationBy: Object.fromEntries(setups.map(({ creature }) => [creature.id, null])),
    deathSaves: Object.fromEntries(
      setups
        .filter((setup) => (setup.entityType ?? "player") === "player")
        .map(({ creature }) => [creature.id, createDeathSaveState()]),
    ),
    eventLog: appendCombatEvents([], [{
      type: "combat_started", ...eventContext(combat.round, combat.turnIndex),
      message: `Combat started with ${setups.length} combatants`,
      data: { combatantCount: setups.length },
    }]),
  };
}

export function getActiveCombatant(session: CombatSession): CombatantState {
  const activeId = getCurrentTurn(session.combat).creature.id;
  const active = session.combatants[activeId];
  if (!active) throw new Error(`Active combatant not found: ${activeId}`);
  return active;
}

/** Grid distance in feet using the 5e diagonal rule (one diagonal square = 5 feet). */
export function getCombatGridDistance(a: Point, b: Point): number {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) * 5;
}

export interface OpportunityAttackCheck {
  eligible: boolean;
  reason?:
    | "combatant_not_found"
    | "not_hostile"
    | "target_not_leaving_reach"
    | "cannot_see_target"
    | "disengaged"
    | "incapacitated"
    | "reaction_already_used"
    | "weapon_not_found"
    | "weapon_not_melee";
}

/** Checks the 2014 opportunity-attack trigger without consuming a reaction. */
export function checkOpportunityAttack(
  session: CombatSession,
  attackerId: string,
  moverId: string,
  from: Point,
  to: Point,
  options: { canSeeTarget?: boolean; disengaged?: boolean } = {},
): OpportunityAttackCheck {
  const attacker = session.combatants[attackerId];
  const mover = session.combatants[moverId];
  if (!attacker || !mover) return { eligible: false, reason: "combatant_not_found" };
  if (attackerId === moverId || !attacker.team || !mover.team || attacker.team === mover.team) {
    return { eligible: false, reason: "not_hostile" };
  }
  if (!samePoint(mover.position, from)) return { eligible: false, reason: "target_not_leaving_reach" };
  const reach = getMeleeReach(attacker.creature.weapons ?? []);
  if (getCombatGridDistance(from, attacker.position) > reach ||
      getCombatGridDistance(to, attacker.position) <= reach) {
    return { eligible: false, reason: "target_not_leaving_reach" };
  }
  if (options.canSeeTarget === false) return { eligible: false, reason: "cannot_see_target" };
  if (options.disengaged) return { eligible: false, reason: "disengaged" };
  if (isIncapacitated(attacker.creature) || attacker.creature.hitPoints <= 0) {
    return { eligible: false, reason: "incapacitated" };
  }
  if (session.reactionUsedBy[attackerId]) return { eligible: false, reason: "reaction_already_used" };
  return { eligible: true };
}

function getMeleeReach(weapons: CreatureWeapon[]): number {
  return weapons.filter((weapon) => weapon.weaponType !== "ranged")
    .reduce((reach, weapon) => Math.max(reach, weapon.reachFeet), 0);
}

export type OpportunityAttackResult = SessionResult & {
  attack?: ReturnType<typeof resolveWeaponAttack>;
};

/** Resolves a qualifying off-turn opportunity attack and spends that creature's reaction. */
export function resolveOpportunityAttack(
  session: CombatSession,
  attackerId: string,
  moverId: string,
  from: Point,
  to: Point,
  weaponId: string,
  options: { canSeeTarget?: boolean; disengaged?: boolean } = {},
  random: RandomSource = Math.random,
): OpportunityAttackResult {
  const attacker = session.combatants[attackerId];
  const target = session.combatants[moverId];
  if (!attacker || !target) return { ok: false, session, reason: "combatant_not_found" };
  const selectedWeapon = attacker.creature.weapons?.find((weapon) => weapon.id === weaponId);
  if (!selectedWeapon) return { ok: false, session, reason: "weapon_not_found" };
  if (selectedWeapon.weaponType === "ranged") return { ok: false, session, reason: "weapon_not_melee" };
  const check = checkOpportunityAttack(session, attackerId, moverId, from, to, options);
  if (!check.eligible) return { ok: false, session, reason: check.reason ?? "opportunity_attack_not_available" };
  if (getCombatGridDistance(from, attacker.position) > selectedWeapon.reachFeet ||
      getCombatGridDistance(to, attacker.position) <= selectedWeapon.reachFeet) {
    return { ok: false, session, reason: "target_not_leaving_reach" };
  }
  const resources = startCreatureTurn(attacker.creature);
  const reaction = spendReaction({ ...resources, reactionUsed: false }, attacker.creature);
  if (!reaction.ok) return { ok: false, session, reason: reaction.reason };
  const weapon = {
    name: selectedWeapon.name, damageDice: selectedWeapon.damageDice,
    damageType: selectedWeapon.damageType, ability: selectedWeapon.ability,
    finesse: selectedWeapon.finesse,
  };
  const attack = resolveWeaponAttack(attacker.creature, target.creature, weapon, {
    proficient: selectedWeapon.proficient, targetDamageTraits: target.damageTraits,
  }, random);
  let updatedTargetCreature = attack.target;
  let droppedToZero = false;
  let deathSaveState: DeathSaveState | undefined;

  if (target.entityType === "player") {
    const lifecycle = applyDamageLifecycle(
      target.creature, attack.target, attack.damageReceived, attack.critical,
      session.deathSaves?.[moverId] ?? createDeathSaveState(), attack.overkillDamage,
    );
    updatedTargetCreature = lifecycle.creature;
    droppedToZero = lifecycle.droppedToZero;
    deathSaveState = lifecycle.deathSaveState;
  }

  const nextCombatants = {
    ...session.combatants,
    [moverId]: { ...target, creature: updatedTargetCreature },
  };
  const eventBase = eventContext(session.combat.round, session.combat.turnIndex);
  const additions: CombatEventInput[] = [{
    type: "attack", ...eventBase, actorId: attackerId, targetId: moverId,
    message: `${attacker.creature.name} makes an opportunity attack against ${target.creature.name}`,
    data: { weapon: selectedWeapon.name, hit: attack.hit, critical: attack.critical, naturalRoll: attack.naturalRoll },
  }];
  if (attack.damageReceived > 0) additions.push({ type: "damage", ...eventBase, actorId: attackerId, targetId: moverId,
    message: `${target.creature.name} takes ${attack.damageReceived} damage`, data: { amount: attack.damageApplied, received: attack.damageReceived } });
  if (droppedToZero) additions.push({ type: "unconscious", ...eventBase, targetId: moverId, message: `${target.creature.name} falls unconscious` });
  if (deathSaveState?.status === "dead") additions.push({ type: "death", ...eventBase, targetId: moverId, message: `${target.creature.name} dies` });
  return {
    ok: true, attack,
    session: {
      ...session, combatants: nextCombatants,
      combat: syncInitiativeCreatures(session, nextCombatants),
      deathSaves: deathSaveState ? { ...(session.deathSaves ?? {}), [moverId]: deathSaveState } : (session.deathSaves ?? {}),
      reactionUsedBy: { ...session.reactionUsedBy, [attackerId]: true },
      eventLog: appendCombatEvents(session.eventLog, additions),
    },
  };
}

/** Move the active creature along a proposed path; the engine validates every step. */
export function moveActiveCombatant(session: CombatSession, path: Point[]): SessionResult {
  const active = getActiveCombatant(session);
  if (path.length === 0 || !samePoint(path[0], active.position)) {
    return { ok: false, session, reason: "path_must_start_at_current_position" };
  }

  const occupied = Object.values(session.combatants)
    .filter((item) => item.creature.id !== active.creature.id)
    .map((item) => item.position);
  const mapForMovement: BattleMap = { ...session.map, occupied };
  const result = spendMovement(session.turnResources, active.creature, path, mapForMovement);
  if (!result.ok) return { ok: false, session, reason: result.reason };

  const nextCombatants = {
    ...session.combatants,
    [active.creature.id]: {
      ...active,
      position: { ...path[path.length - 1] },
    },
  };
  return {
    ok: true,
    session: { ...session, combatants: nextCombatants, turnResources: result.resources,
      eventLog: appendCombatEvents(session.eventLog, [{
        type: "movement", ...eventContext(session.combat.round, session.combat.turnIndex), actorId: active.creature.id,
        message: `${active.creature.name} moves to ${path[path.length - 1].x},${path[path.length - 1].y}`,
        data: { fromX: active.position.x, fromY: active.position.y, toX: path[path.length - 1].x, toY: path[path.length - 1].y },
      }]),
    },
  };
}

/** Resolves one action-based weapon attack by the active creature. */
export function attackWithWeapon(
  session: CombatSession,
  targetCreatureId: string,
  weapon: Weapon,
  options: Omit<AttackOptions, "targetDamageTraits"> = {},
  random: RandomSource = Math.random,
): SessionResult & { attack?: ReturnType<typeof resolveWeaponAttack> } {
  const attacker = getActiveCombatant(session);
  const target = session.combatants[targetCreatureId];
  if (!target) return { ok: false, session, reason: "target_not_found" };
  if (targetCreatureId === attacker.creature.id) return { ok: false, session, reason: "cannot_attack_self" };
  if ((session.deathSaves?.[targetCreatureId]?.status ?? "unconscious") === "dead") {
    return { ok: false, session, reason: "target_dead" };
  }

  const resourceResult = spendAction(session.turnResources, attacker.creature, "attack");
  if (!resourceResult.ok) return { ok: false, session, reason: resourceResult.reason };

  const attack = resolveWeaponAttack(
    attacker.creature,
    target.creature,
    weapon,
    { ...options, targetDamageTraits: target.damageTraits },
    random,
  );
  let updatedTargetCreature = attack.target;
  let droppedToZero = false;
  let deathSaveState: DeathSaveState | undefined;

  if (target.entityType === "player") {
    const lifecycle = applyDamageLifecycle(
      target.creature, attack.target, attack.damageReceived, attack.critical,
      session.deathSaves?.[targetCreatureId] ?? createDeathSaveState(), attack.overkillDamage,
    );
    updatedTargetCreature = lifecycle.creature;
    droppedToZero = lifecycle.droppedToZero;
    deathSaveState = lifecycle.deathSaveState;
  }

  const nextCombatants = {
    ...session.combatants,
    [targetCreatureId]: { ...target, creature: updatedTargetCreature },
  };
  const nextDeathSaves = deathSaveState
    ? { ...(session.deathSaves ?? {}), [targetCreatureId]: deathSaveState }
    : (session.deathSaves ?? {});
  const eventBase = eventContext(session.combat.round, session.combat.turnIndex);
  const additions: CombatEventInput[] = [{
    type: "attack", ...eventBase, actorId: attacker.creature.id, targetId: targetCreatureId,
    message: `${attacker.creature.name} attacks ${target.creature.name} with ${weapon.name}`,
    data: { hit: attack.hit, critical: attack.critical, naturalRoll: attack.naturalRoll, attackTotal: attack.attackTotal },
  }];
  if (attack.damageReceived > 0) additions.push({ type: "damage", ...eventBase, actorId: attacker.creature.id, targetId: targetCreatureId,
    message: `${target.creature.name} takes ${attack.damageReceived} damage`, data: { amount: attack.damageApplied, received: attack.damageReceived } });
  if (droppedToZero) additions.push({ type: "unconscious", ...eventBase, targetId: targetCreatureId, message: `${target.creature.name} falls unconscious` });
  if (deathSaveState?.status === "dead") additions.push({ type: "death", ...eventBase, targetId: targetCreatureId, message: `${target.creature.name} dies` });
  const nextSession: CombatSession = {
    ...session,
    combatants: nextCombatants,
    combat: syncInitiativeCreatures(session, nextCombatants),
    turnResources: resourceResult.resources,
    deathSaves: nextDeathSaves,
    eventLog: appendCombatEvents(session.eventLog, additions),
  };
  return { ok: true, session: nextSession, attack };
}

/** Stabilizes a downed combatant without consuming an action; caller validates the Medicine check or feature. */
export function stabilizeCombatant(session: CombatSession, creatureId: string): SessionResult {
  const target = session.combatants[creatureId];
  if (!target) return { ok: false, session, reason: "combatant_not_found" };
  if (target.entityType !== "player") {
    return { ok: false, session, reason: "target_does_not_use_death_saves" };
  }
  try {
    const result = stabilizeCreature(target.creature, session.deathSaves[creatureId] ?? createDeathSaveState());
    const nextCombatants = { ...session.combatants, [creatureId]: { ...target, creature: result.creature } };
    return {
      ok: true,
      session: {
        ...session,
        combatants: nextCombatants,
        combat: syncInitiativeCreatures(session, nextCombatants),
        deathSaves: { ...session.deathSaves, [creatureId]: result.state },
        eventLog: appendCombatEvents(session.eventLog, [{
          type: "stabilized", ...eventContext(session.combat.round, session.combat.turnIndex), targetId: creatureId,
          message: `${target.creature.name} is stabilized`,
        }]),
      },
    };
  } catch (error) {
    return { ok: false, session, reason: error instanceof Error ? error.message : "stabilization_failed" };
  }
}

/** End the current turn, then make a death save if the next combatant starts at 0 HP. */
export function endActiveTurn(session: CombatSession, random: RandomSource = Math.random): CombatSession {
  const nextCombat = advanceTurn(session.combat);
  const nextCreature = getCurrentTurn(nextCombat).creature;
  let nextCombatants = session.combatants;
  let nextDeathSaves = session.deathSaves ?? {};
  const additions: CombatEventInput[] = [{ type: "turn_ended", ...eventContext(session.combat.round, session.combat.turnIndex), actorId: getCurrentTurn(session.combat).creature.id, message: `${getCurrentTurn(session.combat).creature.name} ends their turn` }];
  const target = nextCombatants[nextCreature.id];
  if (target && target.entityType === "player" && target.creature.hitPoints <= 0) {
    const state = nextDeathSaves[nextCreature.id] ?? createDeathSaveState();
    const result = resolveDeathSavingThrow(target.creature, state, random);
    nextCombatants = {
      ...nextCombatants,
      [nextCreature.id]: { ...target, creature: result.creature },
    };
    nextDeathSaves = { ...nextDeathSaves, [nextCreature.id]: result.state };
    additions.push({ type: "death_save", ...eventContext(nextCombat.round, nextCombat.turnIndex), targetId: nextCreature.id,
      message: `${target.creature.name} makes a death saving throw: ${result.outcome}`,
      data: { roll: result.roll, successes: result.state.successes, failures: result.state.failures, status: result.state.status } });
    if (result.outcome === "critical_success") additions.push({ type: "recovered", ...eventContext(nextCombat.round, nextCombat.turnIndex), targetId: nextCreature.id, message: `${target.creature.name} regains consciousness with 1 HP` });
    if (result.outcome === "dead") additions.push({ type: "death", ...eventContext(nextCombat.round, nextCombat.turnIndex), targetId: nextCreature.id, message: `${target.creature.name} dies` });
    if (result.outcome === "stable") additions.push({ type: "stabilized", ...eventContext(nextCombat.round, nextCombat.turnIndex), targetId: nextCreature.id, message: `${target.creature.name} is stabilized` });
  }
  return {
    ...session,
    combat: {
      ...nextCombat,
      order: nextCombat.order.map((entry) => ({
        ...entry,
        creature: nextCombatants[entry.creature.id]?.creature ?? entry.creature,
      })),
    },
    combatants: nextCombatants,
    deathSaves: nextDeathSaves,
    turnResources: startCreatureTurn(nextCombatants[nextCreature.id]?.creature ?? nextCreature),
    reactionUsedBy: { ...session.reactionUsedBy, [nextCreature.id]: false },
    eventLog: appendCombatEvents(session.eventLog, additions),
  };
}
