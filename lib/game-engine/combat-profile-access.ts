/** Campaign masters may manage every combat sheet; players may manage only their assigned character. */
export interface CombatProfileMembership {
  role: string | null;
  character_id: string | null;
}

export function canManageCharacterCombatProfile(
  membership: CombatProfileMembership | null | undefined,
  characterId: string,
): boolean {
  if (!membership) return false;
  return membership.role === "master" || membership.character_id === characterId;
}
