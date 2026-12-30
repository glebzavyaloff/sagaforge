-- SagaForge Update26: close combat when no living hostile combatants remain.
-- Defeated monsters and hostile NPCs stay on the map as corpses.

create or replace function public.finish_game_combat_if_no_hostiles_atomic(
  p_session_id uuid,
  p_expected_version bigint,
  p_actor_user_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_session public.game_sessions%rowtype;
  v_member public.campaign_members%rowtype;
  v_living_hostiles integer;
  v_defeated_hostiles integer;
  v_version bigint;
  v_sequence bigint;
begin
  if p_session_id is null or p_actor_user_id is null
     or p_expected_version is null or p_expected_version < 0 then
    raise exception 'invalid combat finalization command' using errcode = '22023';
  end if;

  select * into v_session
    from public.game_sessions
   where id = p_session_id
   for update;
  if not found then
    raise exception 'game session not found' using errcode = 'P0002';
  end if;
  if v_session.status <> 'active' then
    raise exception 'game session is not active' using errcode = '55000';
  end if;
  if v_session.state_version <> p_expected_version then
    raise exception 'game session version conflict' using errcode = '40001';
  end if;

  select * into v_member
    from public.campaign_members
   where campaign_id = v_session.campaign_id
     and user_id = p_actor_user_id;
  if not found then
    raise exception 'campaign membership required' using errcode = '42501';
  end if;

  if v_session.mode <> 'combat' then
    return jsonb_build_object(
      'combat_ended', false,
      'state_version', v_session.state_version,
      'living_hostiles', 0
    );
  end if;

  select count(*)::integer into v_living_hostiles
    from public.game_combatants gc
   where gc.session_id = p_session_id
     and (
       gc.entity_type = 'monster'
       or (
         gc.entity_type = 'npc'
         and gc.resources->>'combat_side' = 'enemy'
       )
     )
     and coalesce((gc.stat_block->>'hitPoints')::integer, 0) > 0;

  if v_living_hostiles > 0 then
    return jsonb_build_object(
      'combat_ended', false,
      'state_version', v_session.state_version,
      'living_hostiles', v_living_hostiles
    );
  end if;

  select count(*)::integer into v_defeated_hostiles
    from public.game_combatants gc
   where gc.session_id = p_session_id
     and (
       gc.entity_type = 'monster'
       or (
         gc.entity_type = 'npc'
         and gc.resources->>'combat_side' = 'enemy'
       )
     )
     and coalesce((gc.stat_block->>'hitPoints')::integer, 0) <= 0;

  v_version := v_session.state_version + 1;
  select coalesce(max(sequence), 0) + 1
    into v_sequence
    from public.game_events
   where session_id = p_session_id;

  update public.game_sessions
     set mode = 'exploration',
         active_combatant_id = null,
         current_round = 0,
         current_turn_index = 0,
         state_version = v_version,
         updated_at = now()
   where id = p_session_id;

  insert into public.game_events (
    session_id, sequence, state_version, actor_user_id, event_type, payload
  ) values (
    p_session_id, v_sequence, v_version, p_actor_user_id, 'combat_ended',
    jsonb_build_object(
      'reason', 'all_hostile_combatants_defeated',
      'defeated_hostiles', v_defeated_hostiles,
      'corpses_retained_on_map', true
    )
  );

  return jsonb_build_object(
    'combat_ended', true,
    'state_version', v_version,
    'sequence', v_sequence,
    'living_hostiles', 0,
    'defeated_hostiles', v_defeated_hostiles
  );
end;
$$;

revoke all on function public.finish_game_combat_if_no_hostiles_atomic(uuid, bigint, uuid)
  from public, anon, authenticated;
grant execute on function public.finish_game_combat_if_no_hostiles_atomic(uuid, bigint, uuid)
  to service_role;
