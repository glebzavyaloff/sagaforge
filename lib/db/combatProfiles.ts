import { createServerClient } from "@/lib/supabase/server";
import type { PlayerCombatProfile } from "@/lib/game-engine/player-character-adapter";

export interface CharacterCombatProfileRow {
  character_id: string;
  campaign_id: string;
  profile: PlayerCombatProfile;
  profile_version: number;
  updated_by: string;
  created_at: string;
  updated_at: string;
}

export async function getCharacterCombatProfile(characterId: string): Promise<CharacterCombatProfileRow | null> {
  const supabase = createServerClient();
  const { data, error } = await supabase
    .from("character_combat_profiles")
    .select("character_id, campaign_id, profile, profile_version, updated_by, created_at, updated_at")
    .eq("character_id", characterId)
    .maybeSingle();
  if (error) throw error;
  return data as CharacterCombatProfileRow | null;
}

export async function saveCharacterCombatProfile(
  characterId: string,
  campaignId: string,
  userId: string,
  profile: PlayerCombatProfile,
): Promise<CharacterCombatProfileRow> {
  const supabase = createServerClient();
  const { data, error } = await supabase
    .from("character_combat_profiles")
    .upsert({
      character_id: characterId,
      campaign_id: campaignId,
      profile,
      updated_by: userId,
    }, { onConflict: "character_id" })
    .select("character_id, campaign_id, profile, profile_version, updated_by, created_at, updated_at")
    .single();
  if (error) throw error;
  return data as CharacterCombatProfileRow;
}
