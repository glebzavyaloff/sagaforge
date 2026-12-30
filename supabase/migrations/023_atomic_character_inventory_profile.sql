-- SagaForge 023: atomically persist inventory and its equipment-derived combat sheet.
-- The service-role-only RPC is called by authenticated API routes after their
-- application-level authorization checks.
create or replace function public.save_character_inventory_and_combat_profile_atomic(
  p_character_id uuid,
  p_campaign_id uuid,
  p_user_id uuid,
  p_items jsonb,
  p_profile jsonb
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_character public.characters%rowtype;
  v_member public.campaign_members%rowtype;
  v_inventory public.character_inventories%rowtype;
  v_profile public.character_combat_profiles%rowtype;
begin
  if p_character_id is null or p_campaign_id is null or p_user_id is null
     or jsonb_typeof(p_items) is distinct from 'array'
     or (p_profile is not null and jsonb_typeof(p_profile) is distinct from 'object') then
    raise exception 'invalid character inventory save command' using errcode = '22023';
  end if;
  if jsonb_array_length(p_items) > 100 then
    raise exception 'character inventory contains more than 100 items' using errcode = '22023';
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
    raise exception 'actor cannot manage this character inventory' using errcode = '42501';
  end if;

  insert into public.character_inventories(character_id, campaign_id, items, updated_by)
  values (p_character_id, p_campaign_id, p_items, p_user_id)
  on conflict (character_id) do update
    set campaign_id = excluded.campaign_id,
        items = excluded.items,
        updated_by = excluded.updated_by
  returning * into v_inventory;

  if p_profile is not null then
    insert into public.character_combat_profiles(character_id, campaign_id, profile, updated_by)
    values (p_character_id, p_campaign_id, p_profile, p_user_id)
    on conflict (character_id) do update
      set campaign_id = excluded.campaign_id,
          profile = excluded.profile,
          updated_by = excluded.updated_by
    returning * into v_profile;
  else
    select * into v_profile
    from public.character_combat_profiles
    where character_id = p_character_id;
  end if;

  return jsonb_build_object(
    'inventory', to_jsonb(v_inventory),
    'combatProfile', case when v_profile.character_id is null then null else to_jsonb(v_profile) end
  );
end;
$$;

revoke all on function public.save_character_inventory_and_combat_profile_atomic(uuid, uuid, uuid, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.save_character_inventory_and_combat_profile_atomic(uuid, uuid, uuid, jsonb, jsonb) to service_role;
