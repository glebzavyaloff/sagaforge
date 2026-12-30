import type { CreatureWeapon } from "./creature";

export type WeaponActionFailure =
  | "bonus_action_already_used"
  | "offhand_requires_light_melee_weapon"
  | "offhand_weapon_not_equipped"
  | "main_hand_attack_required"
  | "ammunition_unavailable"
  | "loading_already_used";

export function validateOffhandWeapon(
  weapons: CreatureWeapon[],
  weaponId: string,
  attacksUsed: number,
  hasQualifyingMainHandAttack: boolean,
  bonusActionUsed: boolean,
): WeaponActionFailure | null {
  if (bonusActionUsed) return "bonus_action_already_used";
  if (attacksUsed < 1 || !hasQualifyingMainHandAttack) return "main_hand_attack_required";
  const offhand = weapons.find((weapon) => weapon.id === weaponId);
  if (!offhand || offhand.hand !== "off") return "offhand_weapon_not_equipped";
  if ((offhand.weaponType ?? "melee") !== "melee" || offhand.light !== true) return "offhand_requires_light_melee_weapon";
  return null;
}

/** SagaForge house rule: all ammunition is unlimited for every weapon.
 * Keep the legacy helper signature so older callers remain source-compatible.
 */
export function validateAmmunition(
  _weapon: CreatureWeapon,
  _ammunition: unknown,
): { ok: true; remaining: number } {
  return { ok: true, remaining: -1 };
}

export function isLoadingWeaponAvailable(
  weapon: CreatureWeapon,
  turnKey: string,
  resources: Record<string, unknown>,
): boolean {
  if (!weapon.loading) return true;
  if (resources.loading_turn_key !== turnKey) return true;
  const used = resources.loading_weapon_ids;
  return !Array.isArray(used) || !used.includes(weapon.id);
}
