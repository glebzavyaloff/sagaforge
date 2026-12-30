-- Use a resurrection scroll during the active player's turn. Inventory consumption,
-- action spending and revival of the dead player character commit atomically.
create or replace function public.use_game_resurrection_scroll_atomic(
  p_session_id uuid,
  p_caster_id uuid,
  p_target_id uuid,
  p_character_id uuid,
  p_item_id text,
  p_expected_version bigint,
  p_actor_user_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_session public.game_sessions%rowtype;
  v_caster public.game_combatants%rowtype;
  v_target public.game_combatants%rowtype;
  v_member public.campaign_members%rowtype;
  v_inventory public.character_inventories%rowtype;
  v_item jsonb;
  v_items jsonb;
  v_quantity integer;
  v_turn_key text;
  v_version bigint;
  v_sequence bigint;
begin
  if p_session_id is null or p_caster_id is null or p_target_id is null
     or p_caster_id=p_target_id or p_character_id is null
     or coalesce(p_item_id,'')='' or p_expected_version is null or p_expected_version<0
     or p_actor_user_id is null then
    raise exception 'invalid resurrection scroll command' using errcode='22023';
  end if;
  select * into v_session from public.game_sessions where id=p_session_id for update;
  if not found then raise exception 'game session not found' using errcode='P0002'; end if;
  if v_session.status<>'active' or v_session.mode<>'combat'
     or v_session.active_combatant_id is distinct from p_caster_id then
    raise exception 'resurrection scroll requires the active combatant turn' using errcode='55000';
  end if;
  if v_session.state_version<>p_expected_version then
    raise exception 'game session version conflict' using errcode='40001';
  end if;
  select * into v_member from public.campaign_members
   where campaign_id=v_session.campaign_id and user_id=p_actor_user_id;
  if not found then raise exception 'campaign membership required' using errcode='42501'; end if;
  select * into v_caster from public.game_combatants
   where id=p_caster_id and session_id=p_session_id for update;
  if not found then raise exception 'resurrection caster not found' using errcode='P0002'; end if;
  if v_caster.entity_type<>'player' or v_caster.character_id is distinct from p_character_id
     or coalesce((v_caster.stat_block->>'hitPoints')::integer,0)<=0 then
    raise exception 'resurrection scroll must be used by a conscious player character' using errcode='55000';
  end if;
  if v_member.role<>'master'
     and (v_member.character_id is null or v_member.character_id is distinct from p_character_id) then
    raise exception 'actor does not control the scroll caster' using errcode='42501';
  end if;
  if exists (select 1 from jsonb_array_elements_text(coalesce(v_caster.stat_block->'conditions','[]'::jsonb)) condition(value)
    where condition.value in ('incapacitated','paralyzed','petrified','stunned','unconscious')) then
    raise exception 'incapacitated combatant cannot use a resurrection scroll' using errcode='55000';
  end if;
  v_turn_key := coalesce(v_session.current_round,1)::text || ':'
    || coalesce(v_session.current_turn_index,0)::text || ':' || p_caster_id::text;
  if coalesce(v_caster.resources->>'action_used','false')='true'
     or (case when v_caster.resources->>'attack_turn_key'=v_turn_key
       then coalesce(nullif(v_caster.resources->>'attacks_used','')::integer,0) else 0 end)>0 then
    raise exception 'action already used this turn' using errcode='55000';
  end if;

  select * into v_target from public.game_combatants
   where id=p_target_id and session_id=p_session_id for update;
  if not found then raise exception 'resurrection target not found' using errcode='P0002'; end if;
  if v_target.entity_type<>'player'
     or coalesce((v_target.stat_block->>'hitPoints')::integer,-1)<>0
     or coalesce(v_target.resources#>>'{death_saves,status}','')<>'dead' then
    raise exception 'target is not a dead player character' using errcode='55000';
  end if;

  if v_caster.position_x is null or v_caster.position_y is null
     or v_target.position_x is null or v_target.position_y is null
     or greatest(
       abs(v_caster.position_x::bigint - v_target.position_x::bigint),
       abs(v_caster.position_y::bigint - v_target.position_y::bigint)
     ) > 1 then
    raise exception 'resurrection scroll target is out of range' using errcode='55000';
  end if;
  select * into v_inventory from public.character_inventories
   where character_id=p_character_id and campaign_id=v_session.campaign_id for update;
  if not found then raise exception 'caster inventory not found' using errcode='P0002'; end if;
  select value into v_item from jsonb_array_elements(coalesce(v_inventory.items,'[]'::jsonb)) as item(value)
   where value->>'id'=p_item_id limit 1;
  if v_item is null or v_item->>'category'<>'consumable'
     or v_item#>>'{consumable,kind}'<>'resurrection_scroll' then
    raise exception 'resurrection scroll not found in caster inventory' using errcode='22023';
  end if;
  v_quantity:=coalesce(nullif(v_item->>'quantity','')::integer,0);
  if v_quantity<1 then raise exception 'resurrection scroll is out of stock' using errcode='55000'; end if;

  select coalesce(jsonb_agg(
    case when value->>'id'=p_item_id then jsonb_set(value,'{quantity}',to_jsonb(v_quantity-1),true)
    else value end order by ordinality
  ) filter (where value->>'id'<>p_item_id or v_quantity>1),'[]'::jsonb)
  into v_items
  from jsonb_array_elements(coalesce(v_inventory.items,'[]'::jsonb)) with ordinality as item(value,ordinality);
  update public.character_inventories set items=v_items,updated_by=p_actor_user_id,updated_at=now()
   where character_id=p_character_id;

  update public.game_combatants
   set resources=jsonb_set(coalesce(resources,'{}'::jsonb),'{action_used}','true'::jsonb,true),updated_at=now()
   where id=p_caster_id;
  update public.game_combatants
   set stat_block=jsonb_set(
       jsonb_set(coalesce(stat_block,'{}'::jsonb),'{hitPoints}','1'::jsonb,true),
       '{conditions}',coalesce((select jsonb_agg(condition.value)
         from jsonb_array_elements(coalesce(stat_block->'conditions','[]'::jsonb)) condition(value)
         where condition.value<>'"unconscious"'::jsonb),'[]'::jsonb),true),
       conditions=coalesce((select jsonb_agg(condition.value)
         from jsonb_array_elements(coalesce(stat_block->'conditions','[]'::jsonb)) condition(value)
         where condition.value<>'"unconscious"'::jsonb),'[]'::jsonb),
       resources=(jsonb_set(
         jsonb_set(coalesce(resources,'{}'::jsonb),'{death_saves}',
           jsonb_build_object('successes',0,'failures',0,'status','active'),true),
         '{concentration_spell}','null'::jsonb,true) - 'death_save_turn_key'),
       updated_at=now()
   where id=p_target_id;

  v_version:=v_session.state_version+1;
  select coalesce(max(sequence),0)+1 into v_sequence from public.game_events where session_id=p_session_id;
  update public.game_sessions set state_version=v_version,updated_at=now() where id=p_session_id;
  insert into public.game_events(session_id,sequence,state_version,actor_user_id,event_type,payload)
  values(p_session_id,v_sequence,v_version,p_actor_user_id,'resurrection_scroll_used',
    jsonb_build_object('caster_id',p_caster_id,'target_id',p_target_id,'item_id',p_item_id,
      'item_name',v_item->>'name','hit_points_after',1,'action_used',true));
  return jsonb_build_object('state_version',v_version,'sequence',v_sequence,
    'caster_id',p_caster_id,'target_id',p_target_id,'hit_points',1,'quantity_remaining',v_quantity-1);
end;
$$;

revoke all on function public.use_game_resurrection_scroll_atomic(uuid, uuid, uuid, uuid, text, bigint, uuid)
  from public, anon, authenticated;
grant execute on function public.use_game_resurrection_scroll_atomic(uuid, uuid, uuid, uuid, text, bigint, uuid)
  to service_role;
