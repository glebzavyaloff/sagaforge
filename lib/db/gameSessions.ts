import { createServerClient } from "@/lib/supabase/server";

export type GameSessionStatus = "active" | "paused" | "completed";
export type GameSessionMode = "exploration" | "combat";

export interface CreateGameSessionInput {
  title?: string;
  mapWidth?: number;
  mapHeight?: number;
}

export interface GameSessionRow {
  id: string;
  campaign_id: string;
  created_by: string;
  title: string;
  status: GameSessionStatus;
  mode: GameSessionMode;
  map_width: number;
  map_height: number;
  map_terrain: Record<string, "normal" | "difficult" | "blocked">;
  current_round: number;
  state_version: number;
  created_at: string;
  updated_at: string;
}

export async function getCampaignMembership(campaignId: string, userId: string) {
  const supabase = createServerClient();
  const { data, error } = await supabase
    .from("campaign_members")
    .select("role, character_id")
    .eq("campaign_id", campaignId)
    .eq("user_id", userId)
    .maybeSingle();

  if (error) throw error;
  return data;
}

export async function getCampaignIdByCode(code: string): Promise<string | null> {
  const supabase = createServerClient();
  const { data, error } = await supabase
    .from("campaigns")
    .select("id")
    .eq("share_code", code)
    .maybeSingle();

  if (error) throw error;
  return data?.id ?? null;
}

export async function listGameSessions(campaignId: string) {
  const supabase = createServerClient();
  const { data, error } = await supabase
    .from("game_sessions")
    .select("id, campaign_id, created_by, title, status, mode, map_width, map_height, current_round, state_version, created_at, updated_at")
    .eq("campaign_id", campaignId)
    .order("created_at", { ascending: false });

  if (error) throw error;
  return data ?? [];
}

export async function createGameSession(
  campaignId: string,
  userId: string,
  input: CreateGameSessionInput,
): Promise<GameSessionRow> {
  const supabase = createServerClient();
  const { data, error } = await supabase
    .from("game_sessions")
    .insert({
      campaign_id: campaignId,
      created_by: userId,
      title: input.title?.trim() || "Игровая сессия",
      map_width: input.mapWidth ?? 20,
      map_height: input.mapHeight ?? 20,
    })
    .select("*")
    .single();

  if (error) throw error;
  return data as GameSessionRow;
}

export interface GameSessionCombatantContext {
  id: string;
  campaign_id: string;
  status: GameSessionStatus;
  mode: GameSessionMode;
  active_combatant_id: string | null;
  current_round: number;
  current_turn_index: number;
  map_width: number;
  map_height: number;
  state_version: number;
  map_terrain: Record<string, "normal" | "difficult" | "blocked">;
}

/** Fetch only the fields required to authorize and validate a combatant insertion or movement. */
export async function getGameSessionCombatantContext(
  sessionId: string,
): Promise<GameSessionCombatantContext | null> {
  const supabase = createServerClient();
  const { data, error } = await supabase
    .from("game_sessions")
    .select("id, campaign_id, status, mode, active_combatant_id, current_round, current_turn_index, map_width, map_height, map_terrain, state_version")
    .eq("id", sessionId)
    .maybeSingle();

  if (error) throw error;
  return data as GameSessionCombatantContext | null;
}

