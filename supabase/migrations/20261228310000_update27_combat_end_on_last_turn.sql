-- Update27: finish combat atomically when no eligible initiative participant remains.
-- Defeated hostile tokens remain on the map as corpses.

create or replace function public.end_game_turn_atomic(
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
  v_active public.game_combatants%rowtype;
  v_next public.game_combatants%rowtype;
  v_membership public.campaign_members%rowtype;
  v_next_index integer;
  v_round integer;
  v_sequence bigint;
  v_version bigint;
  v_resources jsonb;
  v_living_hostiles integer;
  v_defeated_hostiles integer;
begin
  if p_session_id is null or p_actor_user_id is null
     or p_expected_version is null or p_expected_version < 0 then
    raise exception 'invalid end turn command' using errcode = '22023';
  end if;

  select * into v_session
    from public.game_sessions
   where id = p_session_id
   for update;

  if not found then
    raise exception 'game session not found' using errcode = 'P0002';
  end if;

  if v_session.status <> 'active' or v_session.mode <> 'combat' then
    raise exception 'session is not in active combat' using errcode = '55000';
  end if;

  if v_session.state_version <> p_expected_version then
    raise exception 'version conflict' using errcode = '40001';
  end if;

  select * into v_active
    from public.game_combatants
   where id = v_session.active_combatant_id
     and session_id = p_session_id
   for update;

  if not found then
    raise exception 'active combatant not found' using errcode = 'P0002';
  end if;

  select * into v_membership
    from public.campaign_members
   where campaign_id = v_session.campaign_id
     and user_id = p_actor_user_id;

  if not found then
    raise exception 'campaign membership required' using errcode = '42501';
  end if;

  if v_membership.role <> 'master'
     and (
       v_active.entity_type <> 'player'
       or v_membership.character_id is null
       or v_membership.character_id <> v_active.character_id
     ) then
    raise exception 'only the active player or master may end this turn'
      using errcode = '42501';
  end if;

  -- An unstable player at 0 HP must make a death save before ending the turn.
  if v_active.entity_type = 'player'
     and coalesce((v_active.stat_block->>'hitPoints')::integer, 0) = 0
     and coalesce(v_active.resources #>> '{death_saves,status}', 'active')
         not in ('stable', 'dead') then
    v_resources := coalesce(v_active.resources, '{}'::jsonb);

    if v_resources->>'death_save_turn_key' is distinct from
       (
         coalesce(v_session.current_round, 1)::text || ':' ||
         coalesce(v_session.current_turn_index, 0)::text || ':' ||
         v_active.id::text
       ) then
      raise exception 'death saving throw is required before ending this turn'
        using errcode = '55000';
    end if;
  end if;

  -- End combat immediately when no living hostile combatants remain.
  select count(*) into v_living_hostiles
    from public.game_combatants gc
   where gc.session_id = p_session_id
     and (
       gc.entity_type = 'monster'
       or (gc.entity_type = 'npc' and gc.resources->>'combat_side' = 'enemy')
     )
     and coalesce((gc.stat_block->>'hitPoints')::integer, 0) > 0;

  if v_living_hostiles = 0 then
    select count(*) into v_defeated_hostiles
      from public.game_combatants gc
     where gc.session_id = p_session_id
       and (
         gc.entity_type = 'monster'
         or (gc.entity_type = 'npc' and gc.resources->>'combat_side' = 'enemy')
       )
       and coalesce((gc.stat_block->>'hitPoints')::integer, 0) <= 0;

    v_version := v_session.state_version + 1;

    select coalesce(max(sequence), 0) + 1 into v_sequence
      from public.game_events where session_id = p_session_id;

    update public.game_sessions
       set mode = 'exploration', active_combatant_id = null,
           current_round = 0, current_turn_index = 0,
           state_version = v_version, updated_at = now()
     where id = p_session_id;

    insert into public.game_events(
      session_id, sequence, state_version, actor_user_id, event_type, payload
    )
    values (
      p_session_id, v_sequence, v_version, p_actor_user_id, 'combat_ended',
      jsonb_build_object(
        'reason', 'all_hostile_combatants_defeated',
        'defeated_hostiles', v_defeated_hostiles,
        'corpses_retained_on_map', true
      )
    );

    return jsonb_build_object(
      'combat_ended', true, 'state_version', v_version,
      'sequence', v_sequence, 'living_hostiles', 0,
      'defeated_hostiles', v_defeated_hostiles
    );
  end if;
  -- Players at 0 HP remain in initiative unless dead.
  -- Defeated monsters and NPCs are skipped.
  select * into v_next
    from public.game_combatants gc
   where gc.session_id = p_session_id
     and gc.initiative_order > v_session.current_turn_index
     and (
       gc.entity_type <> 'player'
       or coalesce(gc.resources #>> '{death_saves,status}', 'active') <> 'dead'
     )
     and (
       gc.entity_type = 'player'
       or coalesce((gc.stat_block->>'hitPoints')::integer, 0) > 0
     )
   order by gc.initiative_order asc
   limit 1
   for update;

  if found then
    v_round := v_session.current_round;
  else
    select * into v_next
      from public.game_combatants gc
     where gc.session_id = p_session_id
       and (
         gc.entity_type <> 'player'
         or coalesce(gc.resources #>> '{death_saves,status}', 'active') <> 'dead'
       )
       and (
         gc.entity_type = 'player'
         or coalesce((gc.stat_block->>'hitPoints')::integer, 0) > 0
       )
     order by gc.initiative_order asc
     limit 1
     for update;

    if not found then
      -- No eligible initiative participant remains while hostiles are alive.
      raise exception 'no living combatants remain in initiative'
        using errcode = '55000';
    end if;

    v_round := v_session.current_round + 1;
  end if;

  v_next_index := v_next.initiative_order;
  v_resources := coalesce(v_next.resources, '{}'::jsonb);

  v_resources := jsonb_set(v_resources, '{movement_used}', '0'::jsonb, true);
  v_resources := jsonb_set(v_resources, '{action_used}', 'false'::jsonb, true);
  v_resources := jsonb_set(v_resources, '{bonus_action_used}', 'false'::jsonb, true);
  v_resources := jsonb_set(v_resources, '{reaction_used}', 'false'::jsonb, true);
  v_resources := jsonb_set(v_resources, '{dash_bonus}', '0'::jsonb, true);
  v_resources := jsonb_set(v_resources, '{dash_count}', '0'::jsonb, true);

  v_resources := v_resources
    - 'disengaged_turn_key'
    - 'death_save_turn_key'
    - 'attack_turn_key'
    - 'attacks_used'
    - 'qualifying_attack_turn_key'
    - 'loading_turn_key'
    - 'loading_weapon_ids';

  update public.game_combatants
     set resources = v_resources,
         updated_at = now()
   where id = v_next.id;

  v_version := v_session.state_version + 1;

  select coalesce(max(sequence), 0) + 1
    into v_sequence
    from public.game_events
   where session_id = p_session_id;

  update public.game_sessions
     set current_round = v_round,
         current_turn_index = v_next_index,
         active_combatant_id = v_next.id,
         state_version = v_version,
         updated_at = now()
   where id = p_session_id;

  insert into public.game_events(
    session_id,
    sequence,
    state_version,
    actor_user_id,
    event_type,
    payload
  )
  values (
    p_session_id,
    v_sequence,
    v_version,
    p_actor_user_id,
    'turn_ended',
    jsonb_build_object(
      'previous_combatant_id', v_active.id,
      'active_combatant_id', v_next.id,
      'round', v_round,
      'turn_index', v_next_index,
      'skipped_defeated', true
    )
  );

  return jsonb_build_object(
    'round', v_round,
    'turn_index', v_next_index,
    'active_combatant_id', v_next.id,
    'state_version', v_version,
    'sequence', v_sequence
  );
end;
$$;

revoke all on function public.end_game_turn_atomic(uuid, bigint, uuid)
  from public, anon, authenticated;

grant execute on function public.end_game_turn_atomic(uuid, bigint, uuid)
  to service_role;
