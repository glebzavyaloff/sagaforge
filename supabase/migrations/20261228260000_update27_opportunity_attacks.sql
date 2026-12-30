-- Update27: atomically spend an off-turn reaction and apply one opportunity attack.
-- Geometry and the resolved dice are calculated by the server API; this RPC rechecks
-- the turn version, allegiance, reach, weapon type, Disengage and reaction availability.

create or replace function public.resolve_game_opportunity_attack_atomic(
  p_session_id uuid,
  p_attacker_id uuid,
  p_target_id uuid,
  p_expected_version bigint,
  p_actor_user_id uuid,
  p_weapon_id text,
  p_from_x integer,
  p_from_y integer,
  p_trigger_from_x integer,
  p_trigger_from_y integer,
  p_to_x integer,
  p_to_y integer,
  p_target_stat_block jsonb,
  p_attack_result jsonb
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_session public.game_sessions%rowtype;
  v_attacker public.game_combatants%rowtype;
  v_target public.game_combatants%rowtype;
  v_member public.campaign_members%rowtype;
  v_resources jsonb;
  v_weapon jsonb;
  v_attacker_side text;
  v_target_side text;
  v_reach integer;
  v_from_distance integer;
  v_to_distance integer;
  v_turn_key text;
  v_version bigint;
  v_sequence bigint;
begin
  if p_session_id is null or p_attacker_id is null or p_target_id is null
     or p_actor_user_id is null or p_expected_version is null or p_expected_version < 0
     or coalesce(p_weapon_id,'') = ''
     or p_from_x is null or p_from_y is null
     or p_trigger_from_x is null or p_trigger_from_y is null
     or p_to_x is null or p_to_y is null
     or p_target_stat_block is null or jsonb_typeof(p_target_stat_block) is distinct from 'object'
     or p_attack_result is null or jsonb_typeof(p_attack_result) is distinct from 'object' then
    raise exception 'invalid opportunity attack command' using errcode = '22023';
  end if;
  select * into v_session from public.game_sessions where id=p_session_id for update;
  if not found then raise exception 'game session not found' using errcode = 'P0002'; end if;
  if v_session.status <> 'active' or v_session.mode <> 'combat' then
    raise exception 'opportunity attack requires active combat' using errcode = '55000';
  end if;
  if v_session.state_version <> p_expected_version then
    raise exception 'game session version conflict' using errcode = '40001';
  end if;
  select * into v_member from public.campaign_members
   where campaign_id=v_session.campaign_id and user_id=p_actor_user_id;
  if not found then raise exception 'campaign membership required' using errcode = '42501'; end if;
  select * into v_attacker from public.game_combatants
   where id=p_attacker_id and session_id=p_session_id for update;
  if not found then raise exception 'opportunity attacker not found' using errcode = 'P0002'; end if;
  select * into v_target from public.game_combatants
   where id=p_target_id and session_id=p_session_id for update;
  if not found then raise exception 'moving combatant not found' using errcode = 'P0002'; end if;
  if p_attacker_id = p_target_id then raise exception 'self opportunity attack is invalid' using errcode = '22023'; end if;
  if v_target.position_x <> p_from_x or v_target.position_y <> p_from_y then
    raise exception 'moving combatant position changed' using errcode = '40001';
  end if;
  if coalesce((v_attacker.stat_block->>'hitPoints')::integer,0) <= 0
     or coalesce(v_attacker.resources->>'reaction_used','false') = 'true'
     or coalesce(v_attacker.stat_block->'conditions','[]'::jsonb) ?| array['incapacitated','paralyzed','petrified','stunned','unconscious'] then
    raise exception 'opportunity attacker cannot use a reaction' using errcode = '55000';
  end if;
  v_resources := coalesce(v_target.resources,'{}'::jsonb);
  v_turn_key := coalesce(v_session.current_round,1)::text || ':'
    || coalesce(v_session.current_turn_index,0)::text || ':' || p_target_id::text;
  if v_resources->>'disengaged_turn_key' = v_turn_key then
    raise exception 'target has used Disengage' using errcode = '55000';
  end if;

  v_attacker_side := case v_attacker.entity_type
    when 'monster' then 'enemy'
    when 'player' then 'ally'
    else coalesce(v_attacker.resources->>'combat_side','neutral') end;
  v_target_side := case v_target.entity_type
    when 'monster' then 'enemy'
    when 'player' then 'ally'
    else coalesce(v_target.resources->>'combat_side','neutral') end;
  if v_attacker_side not in ('enemy','ally') or v_target_side not in ('enemy','ally')
     or v_attacker_side = v_target_side then
    raise exception 'combatants are not hostile to one another' using errcode = '42501';
  end if;

  select value into v_weapon
    from jsonb_array_elements(coalesce(v_attacker.stat_block->'weapons','[]'::jsonb)) as weapon(value)
   where value->>'id'=p_weapon_id limit 1;
  if v_weapon is null then raise exception 'opportunity weapon not found' using errcode = '22023'; end if;
  if coalesce(v_weapon->>'weaponType',
       case when coalesce((v_weapon->>'rangeFeet')::integer,5) > coalesce((v_weapon->>'reachFeet')::integer,5)
         then 'ranged' else 'melee' end) <> 'melee' then
    raise exception 'opportunity attacks require a melee weapon' using errcode = '22023';
  end if;
  v_reach := coalesce(nullif(v_weapon->>'reachFeet','')::integer,5);
  if v_reach < 1 or v_reach > 30 then raise exception 'invalid melee reach' using errcode = '22023'; end if;
  v_from_distance := greatest(abs(p_trigger_from_x-v_attacker.position_x),abs(p_trigger_from_y-v_attacker.position_y))*5;
  v_to_distance := greatest(abs(p_to_x-v_attacker.position_x),abs(p_to_y-v_attacker.position_y))*5;
  if v_from_distance > v_reach or v_to_distance <= v_reach then
    raise exception 'target is not leaving melee reach' using errcode = '22023';
  end if;
  if coalesce((p_target_stat_block->>'hitPoints')::integer,-1) < 0
     or coalesce((p_target_stat_block->>'hitPoints')::integer,-1) > coalesce((p_target_stat_block->>'maxHitPoints')::integer,-1)
     or coalesce((p_target_stat_block->>'temporaryHitPoints')::integer,0) < 0 then
    raise exception 'invalid resolved opportunity attack hit points' using errcode = '22023';
  end if;

  v_resources := coalesce(v_attacker.resources,'{}'::jsonb);
  v_resources := jsonb_set(v_resources,'{reaction_used}','true'::jsonb,true);
  update public.game_combatants set resources=v_resources,updated_at=now() where id=p_attacker_id;
  update public.game_combatants set stat_block=p_target_stat_block,updated_at=now() where id=p_target_id;

  v_version := v_session.state_version+1;
  select coalesce(max(sequence),0)+1 into v_sequence from public.game_events where session_id=p_session_id;
  update public.game_sessions set state_version=v_version,updated_at=now() where id=p_session_id;
  insert into public.game_events(session_id,sequence,state_version,actor_user_id,event_type,payload)
  values(p_session_id,v_sequence,v_version,p_actor_user_id,'opportunity_attack_resolved',
    p_attack_result || jsonb_build_object('attacker_id',p_attacker_id,'target_id',p_target_id,
      'weapon_id',p_weapon_id,'reaction_used',true));
  return jsonb_build_object('attacker_id',p_attacker_id,'target_id',p_target_id,
    'state_version',v_version,'sequence',v_sequence,
    'target_hit_points',(p_target_stat_block->>'hitPoints')::integer,'reaction_used',true);
end;
$$;

revoke all on function public.resolve_game_opportunity_attack_atomic(uuid, uuid, uuid, bigint, uuid, text, integer, integer, integer, integer, integer, integer, jsonb, jsonb)
  from public, anon, authenticated;
grant execute on function public.resolve_game_opportunity_attack_atomic(uuid, uuid, uuid, bigint, uuid, text, integer, integer, integer, integer, integer, integer, jsonb, jsonb)
  to service_role;