export async function getGameSession(sessionId: string) {
  const supabase = createServerClient();
  const { data: session, error: sessionError } = await supabase
    .from("game_sessions")
    .select("*")
    .eq("id", sessionId)
    .maybeSingle();

  if (sessionError) throw sessionError;
  if (!session) return null;

  const [combatantsResult, eventsResult] = await Promise.all([
    supabase
      .from("game_combatants")
      .select("*")
      .eq("session_id", sessionId)
      .order("initiative_order", { ascending: true, nullsFirst: false }),
    supabase
      .from("game_events")
      .select("id, sequence, state_version, actor_user_id, event_type, payload, created_at")
      .eq("session_id", sessionId)
      .order("sequence", { ascending: false })
      .limit(100),
  ]);

  if (combatantsResult.error) throw combatantsResult.error;
  if (eventsResult.error) throw eventsResult.error;

  const combatants = combatantsResult.data ?? [];
  const characterIds = [...new Set(
    combatants
      .filter((item) => item.entity_type === "player" && typeof item.character_id === "string")
      .map((item) => item.character_id as string),
  )];
  let currentProfiles = new Map<string, Record<string, unknown>>();
  let characterMetadata = new Map<string, { class_name: string; level: number }>();
  if (characterIds.length > 0) {
    const [profilesResult, charactersResult] = await Promise.all([
      supabase.from("character_combat_profiles").select("character_id, profile").in("character_id", characterIds),
      supabase.from("characters").select("id, class_name, level").in("id", characterIds),
    ]);
    if (profilesResult.error) throw profilesResult.error;
    if (charactersResult.error) throw charactersResult.error;
    currentProfiles = new Map(
      (profilesResult.data ?? []).map((row) => [row.character_id, row.profile as Record<string, unknown>]),
    );
    characterMetadata = new Map(
      (charactersResult.data ?? []).map((row) => [row.id, { class_name: row.class_name, level: row.level }]),
    );
  }

  // Existing sessions used to keep a stale equipment snapshot after the character
  // inventory was edited. Hydrate the equipment-derived fields from the canonical
  // combat profile while preserving live HP, conditions and other session state.
  const hydratedCombatants = combatants.map((combatant) => {
    if (combatant.entity_type !== "player" || !combatant.character_id) return combatant;
    const profile = currentProfiles.get(combatant.character_id);
    const metadata = characterMetadata.get(combatant.character_id);
    const resources = metadata ? {
      ...(combatant.resources ?? {}),
      character_class: metadata.class_name,
      character_level: metadata.level,
    } : combatant.resources;
    if (!profile || !combatant.stat_block || typeof combatant.stat_block !== "object") {
      return resources ? { ...combatant, resources } : combatant;
    }
    const statBlock = combatant.stat_block as Record<string, unknown>;
    return {
      ...combatant,
      ...(resources ? { resources } : {}),
      stat_block: {
        ...statBlock,
        ...(Array.isArray(profile.weapons) ? { weapons: profile.weapons } : {}),
        ...(typeof profile.armorClass === "number" ? { armorClass: profile.armorClass } : {}),
        ...(profile.attackProfile && typeof profile.attackProfile === "object"
          ? { attackProfile: profile.attackProfile }
          : {}),
        ...(typeof profile.twoWeaponFightingStyle === "boolean"
          ? { twoWeaponFightingStyle: profile.twoWeaponFightingStyle }
          : {}),
      },
    };
  });

  return {
    session,
    combatants: hydratedCombatants,
    recentEvents: (eventsResult.data ?? []).reverse(),
  };
}


export interface CampaignCharacterCombatRow {
  id: string;
  campaign_id: string;
  name: string;
  level: number;
  abilities: Record<string, unknown>;
  class_name: string;
  race_name: string;
  background_name: string;
}

/** Fetches the canonical generator character fields used by the player-combat adapter. */
export async function getCampaignCharacterForCombat(
  characterId: string,
): Promise<CampaignCharacterCombatRow | null> {
  const supabase = createServerClient();
  const { data, error } = await supabase
    .from("characters")
    .select("id, campaign_id, name, level, abilities, class_name, race_name, background_name")
    .eq("id", characterId)
    .maybeSingle();

  if (error) throw error;
  return data as CampaignCharacterCombatRow | null;
}

export interface AddGameCombatantInput {
  entityType: "player" | "monster" | "npc";
  name: string;
  characterId?: string | null;
  positionX: number;
  positionY: number;
  initiative?: number | null;
  initiativeOrder?: number | null;
  /** Must be created and validated by the server through createCreature(). */
  statBlock: import("@/lib/game-engine/creature").Creature;
  conditions?: string[];
  resources?: Record<string, unknown>;
}

export interface AddGameCombatantResult {
  combatant_id: string;
  state_version: number;
  sequence: number;
}

/**
 * Atomically adds a combatant, increments the session version, and appends an event.
 * The SQL function re-checks master membership and map occupancy under a row lock.
 */
export async function addGameCombatantAtomic(
  sessionId: string,
  expectedVersion: number,
  actorUserId: string,
  input: AddGameCombatantInput,
): Promise<AddGameCombatantResult> {
  const supabase = createServerClient();
  const { data, error } = await supabase.rpc("add_game_combatant_during_combat_atomic", {
    p_session_id: sessionId,
    p_expected_version: expectedVersion,
    p_actor_user_id: actorUserId,
    p_combatant: {
      entity_type: input.entityType,
      name: input.name,
      character_id: input.characterId ?? null,
      position_x: input.positionX,
      position_y: input.positionY,
      initiative: input.initiative ?? null,
      initiative_order: input.initiativeOrder ?? null,
      stat_block: input.statBlock,
      conditions: input.conditions ?? [],
      resources: input.resources ?? {},
    },
  });

  if (error) throw error;
  return data as AddGameCombatantResult;
}


export async function removeGameCombatantAtomic(input: {
  sessionId: string;
  combatantId: string;
  expectedVersion: number;
  actorUserId: string;
}) {
  const supabase = createServerClient();
  const { data, error } = await supabase.rpc("remove_game_combatant_atomic", {
    p_session_id: input.sessionId,
    p_combatant_id: input.combatantId,
    p_expected_version: input.expectedVersion,
    p_actor_user_id: input.actorUserId,
  });
  if (error) throw error;
  return data;
}


