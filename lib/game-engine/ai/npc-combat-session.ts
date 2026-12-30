import "server-only";

import type { Creature } from "../creature";
import type { CombatSession } from "../game-loop";
import type { BattleMap } from "../movement";
import type { DamageTraits, DamageType } from "../effects/damage";
import { getCombatantSide } from "../combatant-status";
import { createDeathSaveState, type DeathSaveState } from "../death-saves";
import type { ConcentrationState } from "../spellcasting";

type UnknownRecord = Record<string, unknown>;

export type NpcSessionSource = {
  id: string;
  active_combatant_id: string | null;
  current_round: number | null;
  map_width: number;
  map_height: number;
  map_terrain: unknown;
};

export type NpcCombatantSource = {
  id: string;
  entity_type: "player" | "monster" | "npc";
  stat_block: unknown;
  position_x: number;
  position_y: number;
  initiative: number | null;
  initiative_order: number | null;
  resources: unknown;
};

function asRecord(value: unknown): UnknownRecord {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as UnknownRecord
    : {};
}

function readDamageTraits(value: unknown): DamageTraits {
  const input = asRecord(value);
  const allowed = new Set<DamageType>([
    "acid", "bludgeoning", "cold", "fire", "force", "lightning",
    "necrotic", "piercing", "poison", "psychic", "radiant",
    "slashing", "thunder",
  ]);

  const output: DamageTraits = {};

  for (const key of ["resistance", "vulnerability", "immunity"] as const) {
    if (Array.isArray(input[key])) {
      output[key] = input[key].filter(
        (item): item is DamageType =>
          typeof item === "string" && allowed.has(item as DamageType),
      );
    }
  }

  return output;
}

function readDeathSaveState(value: unknown): DeathSaveState {
  const state = asRecord(value);

  if (
    Number.isInteger(state.successes) &&
    Number(state.successes) >= 0 &&
    Number(state.successes) <= 3 &&
    Number.isInteger(state.failures) &&
    Number(state.failures) >= 0 &&
    Number(state.failures) <= 3 &&
    ["active", "unconscious", "stable", "dead"].includes(String(state.status))
  ) {
    return state as unknown as DeathSaveState;
  }

  return createDeathSaveState();
}

function readConcentration(value: unknown): ConcentrationState | null {
  const state = asRecord(value);

  if (
    typeof state.spellId === "string" &&
    typeof state.spellName === "string" &&
    typeof state.startedByCreatureId === "string"
  ) {
    return state as unknown as ConcentrationState;
  }

  return null;
}

function readCreature(row: NpcCombatantSource, currentTurnKey: string): Creature {
  const statBlock = asRecord(row.stat_block);

  if (
    typeof statBlock.name !== "string" ||
    typeof statBlock.hitPoints !== "number" ||
    !Number.isFinite(statBlock.hitPoints) ||
    typeof statBlock.maxHitPoints !== "number" ||
    !Number.isFinite(statBlock.maxHitPoints) ||
    typeof statBlock.speed !== "number" ||
    !Number.isFinite(statBlock.speed) ||
    typeof statBlock.armorClass !== "number" ||
    !Number.isFinite(statBlock.armorClass)
  ) {
    throw new Error(`Invalid creature stat block: ${row.id}`);
  }

  // Database combatant ID is authoritative for engine identity.
  // AI-only spell metadata is copied from persisted resources.
  // It is never written back as part of the creature stat block.
  const resources = asRecord(row.resources);

  return {
    ...statBlock,
    id: row.id,
    aiSpellcasting: resources.spellcasting,
    aiSpellSlots: resources.spell_slots,
    aiSpellFocusAvailable:
      typeof resources.spell_focus_item_id === "string" &&
      resources.spell_focus_item_id.trim().length > 0,
    aiBonusActionSpellUsed:
      resources.bonus_action_spell_turn_key === currentTurnKey,
    aiLeveledActionSpellUsed:
      resources.leveled_action_spell_turn_key === currentTurnKey,
  } as unknown as Creature;
}

function readResources(value: unknown): UnknownRecord {
  return asRecord(value);
}

function readFiniteResource(
  resources: UnknownRecord,
  key: string,
  fallback: number,
): number {
  const value = resources[key];
  if (value === undefined || value === null) return fallback;

  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) {
    throw new Error(`Invalid combat resource: ${key}`);
  }

  return number;
}

