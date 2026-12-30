-- SagaForge campaign rule: arrows are unlimited. Remove the arrow counter
-- from persisted weapon profiles so the existing atomic attack RPC does not
-- demand or decrement an arrow stack. Crossbow bolts remain tracked normally.
create or replace function public.normalize_unlimited_arrow_weapons()
returns trigger
language plpgsql
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_weapons jsonb;
  v_clean_weapons jsonb;
begin
  v_weapons := new.stat_block->'weapons';
  if jsonb_typeof(v_weapons) = 'array' then
    select coalesce(
      jsonb_agg(
        case when weapon.value->>'ammunitionType' = 'arrow'
          then weapon.value - 'ammunitionType'
          else weapon.value
        end
        order by weapon.ordinality
      ),
      '[]'::jsonb
    )
      into v_clean_weapons
      from jsonb_array_elements(v_weapons) with ordinality as weapon(value, ordinality);
    new.stat_block := jsonb_set(new.stat_block, '{weapons}', v_clean_weapons, true);
  end if;
  return new;
end;
$$;

drop trigger if exists game_combatants_unlimited_arrows on public.game_combatants;
create trigger game_combatants_unlimited_arrows
before insert or update of stat_block on public.game_combatants
for each row execute function public.normalize_unlimited_arrow_weapons();

-- Normalize existing combatants once; the trigger applies to future snapshots.
update public.game_combatants
   set stat_block = stat_block
 where jsonb_typeof(stat_block->'weapons') = 'array'
   and exists (
     select 1
       from jsonb_array_elements(stat_block->'weapons') as weapon(value)
      where weapon.value->>'ammunitionType' = 'arrow'
   );

-- SagaForge Step25: synchronize canonical character equipment into active sessions.
-- Called after the inventory + combat profile transaction has committed.
create or replace function public.sync_active_game_combatant_profile_atomic(
  p_character_id uuid,
  p_campaign_id uuid,
  p_user_id uuid,
  p_profile jsonb
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_character public.characters%rowtype;
  v_member public.campaign_members%rowtype;
  v_session public.game_sessions%rowtype;
  v_combatant public.game_combatants%rowtype;
  v_version bigint;
  v_sequence bigint;
  v_synced integer := 0;
begin
  if p_character_id is null or p_campaign_id is null or p_user_id is null
     or jsonb_typeof(p_profile) is distinct from 'object'
     or jsonb_typeof(p_profile->'weapons') is distinct from 'array' then
    raise exception 'invalid active combat profile sync command' using errcode = '22023';
  end if;

  select * into v_character
    from public.characters
   where id = p_character_id and campaign_id = p_campaign_id;
  if not found then
    raise exception 'character does not belong to campaign' using errcode = 'P0002';
  end if;

  select * into v_member
    from public.campaign_members
   where campaign_id = p_campaign_id and user_id = p_user_id;
  if not found or (v_member.role <> 'master' and v_member.character_id is distinct from p_character_id) then
    raise exception 'actor cannot synchronize this character profile' using errcode = '42501';
  end if;

  for v_session in
    select gs.*
      from public.game_sessions gs
      join public.game_combatants gc on gc.session_id = gs.id
     where gs.campaign_id = p_campaign_id
       and gs.status = 'active'
       and gc.character_id = p_character_id
     order by gs.id
     for update of gs
  loop
    select * into v_combatant
      from public.game_combatants
     where session_id = v_session.id and character_id = p_character_id
     for update;
    if not found then
      continue;
    end if;

    update public.game_combatants
       set stat_block =
         jsonb_set(
           jsonb_set(
             jsonb_set(
               jsonb_set(
                 coalesce(stat_block, '{}'::jsonb),
                 '{weapons}', coalesce(p_profile->'weapons', '[]'::jsonb), true
               ),
               '{armorClass}', coalesce(p_profile->'armorClass', stat_block->'armorClass'), true
             ),
             '{attackProfile}', coalesce(p_profile->'attackProfile', stat_block->'attackProfile'), true
           ),
           '{twoWeaponFightingStyle}', coalesce(p_profile->'twoWeaponFightingStyle', 'false'::jsonb), true
         ),
         updated_at = now()
     where id = v_combatant.id;

    v_version := v_session.state_version + 1;
    select coalesce(max(sequence), 0) + 1
      into v_sequence
      from public.game_events
     where session_id = v_session.id;

    update public.game_sessions
       set state_version = v_version, updated_at = now()
     where id = v_session.id;

    insert into public.game_events (
      session_id, sequence, state_version, actor_user_id, event_type, payload
    ) values (
      v_session.id, v_sequence, v_version, p_user_id, 'character_equipment_synced',
      jsonb_build_object(
        'character_id', p_character_id,
        'weapons_count', jsonb_array_length(p_profile->'weapons'),
        'armor_class', p_profile->'armorClass'
      )
    );
    v_synced := v_synced + 1;
  end loop;

  return jsonb_build_object('synced_sessions', v_synced);
end;
$$;

revoke all on function public.sync_active_game_combatant_profile_atomic(uuid, uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.sync_active_game_combatant_profile_atomic(uuid, uuid, uuid, jsonb) to service_role;
