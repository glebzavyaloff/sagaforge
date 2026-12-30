import { describe, expect, it } from "vitest";
import { mapCombatantDatabaseError } from "@/lib/game-engine/combatant-api-errors";

describe("mapCombatantDatabaseError", () => {
  it.each([
    ["40001", 409],
    ["42501", 403],
    ["P0002", 404],
    ["55000", 409],
    ["23505", 409],
    ["22023", 400],
    ["22003", 400],
    ["22P02", 400],
  ])("maps PostgreSQL code %s to HTTP %i", (code, status) => {
    expect(mapCombatantDatabaseError({ code })).toMatchObject({ status });
  });

  it("does not expose unknown database errors as client errors", () => {
    expect(mapCombatantDatabaseError({ code: "08006", message: "secret connection detail" })).toBeNull();
    expect(mapCombatantDatabaseError(new Error("unknown"))).toBeNull();
  });
});
