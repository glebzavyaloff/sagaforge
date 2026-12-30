-- SagaForge 020: support persisted Extra Attack / monster Multiattack routines.
-- Attack counts are scoped to a concrete initiative turn so legacy turn reset functions
-- do not need to be rewritten and stale counts cannot leak into a later turn.
create or replace function public.resolve_game_weapon_attack_sequence_atomic(
  p_session_id uuid,
  p_attacker_id uuid,
  p_target_id uuid,
  p_expected_version bigint,
  p_actor_user_id uuid,
  p_weapon_id text,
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
  v_version bigint;
  v_sequence bigint;
  v_turn_key text;
  v_attacks_used integer;
  v_attacks_per_action integer;
  v_expected_weapon text;
  v_entry jsonb;
  v_slot integer;
  v_count integer;
  v_action_used boolean;
begin
  if p_session_id is null or p_attacker_id is null or p_target_id is null
     or p_actor_user_id is null or p_expected_version is null or p_expected_version < 0
     or p_attacker_id = p_target_id or p_weapon_id is null or length(p_weapon_id) < 1 or length(p_weapon_id) > 80
     or jsonb_typeof(p_target_stat_block) is distinct from 'object'
     or jsonb_typeof(p_attack_result) is distinct from 'object' then
    raise exception 'invalid weapon attack command' using errcode='22023';
  end if;
  select * into v_session from public.game_sessions where id=p_session_id for update;
  if not found then raise exception 'game session not found' using errcode='P0002'; end if;
  if v_session.status <> 'active' or v_session.mode <> 'combat' then
    raise exception 'session is not in active combat' using errcode='55000';
  end if;
  if v_session.state_version <> p_expected_version then
    raise exception 'game session version conflict' using errcode='40001';
  end if;
  if v_session.active_combatant_id <> p_attacker_id then
    raise exception 'attacker does not own active turn' using errcode='42501';
  end if;
  select * into v_member from public.campaign_members
    where campaign_id=v_session.campaign_id and user_id=p_actor_user_id;
  if not found then raise exception 'campaign membership required' using errcode='42501'; end if;
  select * into v_attacker from public.game_combatants
    where id=p_attacker_id and session_id=p_session_id for update;
  if not found then raise exception 'attacker not found' using errcode='P0002'; end if;
  select * into v_target from public.game_combatants
    where id=p_target_id and session_id=p_session_id for update;
  if not found then raise exception 'target not found in session' using errcode='P0002'; end if;
  if v_member.role <> 'master' and
     (v_attacker.entity_type <> 'player' or v_member.character_id is null
       or v_member.character_id <> v_attacker.character_id) then
    raise exception 'only active player or master may attack' using errcode='42501';
  end if;
  if v_attacker.entity_type <> 'player' and v_member.role <> 'master' then
    raise exception 'only master may control non-player combatants' using errcode='42501';
  end if;

  v_attacks_per_action := coalesce((v_attacker.stat_block #>> '{attackProfile,attacksPerAction}')::integer,1);
  if v_attacks_per_action < 1 or v_attacks_per_action > 8 then
    raise exception 'invalid persisted attack profile' using errcode='22023';
  end if;
  if jsonb_typeof(v_attacker.stat_block #> '{attackProfile,multiattack}') = 'array' then
    if exists (
      select 1 from jsonb_array_elements(v_attacker.stat_block #> '{attackProfile,multiattack}') e
      where coalesce(e->>'weaponId','') = ''
         or coalesce(e->>'count','') !~ '^[1-8]$'
    ) or (
      select coalesce(sum((e->>'count')::integer),0)
      from jsonb_array_elements(v_attacker.stat_block #> '{attackProfile,multiattack}') e
    ) <> v_attacks_per_action then
      raise exception 'invalid persisted multiattack sequence' using errcode='22023';
    end if;
  end if;
  v_turn_key := coalesce(v_session.current_round,1)::text || ':' ||
    coalesce(v_session.current_turn_index,0)::text || ':' || p_attacker_id::text;
  v_resources := coalesce(v_attacker.resources,'{}'::jsonb);
  if v_resources->>'attack_turn_key' = v_turn_key then
    v_attacks_used := coalesce((v_resources->>'attacks_used')::integer,0);
  else
    v_attacks_used := 0;
  end if;
  if v_attacks_used < 0 or v_attacks_used >= v_attacks_per_action then
    raise exception 'all attacks in action already used' using errcode='55000';
  end if;
  if coalesce(v_resources->>'action_used','false') = 'true' then
    raise exception 'action already used' using errcode='55000';
  end if;

  if not exists (
    select 1 from jsonb_array_elements(coalesce(v_attacker.stat_block->'weapons','[]'::jsonb)) w
    where w->>'id' = p_weapon_id
  ) then
    raise exception 'weapon is not in persisted attacker profile' using errcode='22023';
  end if;

  -- Multiattack is a master-authored ordered routine. Each slot can only use its declared weapon.
  if jsonb_typeof(v_attacker.stat_block #> '{attackProfile,multiattack}') = 'array' then
    v_slot := v_attacks_used;
    for v_entry in select value from jsonb_array_elements(v_attacker.stat_block #> '{attackProfile,multiattack}') loop
      v_count := coalesce((v_entry->>'count')::integer,0);
      if v_slot < v_count then
        v_expected_weapon := v_entry->>'weaponId';
        exit;
      end if;
      v_slot := v_slot - v_count;
    end loop;
    if v_expected_weapon is null or v_expected_weapon <> p_weapon_id then
      raise exception 'weapon does not match next multiattack slot' using errcode='22023';
    end if;
  end if;

  if coalesce((p_target_stat_block->>'hitPoints')::integer,-1) < 0
     or coalesce((p_target_stat_block->>'hitPoints')::integer,-1) > coalesce((p_target_stat_block->>'maxHitPoints')::integer,-1)
     or coalesce((p_target_stat_block->>'temporaryHitPoints')::integer,-1) < 0 then
    raise exception 'invalid resolved target hit points' using errcode='22023';
  end if;

  v_attacks_used := v_attacks_used + 1;
  v_action_used := v_attacks_used >= v_attacks_per_action;
  v_resources := jsonb_set(v_resources,'{attack_turn_key}',to_jsonb(v_turn_key),true);
  v_resources := jsonb_set(v_resources,'{attacks_used}',to_jsonb(v_attacks_used),true);
  v_resources := jsonb_set(v_resources,'{action_used}',to_jsonb(v_action_used),true);
  update public.game_combatants set resources=v_resources, updated_at=now() where id=p_attacker_id;
  update public.game_combatants set stat_block=p_target_stat_block, updated_at=now() where id=p_target_id;
  v_version := v_session.state_version + 1;
  select coalesce(max(sequence),0)+1 into v_sequence from public.game_events where session_id=p_session_id;
  update public.game_sessions set state_version=v_version, updated_at=now() where id=p_session_id;
  insert into public.game_events(session_id,sequence,state_version,actor_user_id,event_type,payload)
  values(p_session_id,v_sequence,v_version,p_actor_user_id,'weapon_attack_resolved',
    p_attack_result || jsonb_build_object('attack_number',v_attacks_used,'attacks_per_action',v_attacks_per_action));
  return jsonb_build_object('attacker_id',p_attacker_id,'target_id',p_target_id,
    'state_version',v_version,'sequence',v_sequence,
    'target_hit_points',(p_target_stat_block->>'hitPoints')::integer,
    'target_temporary_hit_points',(p_target_stat_block->>'temporaryHitPoints')::integer,
    'attacks_used',v_attacks_used,'attacks_per_action',v_attacks_per_action,
    'action_used',v_action_used);
end;
$$;

revoke all on function public.resolve_game_weapon_attack_sequence_atomic(uuid,uuid,uuid,bigint,uuid,text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.resolve_game_weapon_attack_sequence_atomic(uuid,uuid,uuid,bigint,uuid,text,jsonb,jsonb) to service_role;