/** Synchronizes equipment-derived profile fields into every active session for a character. */
export async function syncActiveGameCombatantProfileAtomic(input: {
  characterId: string;
  campaignId: string;
  actorUserId: string;
  profile: Record<string, unknown>;
}) {
  const supabase = createServerClient();
  const { data, error } = await supabase.rpc("sync_active_game_combatant_profile_atomic", {
    p_character_id: input.characterId,
    p_campaign_id: input.campaignId,
    p_user_id: input.actorUserId,
    p_profile: input.profile,
  });
  if (error) throw error;
  return data as { synced_sessions: number };
}

export interface GameCombatantMovementRow {
  id: string;
  character_id: string | null;
  entity_type: "player" | "monster" | "npc";
  name: string;
  stat_block: import("@/lib/game-engine/creature").Creature;
  position_x: number;
  position_y: number;
  resources: Record<string, unknown>;
}

/** Loads the canonical combatant snapshots used to calculate a movement path. */
export async function getGameSessionCombatantsForMovement(
  sessionId: string,
): Promise<GameCombatantMovementRow[]> {
  const supabase = createServerClient();
  const { data, error } = await supabase
    .from("game_combatants")
    .select("id, character_id, entity_type, name, stat_block, position_x, position_y, resources")
    .eq("session_id", sessionId);
  if (error) throw error;
  return (data ?? []) as GameCombatantMovementRow[];
}

export interface MoveGameCombatantResult {
  combatant_id: string;
  position: { x: number; y: number };
  movement_cost: number;
  movement_used: number;
  movement_remaining: number;
  state_version: number;
  sequence: number;
}

/** Persists a server-validated move and its event in one database transaction. */
export async function moveGameCombatantAtomic(input: {
  sessionId: string;
  combatantId: string;
  expectedVersion: number;
  actorUserId: string;
  from: { x: number; y: number };
  to: { x: number; y: number };
  movementCost: number;
}): Promise<MoveGameCombatantResult> {
  const supabase = createServerClient();
  const { data, error } = await supabase.rpc("move_game_combatant_atomic", {
    p_session_id: input.sessionId,
    p_combatant_id: input.combatantId,
    p_expected_version: input.expectedVersion,
    p_actor_user_id: input.actorUserId,
    p_from_x: input.from.x,
    p_from_y: input.from.y,
    p_to_x: input.to.x,
    p_to_y: input.to.y,
    p_movement_cost: input.movementCost,
  });
  if (error) throw error;
  return data as MoveGameCombatantResult;
}

export interface GameSessionInitiativeCombatant {
  id: string;
  entity_type: "player" | "monster" | "npc";
  resources: Record<string, unknown> | null;
  stat_block: import("@/lib/game-engine/creature").Creature;
}

/** Loads combatants in stable creation order before server-side initiative rolls. */
export async function getGameSessionInitiativeCombatants(
  sessionId: string,
): Promise<GameSessionInitiativeCombatant[]> {
  const supabase = createServerClient();
  const { data, error } = await supabase
    .from("game_combatants")
    .select("id, entity_type, resources, stat_block")
    .eq("session_id", sessionId)
    .order("created_at", { ascending: true })
    .order("id", { ascending: true });
  if (error) throw error;
  return (data ?? []) as GameSessionInitiativeCombatant[];
}

export async function startGameCombatAtomic(input: {
  sessionId: string;
  expectedVersion: number;
  actorUserId: string;
  initiative: Array<{ combatant_id: string; roll: number; total: number }>;
}) {
  const supabase = createServerClient();
  const { data, error } = await supabase.rpc("start_game_combat_atomic", {
    p_session_id: input.sessionId,
    p_expected_version: input.expectedVersion,
    p_actor_user_id: input.actorUserId,
    p_initiative: input.initiative,
  });
  if (error) throw error;
  return data;
}

export async function endGameTurnAtomic(input: {
  sessionId: string;
  expectedVersion: number;
  actorUserId: string;
}) {
  const supabase = createServerClient();
  const { data, error } = await supabase.rpc("end_game_turn_atomic", {
    p_session_id: input.sessionId,
    p_expected_version: input.expectedVersion,
    p_actor_user_id: input.actorUserId,
  });
  if (error) throw error;
  return data;
}


/** Ends combat when no living hostile monsters or enemy NPCs remain; defeated tokens stay as corpses. */
export async function finishGameCombatIfNoHostilesAtomic(input: {
  sessionId: string;
  expectedVersion: number;
  actorUserId: string;
}) {
  const supabase = createServerClient();
  const { data, error } = await supabase.rpc("finish_game_combat_if_no_hostiles_atomic", {
    p_session_id: input.sessionId,
    p_expected_version: input.expectedVersion,
    p_actor_user_id: input.actorUserId,
  });
  if (error) throw error;
  return data as { combat_ended: boolean; state_version: number; sequence?: number; living_hostiles: number; defeated_hostiles?: number };
}
