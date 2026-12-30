import { applyDamage, type Creature } from "../creature";

export const DAMAGE_TYPES = [
  "acid", "bludgeoning", "cold", "fire", "force", "lightning",
  "necrotic", "piercing", "poison", "psychic", "radiant", "slashing", "thunder",
] as const;

export type DamageType = (typeof DAMAGE_TYPES)[number];
export type DamageTrait = "resistance" | "vulnerability" | "immunity";

export interface DamageTraits {
  resistance?: DamageType[];
  vulnerability?: DamageType[];
  immunity?: DamageType[];
}

export interface DamageResolution {
  creature: Creature;
  incomingDamage: number;
  adjustedDamage: number;
  damageApplied: number;
  damageReceived: number;
  overkillDamage: number;
  remainingHitPoints: number;
  resisted: boolean;
  vulnerable: boolean;
  immune: boolean;
}

/**
 * Resolves one damage instance using 2014 5e ordering:
 * immunity prevents damage; resistance and vulnerability cancel each other;
 * otherwise one applicable multiplier is applied. Fractions are rounded down.
 */
export function resolveDamage(
  creature: Creature,
  amount: number,
  type: DamageType,
  traits: DamageTraits = {},
): DamageResolution {
  if (!Number.isInteger(amount) || amount < 0 || amount > 9999) {
    throw new RangeError("Damage must be an integer between 0 and 9999");
  }

  const immune = traits.immunity?.includes(type) ?? false;
  const hasResistance = traits.resistance?.includes(type) ?? false;
  const hasVulnerability = traits.vulnerability?.includes(type) ?? false;
  const resisted = hasResistance && !hasVulnerability && !immune;
  const vulnerable = hasVulnerability && !hasResistance && !immune;

  const adjustedDamage = immune
    ? 0
    : resisted
      ? Math.floor(amount / 2)
      : vulnerable
        ? amount * 2
        : amount;

  const result = applyDamage(creature, adjustedDamage);
  return {
    creature: result.creature,
    incomingDamage: amount,
    adjustedDamage,
    damageApplied: result.amountApplied,
    damageReceived: adjustedDamage,
    overkillDamage: Math.max(
      0,
      adjustedDamage - creature.temporaryHitPoints - creature.hitPoints,
    ),
    remainingHitPoints: result.remaining,
    resisted,
    vulnerable,
    immune,
  };
}
