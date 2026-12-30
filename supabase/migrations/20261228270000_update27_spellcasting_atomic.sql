-- Update27: atomically persist spell slots, action economy, concentration,
-- death-save state and every affected target after a validated spell cast.

create or replace function public.cast_game_spell_atomic(
  p_session_id uuid,
  p_caster_id uuid,
  p_expected_version bigint,
  p_actor_user_id uuid,
  p_spell_id text,
  p_slot_level integer,
  p_updates jsonb,
  p_event_data jsonb
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_session public.game_sessions%rowtype;
  v_caster public.game_combatants%rowtype;
  v_member public.campaign_members%rowtype;
  v_update jsonb;
  v_target_id uuid;
  v_update_count integer;
  v_distinct_count integer;
  v_version bigint;
  v_sequence bigint;
begin
  if p_session_id is null or p_caster_id is null or p_actor_user_id is null
     or p_expected_version is null or p_expected_version < 0
     or coalesce(p_spell_id,'') = '' or p_slot_level is null or p_slot_level < 0 or p_slot_level > 9
     or p_updates is null or jsonb_typeof(p_updates) is distinct from 'array'
     or p_event_data is null or jsonb_typeof(p_event_data) is distinct from 'object' then
    raise exception 'invalid spell cast command' using errcode = '22023';
  end if;
  select count(*)::integer, count(distinct value->>'id')::integer
    into v_update_count, v_distinct_count
    from jsonb_array_elements(p_updates) as update_row(value);
  if v_update_count < 1 or v_update_count > 11 or v_update_count <> v_distinct_count then
    raise exception 'invalid spell cast update list' using errcode = '22023';
  end if;
  if not exists (select 1 from jsonb_array_elements(p_updates) as update_row(value)
                  where value->>'id' = p_caster_id::text) then
    raise exception 'spell caster state must be included in updates' using errcode = '22023';
  end if;

  select * into v_session from public.game_sessions where id=p_session_id for update;
  if not found then raise exception 'game session not found' using errcode = 'P0002'; end if;
  if v_session.status <> 'active' or v_session.mode <> 'combat' then
    raise exception 'spell casting requires active combat' using errcode = '55000';
  end if;
  if v_session.state_version <> p_expected_version then
    raise exception 'game session version conflict' using errcode = '40001';
  end if;
  if v_session.active_combatant_id is distinct from p_caster_id then
    raise exception 'spell caster is not the active combatant' using errcode = '42501';
  end if;
  select * into v_member from public.campaign_members
   where campaign_id=v_session.campaign_id and user_id=p_actor_user_id;
  if not found then raise exception 'campaign membership required' using errcode = '42501'; end if;
  select * into v_caster from public.game_combatants
   where id=p_caster_id and session_id=p_session_id for update;
  if not found then raise exception 'spell caster not found' using errcode = 'P0002'; end if;
  if v_member.role <> 'master'
     and (v_caster.entity_type <> 'player' or v_member.character_id is null
       or v_member.character_id is distinct from v_caster.character_id) then
    raise exception 'actor does not control spell caster' using errcode = '42501';
  end if;

  for v_update in select value from jsonb_array_elements(p_updates) as update_row(value) loop
    if coalesce(v_update->>'id','') = ''
       or jsonb_typeof(v_update->'stat_block') is distinct from 'object'
       or jsonb_typeof(v_update->'resources') is distinct from 'object' then
      raise exception 'invalid spell target update' using errcode = '22023';
    end if;
    v_target_id := (v_update->>'id')::uuid;
    perform 1 from public.game_combatants
     where id=v_target_id and session_id=p_session_id for update;
    if not found then raise exception 'spell target not found in session' using errcode = 'P0002'; end if;
    update public.game_combatants
       set stat_block=v_update->'stat_block',
           conditions=coalesce(v_update->'stat_block'->'conditions','[]'::jsonb),
           resources=v_update->'resources',
           updated_at=now()
     where id=v_target_id and session_id=p_session_id;
  end loop;

  v_version := v_session.state_version+1;
  select coalesce(max(sequence),0)+1 into v_sequence
    from public.game_events where session_id=p_session_id;
  update public.game_sessions set state_version=v_version,updated_at=now()
   where id=p_session_id;
  insert into public.game_events(session_id,sequence,state_version,actor_user_id,event_type,payload)
  values(p_session_id,v_sequence,v_version,p_actor_user_id,'spell_cast',
    jsonb_build_object('caster_id',p_caster_id,'spell_id',p_spell_id,
      'slot_level',p_slot_level,'results',p_event_data));
  return jsonb_build_object('state_version',v_version,'sequence',v_sequence,
    'caster_id',p_caster_id,'spell_id',p_spell_id,'slot_level',p_slot_level);
end;
$$;

revoke all on function public.cast_game_spell_atomic(uuid, uuid, bigint, uuid, text, integer, jsonb, jsonb)
  from public, anon, authenticated;
grant execute on function public.cast_game_spell_atomic(uuid, uuid, bigint, uuid, text, integer, jsonb, jsonb)
  to service_role;


-- Keep spell selections and slot limits synchronized into already-open sessions.
-- Current slot counts are preserved (and clamped) so editing a character sheet
-- cannot silently restore slots that were spent during the current adventure.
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
  v_resources jsonb;
  v_slots jsonb;
  v_current jsonb;
  v_maximum jsonb;
  v_level integer;
  v_max_count integer;
  v_current_count integer;
  v_version bigint;
  v_sequence bigint;
  v_synced integer := 0;
begin
  if p_character_id is null or p_campaign_id is null or p_user_id is null
     or jsonb_typeof(p_profile) is distinct from 'object'
     or jsonb_typeof(p_profile->'weapons') is distinct from 'array' then
    raise exception 'invalid active combat profile sync command' using errcode = '22023';
  end if;
  select * into v_character from public.characters
   where id=p_character_id and campaign_id=p_campaign_id;
  if not found then raise exception 'character does not belong to campaign' using errcode = 'P0002'; end if;
  select * into v_member from public.campaign_members
   where campaign_id=p_campaign_id and user_id=p_user_id;
  if not found or (v_member.role <> 'master' and v_member.character_id is distinct from p_character_id) then
    raise exception 'actor cannot synchronize this character profile' using errcode = '42501';
  end if;

  for v_session in
    select gs.* from public.game_sessions gs
    join public.game_combatants gc on gc.session_id=gs.id
    where gs.campaign_id=p_campaign_id and gs.status='active' and gc.character_id=p_character_id
    order by gs.id for update of gs
  loop
    select * into v_combatant from public.game_combatants
     where session_id=v_session.id and character_id=p_character_id for update;
    if not found then continue; end if;

    v_resources := coalesce(v_combatant.resources,'{}'::jsonb);
    if jsonb_typeof(p_profile->'spellcasting')='object'
       and jsonb_typeof(p_profile#>'{spellcasting,profile}')='object'
       and jsonb_typeof(p_profile#>'{spellcasting,slots,maximum}')='object' then
      v_resources := jsonb_set(v_resources,'{spellcasting}',p_profile#>'{spellcasting,profile}',true);
      v_maximum := p_profile#>'{spellcasting,slots,maximum}';
      v_current := '{}'::jsonb;
      for v_level in 1..9 loop
        v_max_count := greatest(0,least(20,coalesce(nullif(v_maximum->>v_level::text,'')::integer,0)));
        v_current_count := coalesce(
          nullif(v_resources#>>array['spell_slots','current',v_level::text],'')::integer,
          nullif(p_profile#>>array['spellcasting','slots','current',v_level::text],'')::integer,
          v_max_count
        );
        v_current := jsonb_set(v_current,array[v_level::text],to_jsonb(greatest(0,least(v_max_count,v_current_count))),true);
      end loop;
      v_slots := jsonb_build_object('current',v_current,'maximum',v_maximum);
      v_resources := jsonb_set(v_resources,'{spell_slots}',v_slots,true);
      if coalesce(p_profile#>>'{spellcasting,focusItemId}','') <> '' then
        v_resources := jsonb_set(v_resources,'{spell_focus_item_id}',p_profile#>'{spellcasting,focusItemId}',true);
      else
        v_resources := v_resources - 'spell_focus_item_id';
      end if;
    else
      v_resources := v_resources - 'spellcasting' - 'spell_slots' - 'spell_focus_item_id';
    end if;

    update public.game_combatants set
      stat_block=jsonb_set(
        jsonb_set(
          jsonb_set(
            jsonb_set(coalesce(stat_block,'{}'::jsonb),'{weapons}',coalesce(p_profile->'weapons','[]'::jsonb),true),
            '{armorClass}',coalesce(p_profile->'armorClass',stat_block->'armorClass'),true
          ),
          '{attackProfile}',coalesce(p_profile->'attackProfile',stat_block->'attackProfile'),true
        ),
        '{twoWeaponFightingStyle}',coalesce(p_profile->'twoWeaponFightingStyle','false'::jsonb),true
      ),
      resources=v_resources,
      updated_at=now()
    where id=v_combatant.id;

    v_version := v_session.state_version+1;
    select coalesce(max(sequence),0)+1 into v_sequence from public.game_events where session_id=v_session.id;
    update public.game_sessions set state_version=v_version,updated_at=now() where id=v_session.id;
    insert into public.game_events(session_id,sequence,state_version,actor_user_id,event_type,payload)
    values(v_session.id,v_sequence,v_version,p_user_id,'character_combat_profile_synced',
      jsonb_build_object('character_id',p_character_id,'weapons_count',jsonb_array_length(p_profile->'weapons'),
        'armor_class',p_profile->'armorClass','spellcasting_synced',jsonb_typeof(p_profile->'spellcasting')='object'));
    v_synced := v_synced+1;
  end loop;
  return jsonb_build_object('synced_sessions',v_synced);
end;
$$;

revoke all on function public.sync_active_game_combatant_profile_atomic(uuid, uuid, uuid, jsonb)
  from public, anon, authenticated;
grant execute on function public.sync_active_game_combatant_profile_atomic(uuid, uuid, uuid, jsonb)
  to service_role;
