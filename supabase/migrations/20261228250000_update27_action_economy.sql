-- Update27: integrate the action economy with persisted combat actions and movement.
-- Rogue level 2+ can also Dash or Disengage as a bonus action (Cunning Action).
-- Disengage marks the current turn so opportunity attacks can be suppressed.

create or replace function public.use_game_combat_action_atomic(
  p_session_id uuid,
  p_combatant_id uuid,
  p_expected_version bigint,
  p_actor_user_id uuid,
  p_action text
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
  v_speed integer;
  v_used integer;
  v_attacks_used integer;
  v_turn_key text;
  v_version bigint;
  v_sequence bigint;
  v_conditions jsonb;
  v_is_bonus boolean;
  v_character public.characters%rowtype;
  v_existing_dash integer;
begin
  if p_session_id is null or p_combatant_id is null or p_actor_user_id is null
     or p_expected_version is null or p_expected_version < 0
     or p_action is null or p_action not in ('dash', 'disengage', 'bonus_dash', 'bonus_disengage') then
    raise exception 'invalid combat action command' using errcode = '22023';
  end if;
  select * into v_session from public.game_sessions where id=p_session_id for update;
  if not found then raise exception 'game session not found' using errcode = 'P0002'; end if;
  if v_session.status <> 'active' or v_session.mode <> 'combat' then
    raise exception 'combat action requires active combat' using errcode = '55000';
  end if;
  if v_session.state_version <> p_expected_version then
    raise exception 'game session version conflict' using errcode = '40001';
  end if;
  if v_session.active_combatant_id is distinct from p_combatant_id then
    raise exception 'combat action is only available on the active turn' using errcode = '42501';
  end if;
  select * into v_member from public.campaign_members
   where campaign_id=v_session.campaign_id and user_id=p_actor_user_id;
  if not found then raise exception 'campaign membership required' using errcode = '42501'; end if;
  select * into v_combatant from public.game_combatants
   where id=p_combatant_id and session_id=p_session_id for update;
  if not found then raise exception 'combatant not found' using errcode = 'P0002'; end if;
  if v_member.role <> 'master'
     and (v_combatant.entity_type <> 'player' or v_member.character_id is null
       or v_member.character_id is distinct from v_combatant.character_id) then
    raise exception 'actor does not control active character' using errcode = '42501';
  end if;
  if coalesce((v_combatant.stat_block->>'hitPoints')::integer, 0) <= 0 then
    raise exception 'unconscious combatants cannot take actions' using errcode = '55000';
  end if;
  v_conditions := coalesce(v_combatant.stat_block->'conditions', '[]'::jsonb);
  if v_conditions ?| array['incapacitated','paralyzed','petrified','stunned','unconscious'] then
    raise exception 'incapacitated combatants cannot take actions' using errcode = '55000';
  end if;
  v_resources := coalesce(v_combatant.resources, '{}'::jsonb);
  v_is_bonus := p_action in ('bonus_dash','bonus_disengage');
  v_turn_key := coalesce(v_session.current_round,1)::text || ':'
    || coalesce(v_session.current_turn_index,0)::text || ':' || p_combatant_id::text;
  v_attacks_used := case when v_resources->>'attack_turn_key'=v_turn_key
    then coalesce(nullif(v_resources->>'attacks_used','')::integer,0) else 0 end;
  if v_is_bonus then
    if coalesce(v_resources->>'bonus_action_used','false')='true' then
      raise exception 'bonus action already used' using errcode = '55000';
    end if;
    if v_combatant.entity_type<>'player' or v_combatant.character_id is null then
      raise exception 'bonus Dash and Disengage require a player character feature' using errcode = '55000';
    end if;
    select * into v_character from public.characters where id=v_combatant.character_id and campaign_id=v_session.campaign_id;
    if not found or lower(coalesce(v_character.class_name,''))<>'rogue' or coalesce(v_character.level,0)<2 then
      raise exception 'Cunning Action requires Rogue level 2' using errcode = '42501';
    end if;
  else
    if coalesce(v_resources->>'action_used','false')='true' then
      raise exception 'action already used' using errcode = '55000';
    end if;
    if v_attacks_used > 0 then
      raise exception 'cannot use another action after starting the Attack action' using errcode = '55000';
    end if;
  end if;
  v_speed := coalesce((v_combatant.stat_block->>'speed')::integer,0);
  if v_speed < 0 or v_speed > 120 then
    raise exception 'invalid creature speed' using errcode = '22023';
  end if;
  v_used := coalesce(nullif(v_resources->>'movement_used','')::integer,0);
  v_existing_dash := coalesce(nullif(v_resources->>'dash_bonus','')::integer,0);
  if v_used < 0 or v_existing_dash < 0
     or v_existing_dash > v_speed * 2
     or v_used > v_speed + v_existing_dash then
    raise exception 'invalid movement used or Dash bonus' using errcode = '22023';
  end if;

  if v_is_bonus then
    v_resources := jsonb_set(v_resources,'{bonus_action_used}','true'::jsonb,true);
  else
    v_resources := jsonb_set(v_resources,'{action_used}','true'::jsonb,true);
  end if;
  if p_action in ('dash','bonus_dash') then
    v_existing_dash := coalesce(nullif(v_resources->>'dash_bonus','')::integer,0);
    if v_existing_dash + v_speed > v_speed * 2 then
      raise exception 'Dash movement bonus limit exceeded' using errcode = '55000';
    end if;
    v_resources := jsonb_set(v_resources,'{dash_bonus}',to_jsonb(v_existing_dash+v_speed),true);
  else
    v_resources := jsonb_set(v_resources,'{disengaged_turn_key}',to_jsonb(v_turn_key),true);
  end if;
  update public.game_combatants set resources=v_resources,updated_at=now() where id=p_combatant_id;
  v_version := v_session.state_version+1;
  select coalesce(max(sequence),0)+1 into v_sequence from public.game_events where session_id=p_session_id;
  update public.game_sessions set state_version=v_version,updated_at=now() where id=p_session_id;
  insert into public.game_events(session_id,sequence,state_version,actor_user_id,event_type,payload)
  values(p_session_id,v_sequence,v_version,p_actor_user_id,'combat_action_used',
    jsonb_build_object('combatant_id',p_combatant_id,'action',p_action,
      'dash_bonus',case when p_action in ('dash','bonus_dash') then v_speed else 0 end,
      'bonus_action',v_is_bonus,
      'disengaged',p_action in ('disengage','bonus_disengage')));
  return jsonb_build_object('combatant_id',p_combatant_id,'action',p_action,
    'dash_bonus',case when p_action in ('dash','bonus_dash') then v_speed else 0 end,
    'bonus_action',v_is_bonus,
    'disengaged',p_action in ('disengage','bonus_disengage'),'state_version',v_version,'sequence',v_sequence);
end;
$$;

revoke all on function public.use_game_combat_action_atomic(uuid, uuid, bigint, uuid, text)
  from public, anon, authenticated;
grant execute on function public.use_game_combat_action_atomic(uuid, uuid, bigint, uuid, text)
  to service_role;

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
  v_dash_bonus integer;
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
  v_dash_bonus := coalesce(nullif(v_resources->>'dash_bonus', '')::integer, 0);
  if v_dash_bonus < 0 or v_dash_bonus > v_speed * 2 or v_used < 0 or v_used > v_speed + v_dash_bonus then
    raise exception 'stored movement usage or Dash bonus is invalid' using errcode = '22023';
  end if;
  v_remaining := v_speed + v_dash_bonus - v_used;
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

-- Reset all turn-local resources when combat starts.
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

  select count(*) into v_count
    from public.game_combatants gc
   where gc.session_id = p_session_id
     and (
       (gc.entity_type = 'player'
         and coalesce(gc.resources #>> '{death_saves,status}', 'active') <> 'dead')
       or
       (gc.entity_type <> 'player'
         and coalesce((gc.stat_block->>'hitPoints')::integer, 0) > 0)
     );

  if v_count < 2 or jsonb_array_length(p_initiative) <> v_count then
    raise exception 'initiative must include every eligible combatant; at least two are required'
      using errcode = '22023';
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
      where gc.id = (e->>'combatant_id')::uuid
        and gc.session_id = p_session_id
        and (
          (gc.entity_type = 'player'
            and coalesce(gc.resources #>> '{death_saves,status}', 'active') <> 'dead')
          or
          (gc.entity_type <> 'player'
            and coalesce((gc.stat_block->>'hitPoints')::integer, 0) > 0)
        )) 
  ) then raise exception 'initiative contains a foreign combatant' using errcode = '22023'; end if;

  update public.game_combatants gc
     set initiative = null,
         initiative_order = null,
         updated_at = now()
   where gc.session_id = p_session_id
     and not (
       (gc.entity_type = 'player'
         and coalesce(gc.resources #>> '{death_saves,status}', 'active') <> 'dead')
       or
       (gc.entity_type <> 'player'
         and coalesce((gc.stat_block->>'hitPoints')::integer, 0) > 0)
     );

  for v_item in select value from jsonb_array_elements(p_initiative) loop
    v_id := (v_item->>'combatant_id')::uuid;
    v_roll := (v_item->>'roll')::integer;
    v_total := (v_item->>'total')::integer;
    update public.game_combatants
      set initiative = v_total, initiative_order = v_order,
          resources = (
            jsonb_set(
              jsonb_set(
                jsonb_set(
                  jsonb_set(coalesce(resources,'{}'::jsonb), '{movement_used}', '0'::jsonb, true),
                  '{action_used}', 'false'::jsonb, true),
                '{bonus_action_used}', 'false'::jsonb, true),
              '{reaction_used}', 'false'::jsonb, true),
            '{dash_bonus}', '0'::jsonb, true
            ) - 'disengaged_turn_key' - 'death_save_turn_key' - 'attack_turn_key' - 'attacks_used' - 'qualifying_attack_turn_key' - 'loading_turn_key' - 'loading_weapon_ids'
          ),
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


revoke all on function public.start_game_combat_atomic(uuid, bigint, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.start_game_combat_atomic(uuid, bigint, uuid, jsonb) to service_role;
