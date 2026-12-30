-- Update27: character wallets, merchant purchases and master-granted loot.
create table if not exists public.character_wallets (
  character_id uuid primary key references public.characters(id) on delete cascade,
  campaign_id uuid not null references public.campaigns(id) on delete cascade,
  gold integer not null default 0 check (gold >= 0 and gold <= 2000000000),
  updated_by uuid not null references public.profiles(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_character_wallets_campaign
  on public.character_wallets(campaign_id);

alter table public.character_wallets enable row level security;
revoke all on table public.character_wallets from public, anon, authenticated;
grant select, insert, update on table public.character_wallets to service_role;

create or replace function public.purchase_character_merchant_item_atomic(
  p_character_id uuid,
  p_campaign_id uuid,
  p_user_id uuid,
  p_item jsonb,
  p_quantity integer,
  p_price_gold integer
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_member public.campaign_members%rowtype;
  v_character public.characters%rowtype;
  v_wallet public.character_wallets%rowtype;
  v_inventory public.character_inventories%rowtype;
  v_item_id text;
  v_old_quantity integer;
  v_new_items jsonb;
  v_total_cost bigint;
begin
  if p_character_id is null or p_campaign_id is null or p_user_id is null
     or p_item is null or jsonb_typeof(p_item) is distinct from 'object'
     or coalesce(p_item->>'id','')='' or coalesce(p_item->>'name','')=''
     or p_quantity is null or p_quantity<1 or p_quantity>100
     or p_price_gold is null or p_price_gold<0 or p_price_gold>1000000 then
    raise exception 'invalid merchant purchase command' using errcode='22023';
  end if;
  select * into v_character from public.characters
   where id=p_character_id and campaign_id=p_campaign_id;
  if not found then raise exception 'character does not belong to campaign' using errcode='P0002'; end if;
  select * into v_member from public.campaign_members
   where campaign_id=p_campaign_id and user_id=p_user_id;
  if not found or (v_member.role<>'master' and v_member.character_id is distinct from p_character_id) then
    raise exception 'actor cannot purchase for this character' using errcode='42501';
  end if;
  v_total_cost := p_quantity::bigint*p_price_gold::bigint;
  insert into public.character_wallets(character_id,campaign_id,gold,updated_by)
  values(p_character_id,p_campaign_id,0,p_user_id)
  on conflict(character_id) do nothing;
  select * into v_wallet from public.character_wallets where character_id=p_character_id for update;
  if v_wallet.gold < v_total_cost then raise exception 'not enough gold' using errcode='55000'; end if;
  insert into public.character_inventories(character_id,campaign_id,items,updated_by)
  values(p_character_id,p_campaign_id,'[]'::jsonb,p_user_id)
  on conflict(character_id) do nothing;
  select * into v_inventory from public.character_inventories where character_id=p_character_id for update;
  v_item_id := p_item->>'id';
  select coalesce(nullif(value->>'quantity','')::integer,0) into v_old_quantity
    from jsonb_array_elements(coalesce(v_inventory.items,'[]'::jsonb)) as item(value)
   where value->>'id'=v_item_id limit 1;
  if found then
    if v_old_quantity<1 or v_old_quantity+p_quantity>100000 then raise exception 'inventory quantity limit exceeded' using errcode='22023'; end if;
    select jsonb_agg(case when value->>'id'=v_item_id
      then jsonb_set(value,'{quantity}',to_jsonb(v_old_quantity+p_quantity),true)
      else value end order by ordinality)
      into v_new_items
      from jsonb_array_elements(v_inventory.items) with ordinality as item(value,ordinality);
  else
    if jsonb_array_length(coalesce(v_inventory.items,'[]'::jsonb))>=100 then raise exception 'inventory item limit reached' using errcode='55000'; end if;
    v_new_items := coalesce(v_inventory.items,'[]'::jsonb) || jsonb_build_array(p_item || jsonb_build_object('quantity',p_quantity));
  end if;
  update public.character_inventories set items=v_new_items,updated_by=p_user_id,updated_at=now()
   where character_id=p_character_id;
  update public.character_wallets set gold=gold-v_total_cost,updated_by=p_user_id,updated_at=now()
   where character_id=p_character_id;
  return jsonb_build_object('character_id',p_character_id,'gold_remaining',v_wallet.gold-v_total_cost,
    'item_id',v_item_id,'quantity_purchased',p_quantity,'total_cost',v_total_cost);
end;
$$;

revoke all on function public.purchase_character_merchant_item_atomic(uuid, uuid, uuid, jsonb, integer, integer)
  from public, anon, authenticated;
grant execute on function public.purchase_character_merchant_item_atomic(uuid, uuid, uuid, jsonb, integer, integer)
  to service_role;

create or replace function public.grant_character_loot_atomic(
  p_character_id uuid,
  p_campaign_id uuid,
  p_user_id uuid,
  p_gold integer,
  p_item jsonb,
  p_quantity integer
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_member public.campaign_members%rowtype;
  v_character public.characters%rowtype;
  v_wallet public.character_wallets%rowtype;
  v_inventory public.character_inventories%rowtype;
  v_item_id text;
  v_old_quantity integer;
  v_new_items jsonb;
begin
  if p_character_id is null or p_campaign_id is null or p_user_id is null
     or p_gold is null or p_gold<0 or p_gold>1000000
     or (p_item is not null and jsonb_typeof(p_item) is distinct from 'object')
     or (p_item is not null and (coalesce(p_item->>'id','')='' or coalesce(p_item->>'name','')=''))
     or p_quantity is null or p_quantity<0 or p_quantity>100 then
    raise exception 'invalid loot grant command' using errcode='22023';
  end if;
  if p_gold=0 and p_item is null then raise exception 'loot grant is empty' using errcode='22023'; end if;
  select * into v_character from public.characters
   where id=p_character_id and campaign_id=p_campaign_id;
  if not found then raise exception 'character does not belong to campaign' using errcode='P0002'; end if;
  select * into v_member from public.campaign_members
   where campaign_id=p_campaign_id and user_id=p_user_id;
  if not found or v_member.role<>'master' then raise exception 'only the campaign master can grant loot' using errcode='42501'; end if;
  insert into public.character_wallets(character_id,campaign_id,gold,updated_by)
  values(p_character_id,p_campaign_id,0,p_user_id)
  on conflict(character_id) do nothing;
  select * into v_wallet from public.character_wallets where character_id=p_character_id for update;
  if v_wallet.gold::bigint+p_gold::bigint>2000000000 then raise exception 'wallet gold limit exceeded' using errcode='22023'; end if;
  if p_item is not null then
    if p_quantity<1 then raise exception 'item quantity must be positive' using errcode='22023'; end if;
    insert into public.character_inventories(character_id,campaign_id,items,updated_by)
    values(p_character_id,p_campaign_id,'[]'::jsonb,p_user_id)
    on conflict(character_id) do nothing;
    select * into v_inventory from public.character_inventories where character_id=p_character_id for update;
    v_item_id:=p_item->>'id';
    select coalesce(nullif(value->>'quantity','')::integer,0) into v_old_quantity
      from jsonb_array_elements(coalesce(v_inventory.items,'[]'::jsonb)) as item(value)
     where value->>'id'=v_item_id limit 1;
    if found then
      if v_old_quantity<1 or v_old_quantity+p_quantity>100000 then raise exception 'inventory quantity limit exceeded' using errcode='22023'; end if;
      select jsonb_agg(case when value->>'id'=v_item_id
        then jsonb_set(value,'{quantity}',to_jsonb(v_old_quantity+p_quantity),true)
        else value end order by ordinality)
        into v_new_items
        from jsonb_array_elements(v_inventory.items) with ordinality as item(value,ordinality);
    else
      if jsonb_array_length(coalesce(v_inventory.items,'[]'::jsonb))>=100 then raise exception 'inventory item limit reached' using errcode='55000'; end if;
      v_new_items:=coalesce(v_inventory.items,'[]'::jsonb)||jsonb_build_array(p_item||jsonb_build_object('quantity',p_quantity));
    end if;
    update public.character_inventories set items=v_new_items,updated_by=p_user_id,updated_at=now()
     where character_id=p_character_id;
  end if;
  update public.character_wallets set gold=gold+p_gold,updated_by=p_user_id,updated_at=now()
   where character_id=p_character_id;
  return jsonb_build_object('character_id',p_character_id,'gold_remaining',v_wallet.gold+p_gold,
    'item_id',case when p_item is null then null else p_item->>'id' end,'quantity_granted',p_quantity);
end;
$$;

revoke all on function public.grant_character_loot_atomic(uuid, uuid, uuid, integer, jsonb, integer)
  from public, anon, authenticated;
grant execute on function public.grant_character_loot_atomic(uuid, uuid, uuid, integer, jsonb, integer)
  to service_role;
