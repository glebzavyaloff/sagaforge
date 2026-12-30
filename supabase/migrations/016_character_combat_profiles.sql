-- SagaForge 016: persistent combat sheets for generated campaign characters.
-- The generator schema stays focused on narrative data; tabletop statistics live here.

create table if not exists public.character_combat_profiles (
  character_id uuid primary key references public.characters(id) on delete cascade,
  campaign_id uuid not null references public.campaigns(id) on delete cascade,
  profile jsonb not null check (jsonb_typeof(profile) = 'object'),
  profile_version integer not null default 1 check (profile_version > 0),
  updated_by uuid not null references public.profiles(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint character_combat_profiles_fields check (
    profile ?& array['armorClass','maxHitPoints','hitPoints','temporaryHitPoints','speed','size','savingThrowProficiencies','skillProficiencies']
    and case
      when jsonb_typeof(profile->'armorClass') = 'number'
        and (profile->>'armorClass') ~ '^[0-9]+$'
      then (profile->>'armorClass')::numeric between 0 and 30
      else false
    end
    and case
      when jsonb_typeof(profile->'maxHitPoints') = 'number'
        and (profile->>'maxHitPoints') ~ '^[0-9]+$'
      then (profile->>'maxHitPoints')::numeric between 1 and 9999
      else false
    end
    and case
      when jsonb_typeof(profile->'hitPoints') = 'number'
        and (profile->>'hitPoints') ~ '^[0-9]+$'
      then (profile->>'hitPoints')::numeric between 0 and (profile->>'maxHitPoints')::numeric
      else false
    end
    and case
      when jsonb_typeof(profile->'temporaryHitPoints') = 'number'
        and (profile->>'temporaryHitPoints') ~ '^[0-9]+$'
      then (profile->>'temporaryHitPoints')::numeric between 0 and 9999
      else false
    end
    and case
      when jsonb_typeof(profile->'speed') = 'number'
        and (profile->>'speed') ~ '^[0-9]+$'
      then (profile->>'speed')::numeric between 0 and 120
      else false
    end
    and coalesce(profile->>'size' in ('tiny','small','medium','large','huge','gargantuan'), false)
    and jsonb_typeof(profile->'savingThrowProficiencies') = 'array'
    and jsonb_typeof(profile->'skillProficiencies') = 'array'
  ));

create index if not exists idx_character_combat_profiles_campaign
  on public.character_combat_profiles (campaign_id);

create or replace function public.ensure_character_combat_profile_campaign()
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
  return new;
end;
$$;

drop trigger if exists character_combat_profiles_campaign_guard on public.character_combat_profiles;
create trigger character_combat_profiles_campaign_guard
  before insert or update on public.character_combat_profiles
  for each row execute function public.ensure_character_combat_profile_campaign();

create or replace function public.bump_character_combat_profile_version()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  new.profile_version := old.profile_version + 1;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists character_combat_profiles_version on public.character_combat_profiles;
create trigger character_combat_profiles_version
  before update on public.character_combat_profiles
  for each row execute function public.bump_character_combat_profile_version();

alter table public.character_combat_profiles enable row level security;

drop policy if exists "Campaign members can view character combat profiles" on public.character_combat_profiles;
create policy "Campaign members can view character combat profiles"
  on public.character_combat_profiles for select to authenticated
  using (exists (
    select 1 from public.campaign_members cm
    where cm.campaign_id = character_combat_profiles.campaign_id
      and cm.user_id = auth.uid()
  ));

drop policy if exists "Campaign masters can manage character combat profiles" on public.character_combat_profiles;
create policy "Campaign masters can manage character combat profiles"
  on public.character_combat_profiles for all to authenticated
  using (exists (
    select 1 from public.campaign_members cm
    where cm.campaign_id = character_combat_profiles.campaign_id
      and cm.user_id = auth.uid() and cm.role = 'master'
  ))
  with check (
    updated_by = auth.uid()
    and exists (
      select 1 from public.campaign_members cm
      where cm.campaign_id = character_combat_profiles.campaign_id
        and cm.user_id = auth.uid() and cm.role = 'master'
    )
    and exists (
      select 1 from public.characters c
      where c.id = character_combat_profiles.character_id
        and c.campaign_id = character_combat_profiles.campaign_id
    )
  );
