-- SagaForge 022: persistent character inventory linked to the canonical character_id.
create table if not exists public.character_inventories (
  character_id uuid primary key references public.characters(id) on delete cascade,
  campaign_id uuid not null references public.campaigns(id) on delete cascade,
  items jsonb not null default '[]'::jsonb
    check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) <= 100),
  updated_by uuid not null references public.profiles(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_character_inventories_campaign
  on public.character_inventories (campaign_id);

create or replace function public.ensure_character_inventory_campaign()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if not exists (
    select 1 from public.characters c
    where c.id = new.character_id and c.campaign_id = new.campaign_id
  ) then
    raise exception 'character does not belong to the supplied campaign' using errcode = '23514';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists character_inventories_campaign_guard on public.character_inventories;
create trigger character_inventories_campaign_guard
  before insert or update on public.character_inventories
  for each row execute function public.ensure_character_inventory_campaign();

alter table public.character_inventories enable row level security;

drop policy if exists "Campaign members can view character inventories" on public.character_inventories;
create policy "Campaign members can view character inventories"
  on public.character_inventories for select to authenticated
  using (exists (
    select 1 from public.campaign_members cm
    where cm.campaign_id = character_inventories.campaign_id
      and cm.user_id = auth.uid()
  ));

drop policy if exists "Assigned players and masters can manage character inventories" on public.character_inventories;
create policy "Assigned players and masters can manage character inventories"
  on public.character_inventories for all to authenticated
  using (exists (
    select 1 from public.campaign_members cm
    where cm.campaign_id = character_inventories.campaign_id
      and cm.user_id = auth.uid()
      and (cm.role = 'master' or cm.character_id = character_inventories.character_id)
  ))
  with check (
    updated_by = auth.uid()
    and exists (
      select 1 from public.campaign_members cm
      where cm.campaign_id = character_inventories.campaign_id
        and cm.user_id = auth.uid()
        and (cm.role = 'master' or cm.character_id = character_inventories.character_id)
    )
    and exists (
      select 1 from public.characters c
      where c.id = character_inventories.character_id
        and c.campaign_id = character_inventories.campaign_id
    )
  );

-- Explicit Data API privileges: no access for signed-out visitors.
revoke all on table public.character_inventories from anon, authenticated;
grant select, insert, update, delete on table public.character_inventories to authenticated, service_role;
;
