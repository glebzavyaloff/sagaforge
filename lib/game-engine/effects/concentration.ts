import { getSavingThrowBonus, type Creature } from "../creature";
import { rollDie } from "../combat";

export interface ConcentrationCheck {
  dc: number;
  roll: number;
  bonus: number;
  total: number;
  maintained: boolean;
}

/** 2014 5e: DC is 10 or half the damage taken, whichever is higher. */
export function getConcentrationDC(damageTaken: number): number {
  if (!Number.isInteger(damageTaken) || damageTaken < 0 || damageTaken > 9999) {
    throw new RangeError("Damage must be an integer between 0 and 9999");
  }
  return Math.max(10, Math.floor(damageTaken / 2));
}

export function checkConcentration(
  creature: Creature,
  damageTaken: number,
  random: () => number = Math.random,
): ConcentrationCheck {
  const dc = getConcentrationDC(damageTaken);
  const roll = rollDie(20, random);
  const bonus = getSavingThrowBonus(creature, "con");
  const total = roll + bonus;
  return { dc, roll, bonus, total, maintained: total >= dc };
}
