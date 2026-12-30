-- Step24: keep initiative stable when the master adds/removes combatants,
-- and skip defeated non-player combatants when advancing turns.
-- All mutations are versioned and recorded in game_events.

-- Repair any participants inserted during an already-running fight by the old RPC.
-- Keep existing initiative totals; only generate a roll where the total is missing.
do $$
declare
  v_session record;
  v_active_index integer;
begin
  for v_session in
    select id, active_combatant_id from public.game_sessions where mode = 'combat'
  loop
    update public.game_combatants gc
       set initiative = floor(random() * 20)::integer + 1
         + floor((coalesce((gc.stat_block->'abilities'->>'dex')::integer, 10) - 10)::numeric / 2)::integer
     where gc.session_id = v_session.id and gc.initiative is null;

    with ranked as (
      select id, row_number() over (
        order by initiative desc nulls last,
          coalesce((stat_block->'abilities'->>'dex')::integer, 10) desc,
          created_at asc, id asc
      ) - 1 as new_order
      from public.game_combatants where session_id = v_session.id
    )
    update public.game_combatants gc set initiative_order = ranked.new_order
      from ranked where ranked.id = gc.id;

    select initiative_order into v_active_index from public.game_combatants
     where session_id = v_session.id and id = v_session.active_combatant_id;
    update public.game_sessions set current_turn_index = coalesce(v_active_index, 0)
     where id = v_session.id;
  end loop;
end;
$$;

