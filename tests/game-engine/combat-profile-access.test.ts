import { describe, expect, it } from "vitest";
import { canManageCharacterCombatProfile } from "@/lib/game-engine/combat-profile-access";

describe("canManageCharacterCombatProfile", () => {
  const characterId = "character-1";

  it("разрешает мастеру управлять листом любого персонажа кампании", () => {
    expect(canManageCharacterCombatProfile({ role: "master", character_id: null }, characterId)).toBe(true);
  });

  it("разрешает игроку управлять только назначенным ему персонажем", () => {
    expect(canManageCharacterCombatProfile({ role: "player", character_id: characterId }, characterId)).toBe(true);
  });

  it("запрещает игроку управлять чужим персонажем", () => {
    expect(canManageCharacterCombatProfile({ role: "player", character_id: "character-2" }, characterId)).toBe(false);
  });

  it("запрещает доступ участнику без назначенного персонажа", () => {
    expect(canManageCharacterCombatProfile({ role: "player", character_id: null }, characterId)).toBe(false);
  });

  it("запрещает доступ не участнику кампании", () => {
    expect(canManageCharacterCombatProfile(null, characterId)).toBe(false);
  });
});
