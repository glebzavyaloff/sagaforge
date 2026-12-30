import "server-only";

import type { Creature } from "../creature";
import type { CombatSession } from "../game-loop";
import type { Weapon } from "../combat";
import type { Ability } from "../creature";
import {
  getSpellSlotStateFromUnknown,
} from "../dnd5e2014/spell-catalog";
import type {
  SpellcastingProfile,
  SpellSlotState,
} from "../spellcasting";
import type {
  MonsterAttack,
  MonsterProfile,
  MonsterRole,
} from "./monster-tactics";

type UnknownRecord = Record<string, unknown>;

function asRecord(value: unknown): UnknownRecord {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as UnknownRecord
    : {};
}

function readRole(value: unknown): MonsterRole {
  if (
    value === "brute" ||
    value === "skirmisher" ||
    value === "artillery" ||
    value === "support"
  ) {
    return value;
  }

  return "brute";
}

function readWeapon(value: unknown): MonsterAttack | null {
  const row = asRecord(value);

  if (
    typeof row.id !== "string" ||
    typeof row.name !== "string" ||
    typeof row.damageDice !== "string" ||
    typeof row.damageType !== "string"
  ) {
    return null;
  }

  const weapon = {
    id: row.id,
    name: row.name,
    damageDice: row.damageDice,
    damageType: row.damageType,
    ability: row.ability,
    finesse: row.finesse === true,
    proficient: row.proficient === true,
    reachFeet: typeof row.reachFeet === "number" ? row.reachFeet : 5,
    rangeFeet: typeof row.rangeFeet === "number" ? row.rangeFeet : undefined,
    normalRangeFeet:
      typeof row.normalRangeFeet === "number" ? row.normalRangeFeet : undefined,
    longRangeFeet:
      typeof row.longRangeFeet === "number" ? row.longRangeFeet : undefined,
    weaponType: row.weaponType,
    light: row.light === true,
    hand: row.hand,
    ammunitionType: row.ammunitionType,
    loading: row.loading === true,
  } as unknown as Weapon;

  return {
    weaponId: row.id,
    weapon,
    reachFeet: typeof row.reachFeet === "number" ? row.reachFeet : 5,
    rangeFeet: typeof row.rangeFeet === "number" ? row.rangeFeet : undefined,
    proficient: row.proficient === true,
  };
}

function readSpellcasting(value: unknown): SpellcastingProfile | undefined {
  const row = asRecord(value);
  const abilities = new Set(["str", "dex", "con", "int", "wis", "cha"]);

  if (typeof row.ability !== "string" || !abilities.has(row.ability)) {
    return undefined;
  }

  const knownSpellIds = Array.isArray(row.knownSpellIds)
    ? row.knownSpellIds.filter(
        (id): id is string => typeof id === "string" && /^[a-z0-9-]{1,60}$/.test(id),
      )
    : [];

  const preparedSpellIds = Array.isArray(row.preparedSpellIds)
    ? row.preparedSpellIds.filter(
        (id): id is string => typeof id === "string" && /^[a-z0-9-]{1,60}$/.test(id),
      )
    : [];

  return {
    ability: row.ability as Ability,
    knownSpellIds,
    preparedSpellIds,
    ...(typeof row.spellAttackBonus === "number"
      ? { spellAttackBonus: row.spellAttackBonus }
      : {}),
    ...(typeof row.spellSaveDC === "number"
      ? { spellSaveDC: row.spellSaveDC }
      : {}),
    ...(typeof row.requiresPreparation === "boolean"
      ? { requiresPreparation: row.requiresPreparation }
      : {}),
    ...(typeof row.requiresKnownSpell === "boolean"
      ? { requiresKnownSpell: row.requiresKnownSpell }
      : {}),
  };
}

export function buildNpcMonsterProfiles(
  combatants: CombatSession["combatants"],
): MonsterProfile[] {
  return Object.values(combatants)
    .filter((combatant) =>
      combatant.entityType === "monster" || combatant.entityType === "npc"
    )
    .map((combatant) => {
      const creature = combatant.creature as Creature;
      const rawWeapons = Array.isArray(creature.weapons)
        ? creature.weapons
        : [];

      const attacks = rawWeapons
        .map(readWeapon)
        .filter((attack): attack is MonsterAttack => attack !== null);

      const creatureRecord = asRecord(creature);
      const spellcasting = readSpellcasting(creatureRecord.aiSpellcasting);
      const spellSlots: SpellSlotState | null =
        getSpellSlotStateFromUnknown(creatureRecord.aiSpellSlots);

      const spellIds = spellcasting
        ? [...new Set([
            ...spellcasting.knownSpellIds,
            ...spellcasting.preparedSpellIds,
          ])]
        : [];

      const hasMaterialFocus =
        creatureRecord.aiSpellFocusAvailable === true;

      return {
        creatureId: creature.id,
        faction: combatant.team ?? "neutral",
        role: readRole(creatureRecord.role),
        attacks,
        ...(spellcasting && spellSlots
          ? {
              spellcasting,
              spellSlots,
              spellIds,
              hasMaterialFocus,
              bonusActionSpellUsed:
                creatureRecord.aiBonusActionSpellUsed === true,
              leveledActionSpellUsed:
                creatureRecord.aiLeveledActionSpellUsed === true,
            }
          : {}),
      };
    });
}
