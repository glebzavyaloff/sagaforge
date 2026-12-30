-- SagaForge 019: atomic server-resolved weapon attacks.
-- Only the trusted server role can call this function. The API computes dice/rules
-- from persisted combatant snapshots; this function serializes and commits the result.
create or replace function public.resolve_game_weapon_attack_atomic(
  p_session_id uuid,
  p_attacker_id uuid,
  p_target_id uuid,
  p_expected_version bigint,
  p_actor_user_id uuid,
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
begin
  if p_session_id is null or p_attacker_id is null or p_target_id is null
     or p_actor_user_id is null or p_expected_version is null or p_expected_version < 0
     or p_attacker_id = p_target_id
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
  if coalesce(v_attacker.resources->>'action_used','false') = 'true' then
    raise exception 'action already used' using errcode='55000';
  end if;
  if coalesce((p_target_stat_block->>'hitPoints')::integer,-1) < 0
     or coalesce((p_target_stat_block->>'hitPoints')::integer,-1) > coalesce((p_target_stat_block->>'maxHitPoints')::integer,-1)
     or coalesce((p_target_stat_block->>'temporaryHitPoints')::integer,-1) < 0 then
    raise exception 'invalid resolved target hit points' using errcode='22023';
  end if;

  v_resources := jsonb_set(coalesce(v_attacker.resources,'{}'::jsonb),'{action_used}','true'::jsonb,true);
  update public.game_combatants set resources=v_resources, updated_at=now() where id=p_attacker_id;
  update public.game_combatants set stat_block=p_target_stat_block, updated_at=now() where id=p_target_id;
  v_version := v_session.state_version + 1;
  select coalesce(max(sequence),0)+1 into v_sequence from public.game_events where session_id=p_session_id;
  update public.game_sessions set state_version=v_version, updated_at=now() where id=p_session_id;
  insert into public.game_events(session_id,sequence,state_version,actor_user_id,event_type,payload)
  values(p_session_id,v_sequence,v_version,p_actor_user_id,'weapon_attack_resolved',p_attack_result);
  return jsonb_build_object('attacker_id',p_attacker_id,'target_id',p_target_id,
    'state_version',v_version,'sequence',v_sequence,
    'target_hit_points',(p_target_stat_block->>'hitPoints')::integer,
    'target_temporary_hit_points',(p_target_stat_block->>'temporaryHitPoints')::integer,
    'action_used',true);
end;
$$;

revoke all on function public.resolve_game_weapon_attack_atomic(uuid,uuid,uuid,bigint,uuid,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.resolve_game_weapon_attack_atomic(uuid,uuid,uuid,bigint,uuid,jsonb,jsonb) to service_role;
