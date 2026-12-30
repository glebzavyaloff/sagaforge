-- Master-only, versioned updates for combatant HP and conditions.
-- Additive migration: no table or existing function is replaced.
create or replace function public.update_game_combatant_state_atomic(
  p_session_id uuid,
  p_combatant_id uuid,
  p_expected_version bigint,
  p_actor_user_id uuid,
  p_hit_points integer,
  p_temporary_hit_points integer,
  p_conditions jsonb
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
  v_max_hp integer;
  v_version bigint;
  v_sequence bigint;
  v_allowed text[] := array[
    'blinded','charmed','deafened','exhaustion','frightened',
    'grappled','incapacitated','invisible','paralyzed','petrified',
    'poisoned','prone','restrained','stunned','unconscious'
  ];
begin
  if p_session_id is null or p_combatant_id is null or p_actor_user_id is null
     or p_expected_version is null or p_expected_version < 0
     or p_hit_points is null or p_temporary_hit_points is null
     or p_temporary_hit_points < 0
     or p_conditions is null or jsonb_typeof(p_conditions) <> 'array' then
    raise exception 'invalid combatant state command' using errcode = '22023';
  end if;

  if jsonb_array_length(p_conditions) > cardinality(v_allowed)
     or exists (
       select 1
         from jsonb_array_elements(p_conditions) as condition(value)
        where jsonb_typeof(condition.value) <> 'string'
           or not ((condition.value #>> '{}') = any(v_allowed))
     )
     or (select count(*) from jsonb_array_elements_text(p_conditions))
        <> (select count(distinct value) from jsonb_array_elements_text(p_conditions) as values(value)) then
    raise exception 'invalid combatant conditions' using errcode = '22023';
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

  select * into v_membership
    from public.campaign_members
   where campaign_id = v_session.campaign_id
     and user_id = p_actor_user_id;
  if not found or v_membership.role <> 'master' then
    raise exception 'master membership required' using errcode = '42501';
  end if;

  select * into v_combatant
    from public.game_combatants
   where id = p_combatant_id and session_id = p_session_id
   for update;
  if not found then
    raise exception 'combatant not found' using errcode = 'P0002';
  end if;

  v_max_hp := nullif(v_combatant.stat_block->>'maxHitPoints', '')::integer;
  if v_max_hp is null or v_max_hp < 1
     or p_hit_points < 0 or p_hit_points > v_max_hp then
    raise exception 'hit points outside valid range' using errcode = '22023';
  end if;

  update public.game_combatants
     set stat_block = jsonb_set(
           jsonb_set(
             jsonb_set(coalesce(stat_block, '{}'::jsonb), '{hitPoints}', to_jsonb(p_hit_points), true),
             '{temporaryHitPoints}', to_jsonb(p_temporary_hit_points), true
           ),
           '{conditions}', p_conditions, true
         ),
         conditions = p_conditions,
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
    p_session_id, v_sequence, v_version, p_actor_user_id, 'combatant_state_updated',
    jsonb_build_object(
      'combatant_id', p_combatant_id,
      'hit_points', p_hit_points,
      'temporary_hit_points', p_temporary_hit_points,
      'conditions', p_conditions
    )
  );

  return jsonb_build_object(
    'combatant_id', p_combatant_id,
    'hit_points', p_hit_points,
    'temporary_hit_points', p_temporary_hit_points,
    'conditions', p_conditions,
    'state_version', v_version,
    'sequence', v_sequence
  );
end;
$$;

revoke all on function public.update_game_combatant_state_atomic(uuid, uuid, bigint, uuid, integer, integer, jsonb) from public, anon, authenticated;
grant execute on function public.update_game_combatant_state_atomic(uuid, uuid, bigint, uuid, integer, integer, jsonb) to service_role;
