-- Restrict player movement during combat to the player's active turn.
-- Masters retain authority to move any combatant at any time.
create or replace function public.move_game_combatant_atomic(
  p_session_id uuid,
  p_combatant_id uuid,
  p_expected_version bigint,
  p_actor_user_id uuid,
  p_from_x integer,
  p_from_y integer,
  p_to_x integer,
  p_to_y integer,
  p_movement_cost integer
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_session public.game_sessions%rowtype;
  v_combatant public.game_combatants%rowtype;
  v_membership public.campaign_members%rowtype;
  v_speed integer;
  v_used integer;
  v_remaining integer;
  v_resources jsonb;
  v_version bigint;
  v_sequence bigint;
begin
  if p_session_id is null or p_combatant_id is null or p_actor_user_id is null
     or p_expected_version is null or p_expected_version < 0
     or p_movement_cost is null or p_movement_cost < 0 then
    raise exception 'invalid movement command' using errcode = '22023';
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
    raise exception 'game session version conflict'
      using errcode = '40001',
            detail = format('expected %s, actual %s', p_expected_version, v_session.state_version);
  end if;

  select * into v_combatant
    from public.game_combatants
   where id = p_combatant_id and session_id = p_session_id
   for update;
  if not found then
    raise exception 'combatant not found' using errcode = 'P0002';
  end if;

  select * into v_membership
    from public.campaign_members
   where campaign_id = v_session.campaign_id and user_id = p_actor_user_id;
  if not found then
    raise exception 'campaign membership required' using errcode = '42501';
  end if;
  if v_membership.role <> 'master'
     and (v_combatant.entity_type <> 'player'
          or v_membership.character_id is null
          or v_membership.character_id <> v_combatant.character_id) then
    raise exception 'user may move only their own player character' using errcode = '42501';
  end if;
  if v_membership.role <> 'master'
     and v_session.mode = 'combat'
     and v_session.active_combatant_id is distinct from p_combatant_id then
    raise exception 'player may move only their active combatant during combat' using errcode = '42501';
  end if;

  if v_combatant.position_x <> p_from_x or v_combatant.position_y <> p_from_y then
    raise exception 'combatant position changed' using errcode = '40001';
  end if;
  if p_to_x < 0 or p_to_y < 0
     or p_to_x >= v_session.map_width or p_to_y >= v_session.map_height then
    raise exception 'destination outside map' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.game_combatants other
     where other.session_id = p_session_id
       and other.id <> p_combatant_id
       and other.position_x = p_to_x and other.position_y = p_to_y
  ) then
    raise exception 'destination occupied' using errcode = '23505';
  end if;

  v_speed := nullif(v_combatant.stat_block->>'speed', '')::integer;
  if v_speed is null or v_speed < 0 then
    raise exception 'creature speed is invalid' using errcode = '22023';
  end if;
  v_resources := coalesce(v_combatant.resources, '{}'::jsonb);
  v_used := coalesce(nullif(v_resources->>'movement_used', '')::integer, 0);
  if v_used < 0 or v_used > v_speed then
    raise exception 'stored movement usage is invalid' using errcode = '22023';
  end if;
  v_remaining := v_speed - v_used;
  if p_movement_cost > v_remaining then
    raise exception 'not enough movement remaining' using errcode = '22023';
  end if;

  v_resources := jsonb_set(v_resources, '{movement_used}', to_jsonb(v_used + p_movement_cost), true);
  update public.game_combatants
     set position_x = p_to_x,
         position_y = p_to_y,
         resources = v_resources,
         updated_at = now()
   where id = p_combatant_id;

  v_version := v_session.state_version + 1;
  select coalesce(max(sequence), 0) + 1 into v_sequence
    from public.game_events where session_id = p_session_id;

  update public.game_sessions
     set state_version = v_version, updated_at = now()
   where id = p_session_id;

  insert into public.game_events (
    session_id, sequence, state_version, actor_user_id, event_type, payload
  ) values (
    p_session_id, v_sequence, v_version, p_actor_user_id, 'combatant_moved',
    jsonb_build_object(
      'combatant_id', p_combatant_id,
      'from', jsonb_build_object('x', p_from_x, 'y', p_from_y),
      'to', jsonb_build_object('x', p_to_x, 'y', p_to_y),
      'movement_cost', p_movement_cost,
      'movement_used', v_used + p_movement_cost,
      'movement_remaining', v_remaining - p_movement_cost
    )
  );

  return jsonb_build_object(
    'combatant_id', p_combatant_id,
    'position', jsonb_build_object('x', p_to_x, 'y', p_to_y),
    'movement_cost', p_movement_cost,
    'movement_used', v_used + p_movement_cost,
    'movement_remaining', v_remaining - p_movement_cost,
    'state_version', v_version,
    'sequence', v_sequence
  );
end;
$$;

revoke all on function public.move_game_combatant_atomic(uuid, uuid, bigint, uuid, integer, integer, integer, integer, integer)
  from public, anon, authenticated;
grant execute on function public.move_game_combatant_atomic(uuid, uuid, bigint, uuid, integer, integer, integer, integer, integer)
  to service_role;
