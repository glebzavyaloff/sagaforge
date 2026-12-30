import type { CreatureWeapon } from "@/lib/game-engine/creature";

export interface WeaponTemplate {
  key: string;
  name: string;
  weapon: Omit<CreatureWeapon, "id" | "name" | "proficient" | "hand">;
}

/** A starter set of SRD-style 5e (2014) weapon templates for manual inventory entry. */
export const DND5E_2014_WEAPON_TEMPLATES: WeaponTemplate[] = [
  { key: "dagger", name: "Кинжал", weapon: { damageDice: "1d4", damageType: "piercing", ability: "dex", finesse: true, reachFeet: 5, rangeFeet: 60, normalRangeFeet: 20, longRangeFeet: 60, weaponType: "melee", light: true } },
  { key: "shortsword", name: "Короткий меч", weapon: { damageDice: "1d6", damageType: "piercing", ability: "dex", finesse: true, reachFeet: 5, rangeFeet: 5, weaponType: "melee", light: true } },
  { key: "longsword", name: "Длинный меч", weapon: { damageDice: "1d8", damageType: "slashing", ability: "str", reachFeet: 5, rangeFeet: 5, weaponType: "melee" } },
  { key: "greatsword", name: "Двуручный меч", weapon: { damageDice: "2d6", damageType: "slashing", ability: "str", reachFeet: 5, rangeFeet: 5, weaponType: "melee" } },
  { key: "battleaxe", name: "Боевой топор", weapon: { damageDice: "1d8", damageType: "slashing", ability: "str", reachFeet: 5, rangeFeet: 5, weaponType: "melee" } },
  { key: "handaxe", name: "Ручной топор", weapon: { damageDice: "1d6", damageType: "slashing", ability: "str", reachFeet: 5, rangeFeet: 60, normalRangeFeet: 20, longRangeFeet: 60, weaponType: "melee", light: true } },
  { key: "spear", name: "Копьё", weapon: { damageDice: "1d6", damageType: "piercing", ability: "str", reachFeet: 5, rangeFeet: 60, normalRangeFeet: 20, longRangeFeet: 60, weaponType: "melee" } },
  { key: "mace", name: "Булава", weapon: { damageDice: "1d6", damageType: "bludgeoning", ability: "str", reachFeet: 5, rangeFeet: 5, weaponType: "melee" } },
  { key: "quarterstaff", name: "Боевой посох", weapon: { damageDice: "1d6", damageType: "bludgeoning", ability: "str", reachFeet: 5, rangeFeet: 5, weaponType: "melee" } },
  { key: "shortbow", name: "Короткий лук", weapon: { damageDice: "1d6", damageType: "piercing", ability: "dex", reachFeet: 5, rangeFeet: 320, normalRangeFeet: 80, longRangeFeet: 320, weaponType: "ranged", ammunitionType: "arrow" } },
  { key: "longbow", name: "Длинный лук", weapon: { damageDice: "1d8", damageType: "piercing", ability: "dex", reachFeet: 5, rangeFeet: 600, normalRangeFeet: 150, longRangeFeet: 600, weaponType: "ranged", ammunitionType: "arrow" } },
  { key: "light-crossbow", name: "Лёгкий арбалет", weapon: { damageDice: "1d8", damageType: "piercing", ability: "dex", reachFeet: 5, rangeFeet: 320, normalRangeFeet: 80, longRangeFeet: 320, weaponType: "ranged", ammunitionType: "bolt", loading: true } },
  { key: "heavy-crossbow", name: "Тяжёлый арбалет", weapon: { damageDice: "1d10", damageType: "piercing", ability: "dex", reachFeet: 5, rangeFeet: 400, normalRangeFeet: 100, longRangeFeet: 400, weaponType: "ranged", ammunitionType: "bolt", loading: true } },
];
