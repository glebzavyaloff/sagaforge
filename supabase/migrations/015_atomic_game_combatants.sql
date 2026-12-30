-- SagaForge 015: atomic combatant creation with event/version update.
-- This RPC is intended to be called only from trusted server code using service_role.
-- It verifies campaign-master membership again inside the transaction.

create or replace function public.add_game_combatant_atomic(
  p_session_id uuid,
  p_expected_version bigint,
  p_actor_user_id uuid,
  p_combatant jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_session public.game_sessions%rowtype;
  v_combatant_id uuid := gen_random_uuid();
  v_entity_type text;
  v_name text;
  v_character_id uuid;
  v_x integer;
  v_y integer;
  v_initiative integer;
  v_initiative_order integer;
  v_stat_block jsonb;
  v_conditions jsonb;
  v_resources jsonb;
  v_sequence bigint;
  v_next_version bigint;
begin
  if p_session_id is null or p_actor_user_id is null
     or p_expected_version is null or p_expected_version < 0 then
    raise exception 'session, actor, and a non-negative expected version are required'
      using errcode = '22023';
  end if;

  if jsonb_typeof(p_combatant) is distinct from 'object' then
    raise exception 'combatant must be a JSON object' using errcode = '22023';
  end if;

  select *
    into v_session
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

  if not exists (
    select 1
      from public.campaign_members cm
     where cm.campaign_id = v_session.campaign_id
       and cm.user_id = p_actor_user_id
       and cm.role = 'master'
  ) then
    raise exception 'only a campaign master may add combatants' using errcode = '42501';
  end if;

  v_entity_type := p_combatant->>'entity_type';
  v_name := nullif(btrim(p_combatant->>'name'), '');
  v_stat_block := p_combatant->'stat_block';

  if v_entity_type is null or v_entity_type not in ('player', 'monster', 'npc') then
    raise exception 'invalid combatant entity_type' using errcode = '22023';
  end if;
  if v_name is null or length(v_name) > 100 then
    raise exception 'combatant name is required and must be at most 100 characters' using errcode = '22023';
  end if;
  if jsonb_typeof(v_stat_block) is distinct from 'object' then
    raise exception 'stat_block must be a JSON object' using errcode = '22023';
  end if;

  if jsonb_typeof(p_combatant->'position_x') is distinct from 'number'
     or (p_combatant->>'position_x') !~ '^-?[0-9]+$'
     or jsonb_typeof(p_combatant->'position_y') is distinct from 'number'
     or (p_combatant->>'position_y') !~ '^-?[0-9]+$' then
    raise exception 'position coordinates must be integers' using errcode = '22023';
  end if;

  v_x := (p_combatant->>'position_x')::integer;
  v_y := (p_combatant->>'position_y')::integer;

  if v_x < 0 or v_y < 0 or v_x >= v_session.map_width or v_y >= v_session.map_height then
    raise exception 'combatant position is outside the map' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.game_combatants gc
     where gc.session_id = p_session_id
       and gc.position_x = v_x
       and gc.position_y = v_y
  ) then
    raise exception 'map cell is already occupied' using errcode = '23505';
  end if;

  if nullif(p_combatant->>'character_id', '') is not null then
    if (p_combatant->>'character_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
      raise exception 'character_id must be a UUID' using errcode = '22023';
    end if;
    v_character_id := (p_combatant->>'character_id')::uuid;

    if not exists (
      select 1 from public.characters c
       where c.id = v_character_id
         and c.campaign_id = v_session.campaign_id
    ) then
      raise exception 'character does not belong to this campaign' using errcode = '22023';
    end if;
  else
    v_character_id := null;
  end if;

  if v_entity_type = 'player' and v_character_id is null then
    raise exception 'player combatants require a campaign character' using errcode = '22023';
  end if;

  if p_combatant ? 'initiative' and p_combatant->'initiative' <> 'null'::jsonb then
    if jsonb_typeof(p_combatant->'initiative') is distinct from 'number'
       or (p_combatant->>'initiative') !~ '^-?[0-9]+$' then
      raise exception 'initiative must be an integer or null' using errcode = '22023';
    end if;
    v_initiative := (p_combatant->>'initiative')::integer;
  end if;

  if p_combatant ? 'initiative_order' and p_combatant->'initiative_order' <> 'null'::jsonb then
    if jsonb_typeof(p_combatant->'initiative_order') is distinct from 'number'
       or (p_combatant->>'initiative_order') !~ '^-?[0-9]+$' then
      raise exception 'initiative_order must be an integer or null' using errcode = '22023';
    end if;
    v_initiative_order := (p_combatant->>'initiative_order')::integer;
  end if;

  v_conditions := coalesce(p_combatant->'conditions', '[]'::jsonb);
  v_resources := coalesce(p_combatant->'resources', '{}'::jsonb);
  if jsonb_typeof(v_conditions) is distinct from 'array' then
    raise exception 'conditions must be a JSON array' using errcode = '22023';
  end if;
  if jsonb_typeof(v_resources) is distinct from 'object' then
    raise exception 'resources must be a JSON object' using errcode = '22023';
  end if;

  -- The database-generated combatant id is also the Creature id used by the engine.
  v_stat_block := jsonb_set(v_stat_block, '{id}', to_jsonb(v_combatant_id::text), true);

  insert into public.game_combatants (
    id, session_id, character_id, entity_type, name, stat_block,
    position_x, position_y, initiative, initiative_order, conditions, resources
  ) values (
    v_combatant_id, p_session_id, v_character_id, v_entity_type, v_name, v_stat_block,
    v_x, v_y, v_initiative, v_initiative_order, v_conditions, v_resources
  );

  v_next_version := v_session.state_version + 1;
  select coalesce(max(sequence), 0) + 1
    into v_sequence
    from public.game_events
   where session_id = p_session_id;

  update public.game_sessions
     set state_version = v_next_version,
         updated_at = now()
   where id = p_session_id;

  insert into public.game_events (
    session_id, sequence, state_version, actor_user_id, event_type, payload
  ) values (
    p_session_id,
    v_sequence,
    v_next_version,
    p_actor_user_id,
    'combatant_added',
    jsonb_build_object(
      'combatant_id', v_combatant_id,
      'entity_type', v_entity_type,
      'name', v_name,
      'position', jsonb_build_object('x', v_x, 'y', v_y),
      'character_id', v_character_id
    )
  );

  return jsonb_build_object(
    'combatant_id', v_combatant_id,
    'state_version', v_next_version,
    'sequence', v_sequence
  );
end;
$$;

revoke all on function public.add_game_combatant_atomic(uuid, bigint, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.add_game_combatant_atomic(uuid, bigint, uuid, jsonb) to service_role;
