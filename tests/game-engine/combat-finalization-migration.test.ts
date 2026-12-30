import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  new URL("../../supabase/migrations/20261228210000_update26_combat_lifecycle.sql", import.meta.url),
  "utf8",
);

describe("combat finalization migration", () => {
  it("counts monsters as hostiles", () => {
    expect(migration).toMatch(/gc\.entity_type\s*=\s*'monster'/);
  });

  it("counts only enemy NPCs as hostiles", () => {
    expect(migration).toMatch(/gc\.entity_type\s*=\s*'npc'/);
    expect(migration).toMatch(/gc\.resources->>'combat_side'\s*=\s*'enemy'/);
  });

  it("does not finish combat while living hostiles remain", () => {
    expect(migration).toMatch(/v_living_hostiles\s*>\s*0/);
    expect(migration).toMatch(/hitPoints'\)::integer,\s*0\)\s*>\s*0/);
  });

  it("counts defeated hostiles separately", () => {
    expect(migration).toMatch(/v_defeated_hostiles/);
    expect(migration).toMatch(/hitPoints'\)::integer,\s*0\)\s*<=\s*0/);
  });

  it("retains defeated tokens and uses the shared result contract", () => {
    expect(migration).toContain("'corpses_retained_on_map', true");
    expect(migration).toContain("'living_hostiles'");
    expect(migration).toContain("'defeated_hostiles'");
    expect(migration).toContain("all_hostile_combatants_defeated");
  });

  it("keeps execution restricted to service_role", () => {
    expect(migration).toMatch(/revoke all on function[\s\S]*from public, anon, authenticated/i);
    expect(migration).toMatch(/grant execute on function[\s\S]*to service_role/i);
  });
});
