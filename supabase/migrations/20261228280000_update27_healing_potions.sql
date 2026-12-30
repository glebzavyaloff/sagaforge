-- Consume one healing potion and apply its already server-rolled healing as one transaction.
create or replace function public.use_game_healing_potion_atomic(
  p_session_id uuid,
  p_caster_id uuid,
  p_target_id uuid,
  p_character_id uuid,
  p_item_id text,
  p_expected_version bigint,
  p_actor_user_id uuid,
  p_target_stat_block jsonb,
  p_target_resources jsonb,
  p_roll jsonb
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
  v_caster_resources jsonb;
  v_target_resources jsonb;
  v_target_hp integer;
  v_target_max_hp integer;
begin
  if p_session_id is null or p_caster_id is null or p_target_id is null or p_character_id is null
     or coalesce(p_item_id,'') = '' or p_expected_version is null or p_expected_version < 0
     or p_actor_user_id is null or jsonb_typeof(p_target_stat_block) is distinct from 'object'
     or jsonb_typeof(p_target_resources) is distinct from 'object'
     or p_roll is null or jsonb_typeof(p_roll) is distinct from 'object' then
    raise exception 'invalid healing potion command' using errcode = '22023';
  end if;
  select * into v_session from public.game_sessions where id=p_session_id for update;
  if not found then raise exception 'game session not found' using errcode = 'P0002'; end if;
  if v_session.status <> 'active' or v_session.mode <> 'combat'
     or v_session.active_combatant_id is distinct from p_caster_id then
    raise exception 'healing potion requires the active combatant turn' using errcode = '55000';
  end if;
  if v_session.state_version <> p_expected_version then
    raise exception 'game session version conflict' using errcode = '40001';
  end if;
  select * into v_member from public.campaign_members
   where campaign_id=v_session.campaign_id and user_id=p_actor_user_id;
  if not found then raise exception 'campaign membership required' using errcode = '42501'; end if;
  select * into v_caster from public.game_combatants
   where id=p_caster_id and session_id=p_session_id for update;
  if not found then raise exception 'potion user not found' using errcode = 'P0002'; end if;
  if v_caster.entity_type <> 'player' or v_caster.character_id is distinct from p_character_id
     or coalesce((v_caster.stat_block->>'hitPoints')::integer,0) <= 0 then
    raise exception 'a conscious player character must use the potion' using errcode = '55000';
  end if;
  if v_member.role <> 'master'
     and (v_member.character_id is null or v_member.character_id is distinct from p_character_id) then
    raise exception 'actor does not control this character' using errcode = '42501';
  end if;
  if exists (select 1 from jsonb_array_elements_text(coalesce(v_caster.stat_block->'conditions','[]'::jsonb)) condition(value)
    where condition.value in ('incapacitated','paralyzed','petrified','stunned','unconscious')) then
    raise exception 'incapacitated combatant cannot use a potion' using errcode = '55000';
  end if;
  select * into v_target from public.game_combatants
   where id=p_target_id and session_id=p_session_id for update;
  if not found then raise exception 'potion target not found' using errcode = 'P0002'; end if;
  if coalesce(v_target.resources#>>'{death_saves,status}','')='dead'
     or (v_target.entity_type <> 'player' and coalesce((v_target.stat_block->>'hitPoints')::integer,0)<=0) then
    raise exception 'dead targets cannot be healed by an ordinary potion' using errcode = '55000';
  end if;
  if v_member.role <> 'master' and (v_target.entity_type <> 'player'
     and not (v_target.entity_type='npc' and v_target.resources->>'combat_side'='ally')) then
    raise exception 'players can administer potions only to allies' using errcode = '42501';
  end if;
  if v_member.role <> 'master' and v_target.entity_type='npc'
     and v_target.resources->>'combat_side' is distinct from 'ally' then
    raise exception 'players can administer potions only to allies' using errcode = '42501';
  end if;
  v_target_hp := coalesce((v_target.stat_block->>'hitPoints')::integer,-1);
  v_target_max_hp := coalesce((v_target.stat_block->>'maxHitPoints')::integer,0);
  if coalesce((p_target_stat_block->>'hitPoints')::integer,-1) <= v_target_hp
     or coalesce((p_target_stat_block->>'hitPoints')::integer,-1) > v_target_max_hp then
    raise exception 'invalid potion healing result' using errcode = '22023';
  end if;

  v_caster_resources := coalesce(v_caster.resources,'{}'::jsonb);
  v_turn_key := coalesce(v_session.current_round,1)::text || ':'
    || coalesce(v_session.current_turn_index,0)::text || ':' || p_caster_id::text;
  if coalesce(v_caster_resources->>'action_used','false') = 'true'
     or (case when v_caster_resources->>'attack_turn_key'=v_turn_key
         then coalesce(nullif(v_caster_resources->>'attacks_used','')::integer,0) else 0 end) > 0 then
    raise exception 'action already used this turn' using errcode = '55000';
  end if;

  select * into v_inventory from public.character_inventories
   where character_id=p_character_id and campaign_id=v_session.campaign_id for update;
  if not found then raise exception 'character inventory not found' using errcode = 'P0002'; end if;
  select value into v_item from jsonb_array_elements(coalesce(v_inventory.items,'[]'::jsonb)) as item(value)
   where value->>'id'=p_item_id limit 1;
  if v_item is null or v_item->>'category' <> 'consumable'
     or coalesce(v_item#>>'{consumable,kind}','') not in
       ('healing_potion','greater_healing_potion','superior_healing_potion','supreme_healing_potion') then
    raise exception 'healing potion not found in character inventory' using errcode = '22023';
  end if;
  v_quantity := coalesce(nullif(v_item->>'quantity','')::integer,0);
  if v_quantity < 1 then raise exception 'healing potion is out of stock' using errcode = '55000'; end if;

  select coalesce(jsonb_agg(
    case when value->>'id'=p_item_id then jsonb_set(value,'{quantity}',to_jsonb(v_quantity-1),true)
    else value end order by ordinality
  ) filter (where value->>'id'<>p_item_id or v_quantity>1),'[]'::jsonb)
  into v_items
  from jsonb_array_elements(coalesce(v_inventory.items,'[]'::jsonb)) with ordinality as item(value,ordinality);
  update public.character_inventories set items=v_items,updated_by=p_actor_user_id,updated_at=now()
   where character_id=p_character_id;

  v_caster_resources := jsonb_set(v_caster_resources,'{action_used}','true'::jsonb,true);
  v_target_resources := p_target_resources;
  if p_target_id=p_caster_id then
    v_target_resources := jsonb_set(v_target_resources,'{action_used}','true'::jsonb,true);
    update public.game_combatants set stat_block=p_target_stat_block,
      conditions=coalesce(p_target_stat_block->'conditions','[]'::jsonb),
      resources=v_target_resources,updated_at=now()
     where id=p_target_id;
  else
    update public.game_combatants set stat_block=p_target_stat_block,
      conditions=coalesce(p_target_stat_block->'conditions','[]'::jsonb),
      resources=v_target_resources,updated_at=now()
     where id=p_target_id;
    update public.game_combatants set resources=v_caster_resources,updated_at=now()
     where id=p_caster_id;
  end if;

  v_version := v_session.state_version+1;
  select coalesce(max(sequence),0)+1 into v_sequence from public.game_events where session_id=p_session_id;
  update public.game_sessions set state_version=v_version,updated_at=now() where id=p_session_id;
  insert into public.game_events(session_id,sequence,state_version,actor_user_id,event_type,payload)
  values(p_session_id,v_sequence,v_version,p_actor_user_id,'healing_potion_used',
    jsonb_build_object('combatant_id',p_caster_id,'target_id',p_target_id,'character_id',p_character_id,
      'item_id',p_item_id,'item_name',v_item->>'name','roll',p_roll,
      'hit_points_before',v_target_hp,'hit_points_after',(p_target_stat_block->>'hitPoints')::integer,
      'action_used',true));
  return jsonb_build_object('state_version',v_version,'sequence',v_sequence,
    'combatant_id',p_caster_id,'target_id',p_target_id,'item_id',p_item_id,'quantity_remaining',v_quantity-1);
end;
$$;

revoke all on function public.use_game_healing_potion_atomic(uuid, uuid, uuid, uuid, text, bigint, uuid, jsonb, jsonb, jsonb)
  from public, anon, authenticated;
grant execute on function public.use_game_healing_potion_atomic(uuid, uuid, uuid, uuid, text, bigint, uuid, jsonb, jsonb, jsonb)
  to service_role;
