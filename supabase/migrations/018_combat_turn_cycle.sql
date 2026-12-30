-- SagaForge 018: atomic initiative setup and turn advancement.
alter table public.game_sessions
  add column if not exists active_combatant_id uuid references public.game_combatants(id) on delete set null,
  add column if not exists current_turn_index integer not null default 0 check (current_turn_index >= 0);

create or replace function public.start_game_combat_atomic(
  p_session_id uuid,
  p_expected_version bigint,
  p_actor_user_id uuid,
  p_initiative jsonb
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_session public.game_sessions%rowtype;
  v_count integer;
  v_item jsonb;
  v_id uuid;
  v_roll integer;
  v_total integer;
  v_order integer := 0;
  v_first uuid;
  v_sequence bigint;
  v_version bigint;
begin
  if p_session_id is null or p_actor_user_id is null or p_expected_version is null
     or p_expected_version < 0 or jsonb_typeof(p_initiative) is distinct from 'array' then
    raise exception 'invalid combat start command' using errcode = '22023';
  end if;
  select * into v_session from public.game_sessions where id = p_session_id for update;
  if not found then raise exception 'game session not found' using errcode = 'P0002'; end if;
  if v_session.status <> 'active' then raise exception 'session is not active' using errcode = '55000'; end if;
  if v_session.state_version <> p_expected_version then
    raise exception 'game session version conflict' using errcode = '40001';
  end if;
  if not exists (select 1 from public.campaign_members cm
    where cm.campaign_id = v_session.campaign_id and cm.user_id = p_actor_user_id and cm.role = 'master') then
    raise exception 'only a master may start combat' using errcode = '42501';
  end if;
  if v_session.mode = 'combat' then raise exception 'combat already started' using errcode = '55000'; end if;

  select count(*) into v_count from public.game_combatants where session_id = p_session_id;
  if v_count < 2 or jsonb_array_length(p_initiative) <> v_count then
    raise exception 'initiative must include every combatant; at least two are required' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_initiative) e
    where jsonb_typeof(e) <> 'object'
       or coalesce(e->>'combatant_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
       or coalesce(e->>'roll','') !~ '^(20|1[0-9]|[1-9])$'
       or coalesce(e->>'total','') !~ '^-?[0-9]+$'
  ) then raise exception 'invalid initiative entry' using errcode = '22023'; end if;
  if (select count(distinct e->>'combatant_id') from jsonb_array_elements(p_initiative) e) <> v_count then
    raise exception 'initiative contains duplicate combatants' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_initiative) e
    where not exists (select 1 from public.game_combatants gc
      where gc.id = (e->>'combatant_id')::uuid and gc.session_id = p_session_id)
  ) then raise exception 'initiative contains a foreign combatant' using errcode = '22023'; end if;

  for v_item in select value from jsonb_array_elements(p_initiative) loop
    v_id := (v_item->>'combatant_id')::uuid;
    v_roll := (v_item->>'roll')::integer;
    v_total := (v_item->>'total')::integer;
    update public.game_combatants
      set initiative = v_total, initiative_order = v_order,
          resources = jsonb_set(
            jsonb_set(
              jsonb_set(coalesce(resources,'{}'::jsonb), '{movement_used}', '0'::jsonb, true),
              '{action_used}', 'false'::jsonb, true),
            '{bonus_action_used}', 'false'::jsonb, true),
          '{reaction_used}', 'false'::jsonb, true),
          updated_at = now()
      where id = v_id;
    if v_order = 0 then v_first := v_id; end if;
    v_order := v_order + 1;
  end loop;

  v_version := v_session.state_version + 1;
  select coalesce(max(sequence),0)+1 into v_sequence from public.game_events where session_id=p_session_id;
  update public.game_sessions set mode='combat', current_round=1, current_turn_index=0,
    active_combatant_id=v_first, state_version=v_version, updated_at=now()
    where id=p_session_id;
  insert into public.game_events(session_id,sequence,state_version,actor_user_id,event_type,payload)
  values(p_session_id,v_sequence,v_version,p_actor_user_id,'combat_started',
    jsonb_build_object('round',1,'active_combatant_id',v_first,'initiative',p_initiative));
  return jsonb_build_object('round',1,'turn_index',0,'active_combatant_id',v_first,
    'state_version',v_version,'sequence',v_sequence);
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
  v_count integer;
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

  select count(*) into v_count from public.game_combatants
    where session_id=p_session_id and initiative_order is not null;
  if v_count < 2 then raise exception 'combat initiative is incomplete' using errcode='22023'; end if;
  v_next_index := (v_session.current_turn_index + 1) % v_count;
  v_round := v_session.current_round + case when v_next_index = 0 then 1 else 0 end;
  select * into v_next from public.game_combatants
    where session_id=p_session_id and initiative_order=v_next_index for update;
  if not found then raise exception 'next combatant not found' using errcode='P0002'; end if;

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
      'round',v_round,'turn_index',v_next_index));
  return jsonb_build_object('round',v_round,'turn_index',v_next_index,
    'active_combatant_id',v_next.id,'state_version',v_version,'sequence',v_sequence);
end;
$$;

revoke all on function public.start_game_combat_atomic(uuid,bigint,uuid,jsonb) from public,anon,authenticated;
revoke all on function public.end_game_turn_atomic(uuid,bigint,uuid) from public,anon,authenticated;
grant execute on function public.start_game_combat_atomic(uuid,bigint,uuid,jsonb) to service_role;
grant execute on function public.end_game_turn_atomic(uuid,bigint,uuid) to service_role;