export function restoreNpcCombatSession(
  source: NpcSessionSource,
  rows: NpcCombatantSource[],
): CombatSession {
  if (!source.id || !source.active_combatant_id) {
    throw new Error("Combat session has no active combatant");
  }

  if (
    !Number.isInteger(source.map_width) || source.map_width < 1 ||
    !Number.isInteger(source.map_height) || source.map_height < 1
  ) {
    throw new Error("Invalid combat map dimensions");
  }

  if (!Number.isInteger(source.current_round) || Number(source.current_round) < 1) {
    throw new Error("Invalid combat round");
  }

  if (rows.length < 2) {
    throw new Error("Combat requires at least two combatants");
  }

  const ids = new Set<string>();

  for (const row of rows) {
    if (!row.id || ids.has(row.id)) {
      throw new Error(`Missing or duplicate combatant ID: ${row.id}`);
    }
    ids.add(row.id);

    if (
      !Number.isInteger(row.position_x) ||
      !Number.isInteger(row.position_y) ||
      row.position_x < 0 || row.position_y < 0 ||
      row.position_x >= source.map_width ||
      row.position_y >= source.map_height
    ) {
      throw new Error(`Invalid combatant position: ${row.id}`);
    }

    if (
      !Number.isInteger(row.initiative_order) ||
      row.initiative_order === null
    ) {
      throw new Error(`Missing initiative order: ${row.id}`);
    }

    if (row.entity_type !== "player" &&
        row.entity_type !== "monster" &&
        row.entity_type !== "npc") {
      throw new Error(`Invalid combatant type: ${row.id}`);
    }
  }

  const ordered = [...rows].sort(
    (a, b) => Number(a.initiative_order) - Number(b.initiative_order),
  );

  const activeIndex = ordered.findIndex(
    (row) => row.id === source.active_combatant_id,
  );

  if (activeIndex < 0) {
    throw new Error("Active combatant is missing from initiative order");
  }

  const combatants: CombatSession["combatants"] = {};
  const resourcesById = new Map<string, UnknownRecord>();

  for (const row of rows) {
    const resources = readResources(row.resources);
    resourcesById.set(row.id, resources);

    combatants[row.id] = {
      creature: readCreature(
        row,
        `${source.current_round}:${activeIndex}:${row.id}`,
      ),
      entityType: row.entity_type,
      team: getCombatantSide({
        entityType: row.entity_type,
        combatSide: resources.combat_side,
      }),
      position: { x: row.position_x, y: row.position_y },
      damageTraits: readDamageTraits(asRecord(row.stat_block).damageTraits),
    };
  }

  const activeRow = ordered[activeIndex];
  const activeResources = resourcesById.get(activeRow.id)!;
  const activeCreature = combatants[activeRow.id].creature;

  const movementUsed = readFiniteResource(activeResources, "movement_used", 0);
  const dashBonus = readFiniteResource(activeResources, "dash_bonus", 0);
  const dashCount = readFiniteResource(activeResources, "dash_count", 0);

  const movementRemaining = Math.max(
    0,
    activeCreature.speed + dashBonus - movementUsed,
  );

  const turnResources: CombatSession["turnResources"] = {
    creatureId: activeRow.id,
    actionUsed: activeResources.action_used === true,
    bonusActionUsed: activeResources.bonus_action_used === true,
    reactionUsed: activeResources.reaction_used === true,
    movementRemaining,
    dashCount,
  };

  const reactionUsedBy: Record<string, boolean> = {};
  const concentrationBy: Record<string, ConcentrationState | null> = {};
  const deathSaves: Record<string, DeathSaveState> = {};

  for (const row of rows) {
    const resources = resourcesById.get(row.id)!;

    reactionUsedBy[row.id] = resources.reaction_used === true;
    concentrationBy[row.id] = readConcentration(resources.concentration_spell);

    if (row.entity_type === "player") {
      deathSaves[row.id] = readDeathSaveState(resources.death_saves);
    }
  }

  const map: BattleMap = {
    width: source.map_width,
    height: source.map_height,
    terrain: asRecord(source.map_terrain) as BattleMap["terrain"],
    occupied: rows.map((row) => ({
      x: row.position_x,
      y: row.position_y,
    })),
  };

  return {
    combat: {
      round: Number(source.current_round),
      turnIndex: activeIndex,
      order: ordered.map((row) => ({
        creature: combatants[row.id].creature,
        roll: Number(row.initiative ?? 0),
        total: Number(row.initiative ?? 0),
      })),
    },
    map,
    combatants,
    turnResources,
    reactionUsedBy,
    concentrationBy,
    deathSaves,
    eventLog: [],
  };
}

import { getGameSession } from "@/lib/db/gameSessions";

/**
 * Loads and restores an already-running persisted combat.
 * Does not initialize a new combat or reset turn resources.
 */
export async function getNpcCombatSession(
  sessionId: string,
): Promise<CombatSession> {
  const game = await getGameSession(sessionId);

  if (!game) {
    throw new Error("Game session not found");
  }

  if (game.session.mode !== "combat" || game.session.status !== "active") {
    throw new Error("Game session is not an active combat");
  }

  const source: NpcSessionSource = {
    id: game.session.id,
    active_combatant_id: game.session.active_combatant_id,
    current_round: game.session.current_round,
    map_width: game.session.map_width,
    map_height: game.session.map_height,
    map_terrain: game.session.map_terrain,
  };

  const rows: NpcCombatantSource[] = game.combatants.map((row) => ({
    id: row.id,
    entity_type: row.entity_type as NpcCombatantSource["entity_type"],
    stat_block: row.stat_block,
    position_x: row.position_x,
    position_y: row.position_y,
    initiative: row.initiative,
    initiative_order: row.initiative_order,
    resources: row.resources,
  }));

  return restoreNpcCombatSession(source, rows);
}
