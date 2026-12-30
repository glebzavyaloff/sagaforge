-- Update27: server-authoritative death saving throws for player characters.
-- The server supplies a cryptographically generated d20 result; the RPC validates
-- turn ownership and atomically persists HP, conditions, counters and the event.

create or replace function public.resolve_player_death_save_atomic(
  p_session_id uuid,
  p_combatant_id uuid,
  p_expected_version bigint,
  p_actor_user_id uuid,
  p_roll integer
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_session public.game_sessions%rowtype;
  v_combatant public.game_combatants%rowtype;
  v_member public.campaign_members%rowtype;
  v_resources jsonb;
  v_state jsonb;
  v_stat_block jsonb;
  v_conditions jsonb;
  v_successes integer;
  v_failures integer;
  v_status text;
  v_outcome text;
  v_hp integer := 0;
  v_turn_key text;
  v_version bigint;
  v_sequence bigint;
begin
  if p_session_id is null or p_combatant_id is null or p_actor_user_id is null
     or p_expected_version is null or p_expected_version < 0
     or p_roll is null or p_roll < 1 or p_roll > 20 then
    raise exception 'invalid death save command' using errcode = '22023';
  end if;

  select * into v_session from public.game_sessions
   where id = p_session_id for update;
  if not found then raise exception 'game session not found' using errcode = 'P0002'; end if;
  if v_session.status <> 'active' or v_session.mode <> 'combat' then
    raise exception 'session is not in active combat' using errcode = '55000';
  end if;
  if v_session.state_version <> p_expected_version then
    raise exception 'game session version conflict' using errcode = '40001';
  end if;
  if v_session.active_combatant_id is distinct from p_combatant_id then
    raise exception 'death save is only available on the active turn' using errcode = '55000';
  end if;

  select * into v_member from public.campaign_members
   where campaign_id = v_session.campaign_id and user_id = p_actor_user_id;
  if not found then raise exception 'campaign membership required' using errcode = '42501'; end if;

  select * into v_combatant from public.game_combatants
   where id = p_combatant_id and session_id = p_session_id for update;
  if not found then raise exception 'combatant not found' using errcode = 'P0002'; end if;
  if v_combatant.entity_type <> 'player' then
    raise exception 'death saves are only for player characters' using errcode = '22023';
  end if;
  if v_member.role <> 'master'
     and (v_member.character_id is null or v_member.character_id is distinct from v_combatant.character_id) then
    raise exception 'actor does not control this character' using errcode = '42501';
  end if;
  if coalesce((v_combatant.stat_block->>'hitPoints')::integer, -1) <> 0 then
    raise exception 'character must have zero hit points' using errcode = '55000';
  end if;

  v_resources := coalesce(v_combatant.resources, '{}'::jsonb);
  v_state := coalesce(v_resources->'death_saves',
    jsonb_build_object('successes', 0, 'failures', 0, 'status', 'active'));
  if jsonb_typeof(v_state) <> 'object'
     or coalesce(v_state->>'successes', '') !~ '^[0-3]$'
     or coalesce(v_state->>'failures', '') !~ '^[0-3]$'
     or coalesce(v_state->>'status', '') not in ('active', 'unconscious', 'stable', 'dead') then
    raise exception 'invalid saved death save state' using errcode = '22023';
  end if;
  v_successes := (v_state->>'successes')::integer;
  v_failures := (v_state->>'failures')::integer;
  v_status := v_state->>'status';
  if v_status in ('stable', 'dead') then
    raise exception 'death save is no longer required' using errcode = '55000';
  end if;

  v_turn_key := coalesce(v_session.current_round, 1)::text || ':'
    || coalesce(v_session.current_turn_index, 0)::text || ':' || p_combatant_id::text;
  if v_resources->>'death_save_turn_key' = v_turn_key then
    raise exception 'death save already rolled this turn' using errcode = '55000';
  end if;

  if p_roll = 20 then
    v_hp := 1;
    v_successes := 0;
    v_failures := 0;
    v_status := 'active';
    v_outcome := 'critical_success';
  elsif p_roll = 1 then
    v_failures := least(3, v_failures + 2);
    v_status := case when v_failures >= 3 then 'dead' else 'active' end;
    v_outcome := case when v_status = 'dead' then 'dead' else 'critical_failure' end;
  elsif p_roll >= 10 then
    v_successes := least(3, v_successes + 1);
    v_status := case when v_successes >= 3 then 'stable' else 'active' end;
    v_outcome := case when v_status = 'stable' then 'stable' else 'success' end;
  else
    v_failures := least(3, v_failures + 1);
    v_status := case when v_failures >= 3 then 'dead' else 'active' end;
    v_outcome := case when v_status = 'dead' then 'dead' else 'failure' end;
  end if;

  v_stat_block := coalesce(v_combatant.stat_block, '{}'::jsonb);
  v_conditions := coalesce(v_stat_block->'conditions', '[]'::jsonb);
  if jsonb_typeof(v_conditions) <> 'array' then v_conditions := '[]'::jsonb; end if;
  if v_hp > 0 then
    select coalesce(jsonb_agg(to_jsonb(value)), '[]'::jsonb)
      into v_conditions
      from jsonb_array_elements_text(v_conditions) as condition(value)
     where value <> 'unconscious';
  elsif not (v_conditions ? 'unconscious') then
    v_conditions := v_conditions || jsonb_build_array('unconscious');
  end if;
  v_stat_block := jsonb_set(v_stat_block, '{hitPoints}', to_jsonb(v_hp), true);
  v_stat_block := jsonb_set(v_stat_block, '{conditions}', v_conditions, true);
  v_resources := jsonb_set(v_resources, '{death_saves}', jsonb_build_object(
    'successes', v_successes, 'failures', v_failures, 'status', v_status
  ), true);
  v_resources := jsonb_set(v_resources, '{death_save_turn_key}', to_jsonb(v_turn_key), true);

  update public.game_combatants
     set stat_block = v_stat_block,
         conditions = v_conditions,
         resources = v_resources,
         updated_at = now()
   where id = p_combatant_id;

  v_version := v_session.state_version + 1;
  select coalesce(max(sequence), 0) + 1 into v_sequence
    from public.game_events where session_id = p_session_id;
  update public.game_sessions set state_version = v_version, updated_at = now()
   where id = p_session_id;
  insert into public.game_events (
    session_id, sequence, state_version, actor_user_id, event_type, payload
  ) values (
    p_session_id, v_sequence, v_version, p_actor_user_id, 'death_save_rolled',
    jsonb_build_object(
      'combatant_id', p_combatant_id,
      'roll', p_roll,
      'outcome', v_outcome,
      'successes', v_successes,
      'failures', v_failures,
      'status', v_status,
      'hit_points', v_hp
    )
  );

  return jsonb_build_object(
    'combatant_id', p_combatant_id,
    'roll', p_roll,
    'outcome', v_outcome,
    'successes', v_successes,
    'failures', v_failures,
    'status', v_status,
    'hit_points', v_hp,
    'state_version', v_version,
    'sequence', v_sequence
  );
end;
$$;

revoke all on function public.resolve_player_death_save_atomic(uuid, uuid, bigint, uuid, integer)
  from public, anon, authenticated;
grant execute on function public.resolve_player_death_save_atomic(uuid, uuid, bigint, uuid, integer)
  to service_role;

-- Skip player characters whose death-save state is terminal.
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
begin
  if p_session_id is null or p_actor_user_id is null or p_expected_version is null or p_expected_version < 0 then
    raise exception 'invalid end turn command' using errcode='22023';
  end if;
  select * into v_session from public.game_sessions where id=p_session_id for update;
  if not found then raise exception 'game session not found' using errcode='P0002'; end if;
  if v_session.status <> 'active' or v_session.mode <> 'combat' then
    raise exception 'session is not in active combat' using errcode='55000';
  end if;
  if v_session.state_version <> p_expected_version then raise exception 'version conflict' using errcode='40001'; end if;
  select * into v_active from public.game_combatants
    where id=v_session.active_combatant_id and session_id=p_session_id for update;
  if not found then raise exception 'active combatant not found' using errcode='P0002'; end if;
  select * into v_membership from public.campaign_members
    where campaign_id=v_session.campaign_id and user_id=p_actor_user_id;
  if not found then raise exception 'campaign membership required' using errcode='42501'; end if;
  if v_membership.role <> 'master'
     and (v_active.entity_type <> 'player' or v_membership.character_id is null
       or v_membership.character_id <> v_active.character_id) then
    raise exception 'only the active player or master may end this turn' using errcode='42501';
  end if;

  -- A conscious-or-stable character at 0 HP does not roll; an unstable
  -- character must make exactly one death save before ending this turn.
  if v_active.entity_type = 'player'
     and coalesce((v_active.stat_block->>'hitPoints')::integer,0) = 0
     and coalesce(v_active.resources #>> '{death_saves,status}','active') not in ('stable','dead') then
    v_resources := coalesce(v_active.resources,'{}'::jsonb);
    if v_resources->>'death_save_turn_key' is distinct from
       (coalesce(v_session.current_round,1)::text || ':' || coalesce(v_session.current_turn_index,0)::text || ':' || v_active.id::text) then
      raise exception 'death saving throw is required before ending this turn' using errcode='55000';
    end if;
  end if;

  -- A player at 0 HP remains in initiative for death saving throws.
  -- Monsters and NPCs at 0 HP are defeated and skipped.
  select * into v_next from public.game_combatants gc
   where gc.session_id = p_session_id
     and gc.initiative_order > v_session.current_turn_index
     and (gc.entity_type <> 'player' or coalesce(gc.resources #>> '{death_saves,status}', 'active') <> 'dead')
     and (gc.entity_type = 'player' or coalesce((gc.stat_block->>'hitPoints')::integer, 0) > 0)
   order by gc.initiative_order asc limit 1 for update;
  if found then
    v_round := v_session.current_round;
  else
    select * into v_next from public.game_combatants gc
     where gc.session_id = p_session_id
       and (gc.entity_type <> 'player' or coalesce(gc.resources #>> '{death_saves,status}', 'active') <> 'dead')
     and (gc.entity_type = 'player' or coalesce((gc.stat_block->>'hitPoints')::integer, 0) > 0)
     order by gc.initiative_order asc limit 1 for update;
    if not found then
      raise exception 'no living combatants remain in initiative' using errcode='55000';
    end if;
    v_round := v_session.current_round + 1;
  end if;

  v_next_index := v_next.initiative_order;
  v_resources := coalesce(v_next.resources,'{}'::jsonb);
  v_resources := jsonb_set(v_resources,'{movement_used}','0'::jsonb,true);
  v_resources := jsonb_set(v_resources,'{action_used}','false'::jsonb,true);
  v_resources := jsonb_set(v_resources,'{bonus_action_used}','false'::jsonb,true);
  v_resources := jsonb_set(v_resources,'{reaction_used}','false'::jsonb,true);
  v_resources := jsonb_set(v_resources,'{dash_bonus}','0'::jsonb,true);
  v_resources := v_resources - 'disengaged_turn_key' - 'death_save_turn_key' - 'attack_turn_key' - 'attacks_used' - 'qualifying_attack_turn_key' - 'loading_turn_key' - 'loading_weapon_ids';
  update public.game_combatants set resources=v_resources, updated_at=now() where id=v_next.id;

  v_version := v_session.state_version+1;
  select coalesce(max(sequence),0)+1 into v_sequence from public.game_events where session_id=p_session_id;
  update public.game_sessions set current_round=v_round,current_turn_index=v_next_index,
    active_combatant_id=v_next.id,state_version=v_version,updated_at=now() where id=p_session_id;
  insert into public.game_events(session_id,sequence,state_version,actor_user_id,event_type,payload)
  values(p_session_id,v_sequence,v_version,p_actor_user_id,'turn_ended',
    jsonb_build_object('previous_combatant_id',v_active.id,'active_combatant_id',v_next.id,
      'round',v_round,'turn_index',v_next_index,'skipped_defeated',true));
  return jsonb_build_object('round',v_round,'turn_index',v_next_index,
    'active_combatant_id',v_next.id,'state_version',v_version,'sequence',v_sequence);
end;
$$;


revoke all on function public.end_game_turn_atomic(uuid, bigint, uuid) from public, anon, authenticated;
grant execute on function public.end_game_turn_atomic(uuid, bigint, uuid) to service_role;
