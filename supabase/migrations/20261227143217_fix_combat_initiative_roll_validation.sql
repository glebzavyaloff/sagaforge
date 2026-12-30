CREATE OR REPLACE FUNCTION public.start_game_combat_atomic(
  p_session_id uuid,
  p_expected_version bigint,
  p_actor_user_id uuid,
  p_initiative jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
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
$function$;;