create or replace function public.add_game_combatant_during_combat_atomic(
  p_session_id uuid,
  p_expected_version bigint,
  p_actor_user_id uuid,
  p_combatant jsonb
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_result jsonb;
  v_session public.game_sessions%rowtype;
  v_new_id uuid;
  v_roll integer;
  v_dex integer;
  v_total integer;
  v_version bigint;
  v_sequence bigint;
  v_active_index integer;
begin
  -- Reuse the established, validated insertion RPC. It locks the session,
  -- checks master membership, validates map placement and writes an event.
  v_result := public.add_game_combatant_atomic(
    p_session_id, p_expected_version, p_actor_user_id, p_combatant
  );
  v_new_id := (v_result->>'combatant_id')::uuid;

  select * into v_session from public.game_sessions
   where id = p_session_id for update;
  if not found then raise exception 'game session not found' using errcode = 'P0002'; end if;

  if v_session.mode = 'combat' then
    select coalesce((stat_block->'abilities'->>'dex')::integer, 10)
      into v_dex from public.game_combatants
     where id = v_new_id and session_id = p_session_id;
    v_roll := floor(random() * 20)::integer + 1;
    v_total := v_roll + floor((v_dex - 10)::numeric / 2)::integer;

    update public.game_combatants set initiative = v_total
     where id = v_new_id and session_id = p_session_id;

    -- Re-sort the roster, but preserve the identity of the current combatant.
    with ranked as (
      select id, row_number() over (
        order by initiative desc nulls last,
          coalesce((stat_block->'abilities'->>'dex')::integer, 10) desc,
          created_at asc, id asc
      ) - 1 as new_order
      from public.game_combatants
      where session_id = p_session_id
    )
    update public.game_combatants gc
       set initiative_order = ranked.new_order
      from ranked where ranked.id = gc.id;

    select initiative_order into v_active_index
      from public.game_combatants
     where session_id = p_session_id and id = v_session.active_combatant_id;

    v_version := v_session.state_version + 1;
    select coalesce(max(sequence), 0) + 1 into v_sequence
      from public.game_events where session_id = p_session_id;
    update public.game_sessions
       set current_turn_index = coalesce(v_active_index, 0),
           state_version = v_version, updated_at = now()
     where id = p_session_id;
    insert into public.game_events(session_id, sequence, state_version, actor_user_id, event_type, payload)
    values (p_session_id, v_sequence, v_version, p_actor_user_id, 'combatant_initiative_added',
      jsonb_build_object('combatant_id', v_new_id, 'initiative_roll', v_roll,
        'initiative_total', v_total, 'active_combatant_id', v_session.active_combatant_id));
    v_result := jsonb_build_object('combatant_id', v_new_id,
      'state_version', v_version, 'sequence', v_sequence,
      'initiative_roll', v_roll, 'initiative', v_total);
  end if;
  return v_result;
end;
$$;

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

  -- A player at 0 HP remains in initiative for death saving throws.
  -- Monsters and NPCs at 0 HP are defeated and skipped.
  select * into v_next from public.game_combatants gc
   where gc.session_id = p_session_id
     and gc.initiative_order > v_session.current_turn_index
     and (gc.entity_type = 'player' or coalesce((gc.stat_block->>'hitPoints')::integer, 0) > 0)
   order by gc.initiative_order asc limit 1 for update;
  if found then
    v_round := v_session.current_round;
  else
    select * into v_next from public.game_combatants gc
     where gc.session_id = p_session_id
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

create or replace function public.remove_game_combatant_atomic(
  p_session_id uuid,
  p_combatant_id uuid,
  p_expected_version bigint,
  p_actor_user_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_session public.game_sessions%rowtype;
  v_target public.game_combatants%rowtype;
  v_next public.game_combatants%rowtype;
  v_membership public.campaign_members%rowtype;
  v_active_id uuid;
  v_active_index integer;
  v_round integer;
  v_version bigint;
  v_sequence bigint;
begin
  select * into v_session from public.game_sessions where id=p_session_id for update;
  if not found then raise exception 'game session not found' using errcode='P0002'; end if;
  if v_session.status <> 'active' then raise exception 'game session is not active' using errcode='55000'; end if;
  if v_session.state_version <> p_expected_version then raise exception 'game session version conflict' using errcode='40001'; end if;
  select * into v_membership from public.campaign_members
   where campaign_id=v_session.campaign_id and user_id=p_actor_user_id;
  if not found or v_membership.role <> 'master' then
    raise exception 'only a campaign master may remove combatants' using errcode='42501';
  end if;
  select * into v_target from public.game_combatants
   where id=p_combatant_id and session_id=p_session_id for update;
  if not found then raise exception 'combatant not found' using errcode='P0002'; end if;

  v_active_id := v_session.active_combatant_id;
  v_round := v_session.current_round;
  if v_session.mode = 'combat' and v_active_id = p_combatant_id then
    select * into v_next from public.game_combatants gc
     where gc.session_id=p_session_id and gc.id<>p_combatant_id
       and gc.initiative_order > v_target.initiative_order
       and (gc.entity_type='player' or coalesce((gc.stat_block->>'hitPoints')::integer,0)>0)
     order by gc.initiative_order asc limit 1;
    if not found then
      select * into v_next from public.game_combatants gc
       where gc.session_id=p_session_id and gc.id<>p_combatant_id
         and (gc.entity_type='player' or coalesce((gc.stat_block->>'hitPoints')::integer,0)>0)
       order by gc.initiative_order asc limit 1;
      if found then v_round := v_round + 1; end if;
    end if;
    if found then v_active_id := v_next.id; else v_active_id := null; end if;
  end if;

  delete from public.game_combatants where id=p_combatant_id and session_id=p_session_id;

  with ranked as (
    select id, row_number() over (order by initiative_order asc nulls last, created_at asc, id asc)-1 as new_order
    from public.game_combatants where session_id=p_session_id and initiative_order is not null
  )
  update public.game_combatants gc set initiative_order=ranked.new_order
    from ranked where ranked.id=gc.id;

  select initiative_order into v_active_index from public.game_combatants
   where session_id=p_session_id and id=v_active_id;
  v_version := v_session.state_version+1;
  select coalesce(max(sequence),0)+1 into v_sequence from public.game_events where session_id=p_session_id;
  update public.game_sessions set active_combatant_id=v_active_id,
    current_turn_index=coalesce(v_active_index,0),current_round=v_round,
    state_version=v_version,updated_at=now() where id=p_session_id;
  insert into public.game_events(session_id,sequence,state_version,actor_user_id,event_type,payload)
  values(p_session_id,v_sequence,v_version,p_actor_user_id,'combatant_removed',
    jsonb_build_object('combatant_id',p_combatant_id,'name',v_target.name,
      'entity_type',v_target.entity_type,'was_active',v_session.active_combatant_id=p_combatant_id,
      'next_active_combatant_id',v_active_id));
  return jsonb_build_object('removed_combatant_id',p_combatant_id,
    'active_combatant_id',v_active_id,'current_turn_index',coalesce(v_active_index,0),
    'current_round',v_round,'state_version',v_version,'sequence',v_sequence);
end;
$$;

revoke all on function public.add_game_combatant_during_combat_atomic(uuid,bigint,uuid,jsonb) from public,anon,authenticated;
revoke all on function public.remove_game_combatant_atomic(uuid,uuid,bigint,uuid) from public,anon,authenticated;
revoke all on function public.end_game_turn_atomic(uuid,bigint,uuid) from public,anon,authenticated;
grant execute on function public.add_game_combatant_during_combat_atomic(uuid,bigint,uuid,jsonb) to service_role;
grant execute on function public.remove_game_combatant_atomic(uuid,uuid,bigint,uuid) to service_role;
grant execute on function public.end_game_turn_atomic(uuid,bigint,uuid) to service_role;
