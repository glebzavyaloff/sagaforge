-- Update27: SagaForge house rule — all ammunition is unlimited.
-- This supersedes Update26's arrow-only normalization. Crossbow bolts and every
-- other legacy ammunition type are also removed from persisted combat profiles.

create or replace function public.normalize_unlimited_ammunition()
returns trigger
language plpgsql
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_weapons jsonb;
  v_clean_weapons jsonb;
begin
  -- Weapon attack RPCs attach this transient property to the new stat block.
  -- Move it into resources so death counters persist without polluting Creature data.
  if jsonb_typeof(new.stat_block->'deathSaveState') = 'object' then
    new.resources := jsonb_set(
      coalesce(new.resources, '{}'::jsonb),
      '{death_saves}', new.stat_block->'deathSaveState', true
    );
    new.stat_block := new.stat_block - 'deathSaveState';
  end if;

  v_weapons := new.stat_block->'weapons';
  if jsonb_typeof(v_weapons) = 'array' then
    select coalesce(
      jsonb_agg(weapon.value - 'ammunitionType' order by weapon.ordinality),
      '[]'::jsonb
    )
      into v_clean_weapons
      from jsonb_array_elements(v_weapons) with ordinality as weapon(value, ordinality);
    new.stat_block := jsonb_set(new.stat_block, '{weapons}', v_clean_weapons, true);
  end if;

  if jsonb_typeof(new.resources) = 'object' then
    new.resources := new.resources - 'ammunition';
  end if;
  return new;
end;
$$;

drop trigger if exists game_combatants_unlimited_arrows on public.game_combatants;
drop trigger if exists game_combatants_unlimited_ammunition on public.game_combatants;
create trigger game_combatants_unlimited_ammunition
before insert or update of stat_block, resources on public.game_combatants
for each row execute function public.normalize_unlimited_ammunition();

-- Normalize existing rows, including crossbow bolts and old ammunition counters.
update public.game_combatants
   set stat_block = stat_block,
       resources = coalesce(resources, '{}'::jsonb)
 where exists (
          select 1
            from jsonb_array_elements(
              case when jsonb_typeof(stat_block->'weapons') = 'array'
                   then stat_block->'weapons' else '[]'::jsonb end
            ) as weapon(value)
           where weapon.value ? 'ammunitionType'
        )
    or (jsonb_typeof(resources) = 'object' and resources ? 'ammunition');

comment on function public.normalize_unlimited_ammunition() is
  'SagaForge house rule: ammunition is unlimited; strips legacy ammunition metadata and counters.';

-- Update26 only counted monsters. Update27 also treats explicitly hostile NPCs
-- as enemies, while allied and neutral NPCs never keep combat running.
create or replace function public.finish_game_combat_if_no_hostiles_atomic(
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
  v_member public.campaign_members%rowtype;
  v_living_hostiles integer;
  v_defeated_hostiles integer;
  v_version bigint;
  v_sequence bigint;
begin
  if p_session_id is null or p_actor_user_id is null
     or p_expected_version is null or p_expected_version < 0 then
    raise exception 'invalid combat finalization command' using errcode = '22023';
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
    raise exception 'game session version conflict' using errcode = '40001';
  end if;

  select * into v_member
    from public.campaign_members
   where campaign_id = v_session.campaign_id
     and user_id = p_actor_user_id;
  if not found then
    raise exception 'campaign membership required' using errcode = '42501';
  end if;

  if v_session.mode <> 'combat' then
    return jsonb_build_object(
      'combat_ended', false,
      'state_version', v_session.state_version,
      'living_hostiles', 0
    );
  end if;

  select count(*)::integer into v_living_hostiles
    from public.game_combatants gc
   where gc.session_id = p_session_id
     and (gc.entity_type = 'monster'
       or (gc.entity_type = 'npc' and gc.resources->>'combat_side' = 'enemy'))
     and coalesce((gc.stat_block->>'hitPoints')::integer, 0) > 0;

  if v_living_hostiles > 0 then
    return jsonb_build_object(
      'combat_ended', false,
      'state_version', v_session.state_version,
      'living_hostiles', v_living_hostiles
    );
  end if;

  select count(*)::integer into v_defeated_hostiles
    from public.game_combatants gc
   where gc.session_id = p_session_id
     and (gc.entity_type = 'monster'
       or (gc.entity_type = 'npc' and gc.resources->>'combat_side' = 'enemy'))
     and coalesce((gc.stat_block->>'hitPoints')::integer, 0) <= 0;

  v_version := v_session.state_version + 1;
  select coalesce(max(sequence), 0) + 1
    into v_sequence
    from public.game_events
   where session_id = p_session_id;

  update public.game_sessions
     set mode = 'exploration',
         active_combatant_id = null,
         current_round = 0,
         current_turn_index = 0,
         state_version = v_version,
         updated_at = now()
   where id = p_session_id;

  insert into public.game_events (
    session_id, sequence, state_version, actor_user_id, event_type, payload
  ) values (
    p_session_id, v_sequence, v_version, p_actor_user_id, 'combat_ended',
    jsonb_build_object(
      'reason', 'all_hostile_combatants_defeated',
      'defeated_hostiles', v_defeated_hostiles,
      'corpses_retained_on_map', true
    )
  );

  return jsonb_build_object(
    'combat_ended', true,
    'state_version', v_version,
    'sequence', v_sequence,
    'living_hostiles', 0,
    'defeated_hostiles', v_defeated_hostiles
  );
end;
$$;

revoke all on function public.finish_game_combat_if_no_hostiles_atomic(uuid, bigint, uuid)
  from public, anon, authenticated;
grant execute on function public.finish_game_combat_if_no_hostiles_atomic(uuid, bigint, uuid)
  to service_role;
