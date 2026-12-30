import type { PlayerCombatProfile } from "@/lib/game-engine/player-character-adapter";
import { getEquippedInventoryWeapons, type CharacterInventory } from "@/lib/game-engine/inventory";
import { calculateEquippedArmorClass } from "@/lib/game-engine/dnd5e2014/equipment";
import { getDnd5e2014AttacksPerAction } from "@/lib/game-engine/dnd5e2014/initial-combat-profile";
import { parsePlayerCombatProfile } from "@/lib/game-engine/player-character-adapter";

export interface CombatProfileSyncCharacter {
  class_name: string;
  level: number;
  abilities: Record<string, unknown>;
}

/**
 * Rebuilds the equipment-derived part of a player combat profile from inventory
 * and class progression. Mutable combat state (HP, temporary HP and
 * proficiencies) remains owned by the saved combat profile.
 */
export function synchronizePlayerCombatProfile(
  profileValue: unknown,
  character: CombatProfileSyncCharacter,
  inventory: CharacterInventory,
): PlayerCombatProfile {
  const profile = parsePlayerCombatProfile(profileValue);
  const equippedWeapons = getEquippedInventoryWeapons(inventory).map((weapon) => {
    // SagaForge house rule: all ammunition is unlimited, including crossbow bolts.
    const unlimitedAmmoWeapon = { ...weapon };
    delete unlimitedAmmoWeapon.ammunitionType;
    return unlimitedAmmoWeapon;
  });
  return parsePlayerCombatProfile({
    ...profile,
    weapons: equippedWeapons,
    armorClass: calculateEquippedArmorClass(character, inventory),
    // Player Extra Attack comes from class/level, never a monster Multiattack routine.
    attackProfile: {
      attacksPerAction: getDnd5e2014AttacksPerAction(character.class_name, character.level),
    },
  });
}
