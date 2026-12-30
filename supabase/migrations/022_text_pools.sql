-- SagaForge 022: text pools used by the catalog API and seed-pools.ts.
-- These tables were queried by the application but were missing from earlier migrations.

create table if not exists public.name_pool (
  id uuid primary key default gen_random_uuid(),
  race_name text not null,
  name text not null,
  locale text not null default 'ru',
  created_at timestamptz not null default now()
);

create index if not exists idx_name_pool_race_locale
  on public.name_pool (race_name, locale);

create table if not exists public.title_pool (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  locale text not null default 'ru',
  created_at timestamptz not null default now()
);

create index if not exists idx_title_pool_locale
  on public.title_pool (locale);

create table if not exists public.description_pool (
  id uuid primary key default gen_random_uuid(),
  entity_type text not null check (entity_type in ('location', 'faction', 'npc')),
  text text not null,
  locale text not null default 'ru',
  created_at timestamptz not null default now()
);

create index if not exists idx_description_pool_type_locale
  on public.description_pool (entity_type, locale);

alter table public.name_pool enable row level security;
alter table public.title_pool enable row level security;
alter table public.description_pool enable row level security;
