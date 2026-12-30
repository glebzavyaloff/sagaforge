import { createServerClient } from "@/lib/supabase/server";
import type { CharacterInventory } from "@/lib/game-engine/inventory";
import type { PlayerCombatProfile } from "@/lib/game-engine/player-character-adapter";

export interface CharacterInventoryRow {
  character_id: string;
  campaign_id: string;
  items: CharacterInventory["items"];
  updated_by: string;
  created_at: string;
  updated_at: string;
}

export async function getCharacterInventory(characterId: string): Promise<CharacterInventoryRow | null> {
  const supabase = createServerClient();
  const { data, error } = await supabase
    .from("character_inventories")
    .select("character_id, campaign_id, items, updated_by, created_at, updated_at")
    .eq("character_id", characterId)
    .maybeSingle();
  if (error) throw error;
  return data as CharacterInventoryRow | null;
}

export interface SaveCharacterInventoryAndCombatProfileResult {
  inventory: CharacterInventoryRow;
  combatProfile: {
    character_id: string;
    campaign_id: string;
    profile: PlayerCombatProfile;
    profile_version: number;
    updated_by: string;
    created_at: string;
    updated_at: string;
  } | null;
}

/** Persist inventory and its equipment-derived combat profile in one transaction. */
export async function saveCharacterInventoryAndCombatProfileAtomic(
  characterId: string,
  campaignId: string,
  userId: string,
  inventory: CharacterInventory,
  combatProfile: PlayerCombatProfile | null,
): Promise<SaveCharacterInventoryAndCombatProfileResult> {
  const supabase = createServerClient();
  const { data, error } = await supabase.rpc("save_character_inventory_and_combat_profile_atomic", {
    p_character_id: characterId,
    p_campaign_id: campaignId,
    p_user_id: userId,
    p_items: inventory.items,
    p_profile: combatProfile,
  });
  if (error) throw error;
  if (!data || typeof data !== "object" || !("inventory" in data)) {
    throw new Error("Database returned an invalid inventory save result");
  }
  return data as SaveCharacterInventoryAndCombatProfileResult;
}

export interface CharacterWalletRow {
  character_id: string;
  campaign_id: string;
  gold: number;
  updated_by: string;
  created_at: string;
  updated_at: string;
}

export async function getCharacterWallet(characterId: string): Promise<CharacterWalletRow | null> {
  const supabase = createServerClient();
  const { data, error } = await supabase
    .from("character_wallets")
    .select("character_id, campaign_id, gold, updated_by, created_at, updated_at")
    .eq("character_id", characterId)
    .maybeSingle();
  if (error) throw error;
  return data as CharacterWalletRow | null;
}
