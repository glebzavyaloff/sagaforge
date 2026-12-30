-- SF-DMG-02: persist player death saves atomically with opportunity attacks.
-- The original RPC validates the attack, spends the reaction and writes the event.
-- This wrapper additionally persists the target's canonical death-save state.

create or replace function public.resolve_game_opportunity_attack_with_death_saves_atomic(
  p_session_id uuid,
  p_attacker_id uuid,
  p_target_id uuid,
  p_expected_version bigint,
  p_actor_user_id uuid,
  p_weapon_id text,
  p_from_x integer,
  p_from_y integer,
  p_trigger_from_x integer,
  p_trigger_from_y integer,
  p_to_x integer,
  p_to_y integer,
  p_target_stat_block jsonb,
  p_target_death_save_state jsonb,
  p_attack_result jsonb
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_result jsonb;
begin
  if p_target_death_save_state is not null then
    if jsonb_typeof(p_target_death_save_state) is distinct from 'object'
       or jsonb_typeof(p_target_death_save_state->'successes') is distinct from 'number'
       or coalesce(p_target_death_save_state->>'successes', '') !~ '^(0|1|2|3)$'
       or jsonb_typeof(p_target_death_save_state->'failures') is distinct from 'number'
       or coalesce(p_target_death_save_state->>'failures', '') !~ '^(0|1|2|3)$'
       or coalesce(p_target_death_save_state->>'status', '') not in
          ('active', 'unconscious', 'stable', 'dead') then
      raise exception 'invalid target death save state' using errcode = '22023';
    end if;
  end if;

  v_result := public.resolve_game_opportunity_attack_atomic(
    p_session_id,
    p_attacker_id,
    p_target_id,
    p_expected_version,
    p_actor_user_id,
    p_weapon_id,
    p_from_x,
    p_from_y,
    p_trigger_from_x,
    p_trigger_from_y,
    p_to_x,
    p_to_y,
    p_target_stat_block,
    p_attack_result
  );

  if p_target_death_save_state is not null then
    update public.game_combatants
    set resources = jsonb_set(
      coalesce(resources, '{}'::jsonb),
      '{death_saves}',
      p_target_death_save_state,
      true
    ),
    updated_at = now()
    where id = p_target_id
      and session_id = p_session_id
      and entity_type = 'player';

    if not found then
      raise exception 'player target not found for death save persistence'
        using errcode = 'P0002';
    end if;
  end if;

  return v_result;
end;
$$;

revoke all on function public.resolve_game_opportunity_attack_with_death_saves_atomic(
  uuid, uuid, uuid, bigint, uuid, text,
  integer, integer, integer, integer, integer, integer,
  jsonb, jsonb, jsonb
) from public, anon, authenticated;

grant execute on function public.resolve_game_opportunity_attack_with_death_saves_atomic(
  uuid, uuid, uuid, bigint, uuid, text,
  integer, integer, integer, integer, integer, integer,
  jsonb, jsonb, jsonb
) to service_role;
