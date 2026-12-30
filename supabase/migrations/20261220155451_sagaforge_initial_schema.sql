create table classes (
  id uuid primary key default gen_random_uuid(),
  name text unique not null,
  role text not null,
  ability_priorities jsonb not null,
  tone_tags text[] not null default '{}',
  description text not null
);

create table races (
  id uuid primary key default gen_random_uuid(),
  name text unique not null,
  tone_tags text[] not null default '{}',
  description text not null
);

create table backgrounds (
  id uuid primary key default gen_random_uuid(),
  name text unique not null,
  tone_tags text[] not null default '{}',
  description text not null
);

create table traits (
  id uuid primary key default gen_random_uuid(),
  type text not null,
  name text not null,
  tags text[] not null default '{}',
  description text
);

create index on traits (type);

create table secrets (
  id uuid primary key default gen_random_uuid(),
  text text not null,
  tags text[] not null default '{}'
);

create table hook_templates (
  id uuid primary key default gen_random_uuid(),
  template text not null,
  type text not null,
  tags text[] not null default '{}'
);

create table tone_weights (
  id uuid primary key default gen_random_uuid(),
  tone text not null,
  entity_type text not null,
  entity_id uuid not null,
  weight numeric not null default 1.0,
  unique (tone, entity_type, entity_id)
);

-- ---------- Кампания ----------

create table campaigns (
  id uuid primary key default gen_random_uuid(),
  share_code text unique not null,
  user_id uuid,
  title text not null,
  system text not null default 'dnd5e',
  level int not null default 1,
  tone text not null,
  party_size int not null default 4,
  world text not null default 'custom',
  constraints jsonb not null default '{}'::jsonb,
  duration text not null default 'mini_campaign',
  situation text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index on campaigns (share_code);
create index on campaigns (user_id) where user_id is not null;

-- ---------- Изображения ----------

create table images (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid references campaigns(id) on delete cascade,
  url text not null,
  type text not null,
  prompt text,
  created_at timestamptz not null default now()
);

create index on images (campaign_id);

-- ---------- Персонажи ----------

create table characters (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references campaigns(id) on delete cascade,
  name text not null,
  class_id uuid not null references classes(id),
  race_id uuid not null references races(id),
  background_id uuid not null references backgrounds(id),
  level int not null default 1,
  role text not null,
  abilities jsonb not null,
  personality jsonb not null,
  backstory text not null,
  secret_id uuid references secrets(id),
  image_id uuid references images(id) on delete set null,
  created_at timestamptz not null default now()
);

create index on characters (campaign_id);

-- ---------- Связи между персонажами ----------

create table relationships (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references campaigns(id) on delete cascade,
  source_character_id uuid not null references characters(id) on delete cascade,
  target_character_id uuid not null references characters(id) on delete cascade,
  type text not null,
  description text not null,
  created_at timestamptz not null default now(),
  check (source_character_id != target_character_id)
);

create index on relationships (campaign_id);

-- ---------- Локации ----------

create table locations (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references campaigns(id) on delete cascade,
  name text not null,
  type text not null,
  description text not null,
  image_id uuid references images(id) on delete set null,
  created_at timestamptz not null default now()
);

create index on locations (campaign_id);

create table character_locations (
  character_id uuid not null references characters(id) on delete cascade,
  location_id uuid not null references locations(id) on delete cascade,
  connection_type text not null,
  primary key (character_id, location_id, connection_type)
);

-- ---------- Фракции ----------

create table factions (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references campaigns(id) on delete cascade,
  name text not null,
  goals text not null,
  attitude text not null,
  description text not null,
  created_at timestamptz not null default now()
);

create index on factions (campaign_id);

-- ---------- NPC ----------

create table npcs (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references campaigns(id) on delete cascade,
  name text not null,
  role text not null,
  description text not null,
  location_id uuid references locations(id) on delete set null,
  faction_id uuid references factions(id) on delete set null,
  image_id uuid references images(id) on delete set null,
  created_at timestamptz not null default now()
);

create index on npcs (campaign_id);

-- ---------- Сюжетные крючки ----------

create table hooks (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references campaigns(id) on delete cascade,
  title text not null,
  description text not null,
  type text not null,
  character_id uuid references characters(id) on delete set null,
  created_at timestamptz not null default now()
);

create index on hooks (campaign_id);

-- ============================================
-- RLS (Row Level Security)
-- ============================================

alter table campaigns enable row level security;
alter table characters enable row level security;
alter table relationships enable row level security;
alter table locations enable row level security;
alter table character_locations enable row level security;
alter table factions enable row level security;
alter table npcs enable row level security;
alter table hooks enable row level security;
alter table images enable row level security;

alter table classes enable row level security;
alter table races enable row level security;
alter table backgrounds enable row level security;
alter table traits enable row level security;
alter table secrets enable row level security;
alter table hook_templates enable row level security;
alter table tone_weights enable row level security;

-- ============================================
-- Триггер: обновление updated_at
-- ============================================

create or replace function update_updated_at()
returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql;

create trigger campaigns_updated_at
  before update on campaigns
  for each row execute function update_updated_at();

-- ---------- 1. Профили ----------
create table if not exists profiles (
  id uuid primary key,
  username text unique not null,
  created_at timestamptz not null default now(),
  last_login_at timestamptz
);
create index if not exists idx_profiles_username on profiles (username);

-- ---------- 2. Достижения ----------
create table if not exists achievements (
  id uuid primary key default gen_random_uuid(),
  code text unique not null,
  name_ru text not null,
  description_ru text not null,
  icon text not null default '🏆'
);

create table if not exists user_achievements (
  user_id uuid not null references profiles(id) on delete cascade,
  achievement_id uuid not null references achievements(id) on delete cascade,
  unlocked_at timestamptz not null default now(),
  primary key (user_id, achievement_id)
);

-- ---------- 3. Участники кампаний ----------
create table if not exists campaign_members (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references campaigns(id) on delete cascade,
  user_id uuid not null references profiles(id) on delete cascade,
  role text not null check (role in ('master', 'player')),
  character_id uuid references characters(id) on delete set null,
  joined_at timestamptz not null default now(),
  unique (campaign_id, user_id)
);
create index if not exists idx_cm_campaign on campaign_members (campaign_id);
create index if not exists idx_cm_user on campaign_members (user_id);

-- ---------- 4. campaigns: theme, status ----------
alter table campaigns add column if not exists theme text not null default 'classic';
alter table campaigns add column if not exists status text not null default 'active';

-- CHECK constraints через DO-блок (идемпотентно)
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'campaigns_theme_check') then
    alter table campaigns
      add constraint campaigns_theme_check check (theme in ('classic', 'skyrim'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'campaigns_status_check') then
    alter table campaigns
      add constraint campaigns_status_check check (status in ('draft', 'active', 'finished'));
  end if;
end $$;

-- ---------- 5. characters: денормализация + secret ----------
alter table characters add column if not exists class_name text not null default '';
alter table characters add column if not exists race_name text not null default '';
alter table characters add column if not exists background_name text not null default '';
alter table characters add column if not exists secret_text text not null default '';

-- Drop NOT NULL on FK columns (no-op если уже nullable)
alter table characters alter column class_id drop not null;
alter table characters alter column race_id drop not null;
alter table characters alter column background_id drop not null;

-- ---------- 6. character_locations: campaign_id ----------
do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'character_locations'
      and column_name = 'campaign_id'
  ) then
    alter table character_locations
      add column campaign_id uuid references campaigns(id) on delete cascade;
  end if;
end $$;

-- Backfill (только если есть NULL, повторный запуск — no-op)
update character_locations cl
set campaign_id = c.campaign_id
from characters c
where cl.character_id = c.id
  and cl.campaign_id is null;

-- Set NOT NULL (no-op если уже NOT NULL)
alter table character_locations alter column campaign_id set not null;

create index if not exists idx_cl_campaign on character_locations (campaign_id);

-- ---------- 7. Локализация каталога ----------
alter table classes add column if not exists name_ru text not null default '';
alter table races add column if not exists name_ru text not null default '';
alter table backgrounds add column if not exists name_ru text not null default '';

-- ---------- 8. theme для каталога ----------
alter table classes add column if not exists theme text[] not null default '{classic}';
alter table races add column if not exists theme text[] not null default '{classic}';

alter table characters
  add column if not exists class_name text,
  add column if not exists race_name text,
  add column if not exists background_name text,
  add column if not exists secret_text text,
  add column if not exists image_url text;

alter table locations
  add column if not exists image_url text;

alter table npcs
  add column if not exists image_url text;

-- Индексы не нужны — поля читаются только вместе со строкой.\n\n\n-- ========================================================================\n-- ORIGINAL MIGRATION: 003_invites_notes.sql\n-- ========================================================================\n-- ============================================
-- PartyForge 003: invites, character_notes
-- ============================================

create table invites (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references campaigns(id) on delete cascade,
  code text unique not null,
  role text not null default 'player' check (role in ('player', 'master')),
  created_by uuid not null references profiles(id) on delete cascade,
  expires_at timestamptz,
  max_uses int,
  uses_count int not null default 0,
  created_at timestamptz not null default now()
);

create index on invites (campaign_id);
create index on invites (code);

create table character_notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles(id) on delete cascade,
  character_id uuid not null references characters(id) on delete cascade,
  content text not null default '',
  updated_at timestamptz not null default now(),
  unique (user_id, character_id)
);

create index on character_notes (character_id);

alter table invites enable row level security;
alter table character_notes enable row level security;

-- Расширяем images: метаданные пула
alter table images
  add column is_pool boolean not null default false,
  add column race_name text,
  add column location_type text,
  add column theme text not null default 'classic',
  add column width int not null default 0,
  add column height int not null default 0,
  add column filename text;

create index on images (is_pool, type);
create index on images (is_pool, race_name);
create index on images (is_pool, location_type);

-- Террейн кампании
alter table campaigns
  add column terrain_image_id uuid references images(id) on delete set null;

-- Индексы для поиска
create index on characters (image_id) where image_id is not null;
create index on locations (image_id) where image_id is not null;
create index on npcs (image_id) where image_id is not null;
create table user_stats (
  user_id uuid primary key references profiles(id) on delete cascade,
  campaigns_created int not null default 0,
  campaigns_joined int not null default 0
);

-- Таблица для вечного хранения сыгранных персонажей (для графиков)
create table user_character_history (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles(id) on delete cascade,
  class_name text not null,
  race_name text not null,
  role text not null,
  created_at timestamptz not null default now()
);
alter table campaigns
  add column map_image_id uuid references images(id) on delete set null;alter table hooks
  add column template_id uuid references hook_templates(id) on delete set null,
  add column metadata jsonb not null default '{}'::jsonb;

create or replace function save_campaign_atomic(
  p_user_id uuid,
  p_share_code text,
  p_title text,
  p_input jsonb,
  p_campaign jsonb,
  p_image_ids jsonb
)
returns jsonb
language plpgsql
security definer
as $$
declare
  v_campaign_id uuid;
  v_char_ids uuid[] := array[]::uuid[];
  v_loc_ids uuid[] := array[]::uuid[];
  v_fact_ids uuid[] := array[]::uuid[];
  v_char_id uuid;
  v_loc_id uuid;
  v_fact_id uuid;
  v_rec record;
  v_img uuid;
  v_loc_index int;
  v_fact_index int;
  v_char_index int;
begin
  insert into campaigns (
    share_code, user_id, title, system, level, tone, theme,
    party_size, world, constraints, duration, situation,
    map_image_id, terrain_image_id
  ) values (
    p_share_code,
    p_user_id,
    p_title,
    coalesce(p_input->>'system', 'dnd5e'),
    coalesce((p_input->>'level')::int, 1),
    coalesce(p_input->>'tone', 'dark_fantasy'),
    coalesce(p_input->>'theme', 'classic'),
    coalesce((p_input->>'party_size')::int, 4),
    coalesce(p_input->>'world', 'custom'),
    coalesce(p_input->'constraints', '{}'::jsonb),
    coalesce(p_input->>'duration', 'mini_campaign'),
    p_campaign->>'situation',
    nullif(p_image_ids->>'map_image', 'null')::uuid,
    nullif(p_image_ids->>'terrain_image', 'null')::uuid
  ) returning id into v_campaign_id;

  insert into campaign_members (campaign_id, user_id, role)
  values (v_campaign_id, p_user_id, 'master');

  insert into user_stats (user_id, campaigns_created)
  values (p_user_id, 1)
  on conflict (user_id) do update
    set campaigns_created = user_stats.campaigns_created + 1;

  for v_rec in
    select value, ordinality::int as ordinality
    from jsonb_array_elements(p_campaign->'characters') with ordinality
  loop
    v_img := nullif(p_image_ids->'character_images'->>(v_rec.ordinality - 1), 'null')::uuid;

    insert into characters (
      campaign_id, name, class_name, race_name, background_name,
      level, role, abilities, personality, backstory, secret_text, image_id
    ) values (
      v_campaign_id,
      v_rec.value->>'name',
      v_rec.value->>'class_name',
      v_rec.value->>'race_name',
      v_rec.value->>'background_name',
      (v_rec.value->>'level')::int,
      v_rec.value->>'role',
      v_rec.value->'abilities',
      v_rec.value->'personality',
      v_rec.value->>'backstory',
      coalesce(v_rec.value->>'secret_text', ''),
      v_img
    ) returning id into v_char_id;

    v_char_ids[v_rec.ordinality] := v_char_id;

    insert into user_character_history (user_id, class_name, race_name, role)
    values (
      p_user_id,
      v_rec.value->>'class_name',
      v_rec.value->>'race_name',
      v_rec.value->>'role'
    );
  end loop;

  for v_rec in
    select value, ordinality::int as ordinality
    from jsonb_array_elements(p_campaign->'locations') with ordinality
  loop
    v_img := nullif(p_image_ids->'location_images'->>(v_rec.ordinality - 1), 'null')::uuid;

    insert into locations (campaign_id, name, type, description, image_id)
    values (
      v_campaign_id,
      v_rec.value->>'name',
      v_rec.value->>'type',
      v_rec.value->>'description',
      v_img
    ) returning id into v_loc_id;

    v_loc_ids[v_rec.ordinality] := v_loc_id;
  end loop;

  for v_rec in
    select value, ordinality::int as ordinality
    from jsonb_array_elements(p_campaign->'factions') with ordinality
  loop
    insert into factions (campaign_id, name, goals, attitude, description)
    values (
      v_campaign_id,
      v_rec.value->>'name',
      v_rec.value->>'goals',
      v_rec.value->>'attitude',
      v_rec.value->>'description'
    ) returning id into v_fact_id;

    v_fact_ids[v_rec.ordinality] := v_fact_id;
  end loop;

  for v_rec in
    select value from jsonb_array_elements(p_campaign->'relationships')
  loop
    v_char_index := (v_rec.value->>'source_character_index')::int + 1;
    insert into relationships (
      campaign_id, source_character_id, target_character_id, type, description
    ) values (
      v_campaign_id,
      v_char_ids[v_char_index],
      v_char_ids[(v_rec.value->>'target_character_index')::int + 1],
      v_rec.value->>'type',
      v_rec.value->>'description'
    );
  end loop;

  for v_rec in
    select value from jsonb_array_elements(p_campaign->'character_locations')
  loop
    insert into character_locations (
      campaign_id, character_id, location_id, connection_type
    ) values (
      v_campaign_id,
      v_char_ids[(v_rec.value->>'character_index')::int + 1],
      v_loc_ids[(v_rec.value->>'location_index')::int + 1],
      v_rec.value->>'connection_type'
    );
  end loop;

  for v_rec in
    select value, ordinality::int as ordinality
    from jsonb_array_elements(p_campaign->'npcs') with ordinality
  loop
    v_img := nullif(p_image_ids->'npc_images'->>(v_rec.ordinality - 1), 'null')::uuid;

    v_loc_index := nullif(v_rec.value->>'location_index', 'null')::int;
    v_fact_index := nullif(v_rec.value->>'faction_index', 'null')::int;

    insert into npcs (
      campaign_id, name, role, description, location_id, faction_id, image_id
    ) values (
      v_campaign_id,
      v_rec.value->>'name',
      v_rec.value->>'role',
      v_rec.value->>'description',
      case when v_loc_index is not null then v_loc_ids[v_loc_index + 1] else null end,
      case when v_fact_index is not null then v_fact_ids[v_fact_index + 1] else null end,
      v_img
    );
  end loop;

  for v_rec in
    select value from jsonb_array_elements(p_campaign->'hooks')
  loop
    v_char_index := nullif(v_rec.value->>'character_index', 'null')::int;

    insert into hooks (
      campaign_id, title, description, type, character_id, template_id, metadata
    ) values (
      v_campaign_id,
      v_rec.value->>'title',
      v_rec.value->>'description',
      v_rec.value->>'type',
      case when v_char_index is not null then v_char_ids[v_char_index + 1] else null end,
      nullif(v_rec.value->>'template_id', 'null')::uuid,
      coalesce(v_rec.value->'metadata', '{}'::jsonb)
    );
  end loop;

  return jsonb_build_object(
    'campaign_id', v_campaign_id,
    'share_code', p_share_code
  );
end;
$$;

grant execute on function save_campaign_atomic(uuid, text, text, jsonb, jsonb, jsonb)
  to authenticated, service_role;
update campaigns set theme = 'classic' where theme = 'skyrim';

-- Меняем constraint, чтобы разрешить только classic
alter table campaigns drop constraint if exists campaigns_theme_check;
alter table campaigns add constraint campaigns_theme_check check (theme in ('classic'));

-- Удаляем достижение Скайрима
-- Legacy cleanup omitted during fresh database bootstrap.
create table if not exists library_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles(id) on delete cascade,
  type text not null check (type in ('name', 'npc', 'location', 'item', 'campaign', 'faction')),
  name text not null,
  data jsonb not null default '{}'::jsonb,
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index idx_library_user on library_items(user_id);
create index idx_library_type on library_items(type);

alter table library_items enable row level security;

create policy "Users can view own library items"
  on library_items for select
  using (auth.uid() = user_id);

create policy "Users can insert own library items"
  on library_items for insert
  with check (auth.uid() = user_id);

create policy "Users can update own library items"
  on library_items for update
  using (auth.uid() = user_id);

create policy "Users can delete own library items"
  on library_items for delete
  using (auth.uid() = user_id);
  alter table classes add column if not exists name_en text default '';
alter table races add column if not exists name_en text default '';
alter table backgrounds add column if not exists name_en text default '';
alter table traits add column if not exists name_en text default '';
alter table secrets add column if not exists text_en text default '';
alter table hook_templates add column if not exists template_en text default '';
alter table campaigns add column if not exists locale text default 'ru';
alter table campaigns add column if not exists is_public boolean default false;
alter table campaigns add column if not exists fork_count int default 0;
alter table campaigns add column if not exists forked_from uuid references campaigns(id);

create table if not exists campaign_ratings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles(id) on delete cascade,
  campaign_id uuid not null references campaigns(id) on delete cascade,
  rating int not null check (rating >= 1 and rating <= 5),
  created_at timestamptz not null default now(),
  unique(user_id, campaign_id)
);

alter table campaign_ratings enable row level security;

create policy "Users can view all ratings"
  on campaign_ratings for select
  using (true);

create policy "Users can insert own ratings"
  on campaign_ratings for insert
  with check (auth.uid() = user_id);

create policy "Users can update own ratings"
  on campaign_ratings for update
  using (auth.uid() = user_id);

create table if not exists game_sessions (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references campaigns(id) on delete cascade,
  created_by uuid not null references profiles(id) on delete restrict,
  title text not null default 'Игровая сессия',
  status text not null default 'active'
    check (status in ('active', 'paused', 'completed')),
  mode text not null default 'exploration'
    check (mode in ('exploration', 'combat')),
  map_width integer not null default 20 check (map_width between 1 and 200),
  map_height integer not null default 20 check (map_height between 1 and 200),
  map_terrain jsonb not null default '{}'::jsonb
    check (jsonb_typeof(map_terrain) = 'object'),
  current_round integer not null default 0 check (current_round >= 0),
  state_version bigint not null default 0 check (state_version >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_game_sessions_campaign
  on game_sessions (campaign_id, created_at desc);
create index if not exists idx_game_sessions_status
  on game_sessions (status) where status <> 'completed';

create table if not exists game_combatants (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references game_sessions(id) on delete cascade,
  character_id uuid references characters(id) on delete set null,
  entity_type text not null check (entity_type in ('player', 'monster', 'npc')),
  name text not null,
  -- Full, validated engine Creature snapshot. Never accept this object from an AI response.
  stat_block jsonb not null check (jsonb_typeof(stat_block) = 'object'),
  position_x integer not null default 0,
  position_y integer not null default 0,
  initiative integer,
  initiative_order integer,
  conditions jsonb not null default '[]'::jsonb
    check (jsonb_typeof(conditions) = 'array'),
  resources jsonb not null default '{}'::jsonb
    check (jsonb_typeof(resources) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (session_id, character_id)
);

create index if not exists idx_game_combatants_session
  on game_combatants (session_id, initiative_order);

create table if not exists game_events (
  id bigint generated always as identity primary key,
  session_id uuid not null references game_sessions(id) on delete cascade,
  sequence bigint not null check (sequence > 0),
  state_version bigint not null check (state_version > 0),
  actor_user_id uuid references profiles(id) on delete set null,
  event_type text not null check (length(event_type) between 1 and 80),
  payload jsonb not null default '{}'::jsonb
    check (jsonb_typeof(payload) = 'object'),
  created_at timestamptz not null default now(),
  unique (session_id, sequence),
  unique (session_id, state_version)
);

create index if not exists idx_game_events_session_created
  on game_events (session_id, created_at desc);

-- Keep timestamps consistent with the rest of the application.
drop trigger if exists game_sessions_updated_at on game_sessions;
create trigger game_sessions_updated_at
  before update on game_sessions
  for each row execute function update_updated_at();

drop trigger if exists game_combatants_updated_at on game_combatants;
create trigger game_combatants_updated_at
  before update on game_combatants
  for each row execute function update_updated_at();

alter table game_sessions enable row level security;
alter table game_combatants enable row level security;
alter table game_events enable row level security;

-- Campaign members can read the session and its event history.
drop policy if exists "Campaign members can view game sessions" on game_sessions;
create policy "Campaign members can view game sessions"
  on game_sessions for select to authenticated
  using (exists (
    select 1 from campaign_members cm
    where cm.campaign_id = game_sessions.campaign_id
      and cm.user_id = auth.uid()
  ));

-- Only campaign masters can create, edit, or delete sessions.
drop policy if exists "Campaign masters can create game sessions" on game_sessions;
create policy "Campaign masters can create game sessions"
  on game_sessions for insert to authenticated
  with check (
    created_by = auth.uid()
    and exists (
      select 1 from campaign_members cm
      where cm.campaign_id = game_sessions.campaign_id
        and cm.user_id = auth.uid()
        and cm.role = 'master'
    )
  );

drop policy if exists "Campaign masters can update game sessions" on game_sessions;
create policy "Campaign masters can update game sessions"
  on game_sessions for update to authenticated
  using (exists (
    select 1 from campaign_members cm
    where cm.campaign_id = game_sessions.campaign_id
      and cm.user_id = auth.uid()
      and cm.role = 'master'
  ))
  with check (exists (
    select 1 from campaign_members cm
    where cm.campaign_id = game_sessions.campaign_id
      and cm.user_id = auth.uid()
      and cm.role = 'master'
  ));

drop policy if exists "Campaign masters can delete game sessions" on game_sessions;
create policy "Campaign masters can delete game sessions"
  on game_sessions for delete to authenticated
  using (exists (
    select 1 from campaign_members cm
    where cm.campaign_id = game_sessions.campaign_id
      and cm.user_id = auth.uid()
      and cm.role = 'master'
  ));

-- Combatants are visible to all campaign members, but initially writable only by masters.
drop policy if exists "Campaign members can view game combatants" on game_combatants;
create policy "Campaign members can view game combatants"
  on game_combatants for select to authenticated
  using (exists (
    select 1
    from game_sessions gs
    join campaign_members cm on cm.campaign_id = gs.campaign_id
    where gs.id = game_combatants.session_id and cm.user_id = auth.uid()
  ));

drop policy if exists "Campaign masters can manage game combatants" on game_combatants;
create policy "Campaign masters can manage game combatants"
  on game_combatants for all to authenticated
  using (exists (
    select 1
    from game_sessions gs
    join campaign_members cm on cm.campaign_id = gs.campaign_id
    where gs.id = game_combatants.session_id
      and cm.user_id = auth.uid() and cm.role = 'master'
  ))
  with check (exists (
    select 1
    from game_sessions gs
    join campaign_members cm on cm.campaign_id = gs.campaign_id
    where gs.id = game_combatants.session_id
      and cm.user_id = auth.uid() and cm.role = 'master'
  ));

-- Members can read events; members may append events attributed to themselves.
drop policy if exists "Campaign members can view game events" on game_events;
create policy "Campaign members can view game events"
  on game_events for select to authenticated
  using (exists (
    select 1
    from game_sessions gs
    join campaign_members cm on cm.campaign_id = gs.campaign_id
    where gs.id = game_events.session_id and cm.user_id = auth.uid()
  ));

drop policy if exists "Campaign members can append game events" on game_events;
create policy "Campaign members can append game events"
  on game_events for insert to authenticated
  with check (
    actor_user_id = auth.uid()
    and exists (
      select 1
      from game_sessions gs
      join campaign_members cm on cm.campaign_id = gs.campaign_id
      where gs.id = game_events.session_id and cm.user_id = auth.uid()
    )
  );

create or replace function public.add_game_combatant_atomic(
  p_session_id uuid,
  p_expected_version bigint,
  p_actor_user_id uuid,
  p_combatant jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_session public.game_sessions%rowtype;
  v_combatant_id uuid := gen_random_uuid();
  v_entity_type text;
  v_name text;
  v_character_id uuid;
  v_x integer;
  v_y integer;
  v_initiative integer;
  v_initiative_order integer;
  v_stat_block jsonb;
  v_conditions jsonb;
  v_resources jsonb;
  v_sequence bigint;
  v_next_version bigint;
begin
  if p_session_id is null or p_actor_user_id is null
     or p_expected_version is null or p_expected_version < 0 then
    raise exception 'session, actor, and a non-negative expected version are required'
      using errcode = '22023';
  end if;

  if jsonb_typeof(p_combatant) is distinct from 'object' then
    raise exception 'combatant must be a JSON object' using errcode = '22023';
  end if;

  select *
    into v_session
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
    raise exception 'game session version conflict'
      using errcode = '40001',
            detail = format('expected %s, actual %s', p_expected_version, v_session.state_version);
  end if;

  if not exists (
    select 1
      from public.campaign_members cm
     where cm.campaign_id = v_session.campaign_id
       and cm.user_id = p_actor_user_id
       and cm.role = 'master'
  ) then
    raise exception 'only a campaign master may add combatants' using errcode = '42501';
  end if;

  v_entity_type := p_combatant->>'entity_type';
  v_name := nullif(btrim(p_combatant->>'name'), '');
  v_stat_block := p_combatant->'stat_block';

  if v_entity_type is null or v_entity_type not in ('player', 'monster', 'npc') then
    raise exception 'invalid combatant entity_type' using errcode = '22023';
  end if;
  if v_name is null or length(v_name) > 100 then
    raise exception 'combatant name is required and must be at most 100 characters' using errcode = '22023';
  end if;
  if jsonb_typeof(v_stat_block) is distinct from 'object' then
    raise exception 'stat_block must be a JSON object' using errcode = '22023';
  end if;

  if jsonb_typeof(p_combatant->'position_x') is distinct from 'number'
     or (p_combatant->>'position_x') !~ '^-?[0-9]+$'
     or jsonb_typeof(p_combatant->'position_y') is distinct from 'number'
     or (p_combatant->>'position_y') !~ '^-?[0-9]+$' then
    raise exception 'position coordinates must be integers' using errcode = '22023';
  end if;

  v_x := (p_combatant->>'position_x')::integer;
  v_y := (p_combatant->>'position_y')::integer;

  if v_x < 0 or v_y < 0 or v_x >= v_session.map_width or v_y >= v_session.map_height then
    raise exception 'combatant position is outside the map' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.game_combatants gc
     where gc.session_id = p_session_id
       and gc.position_x = v_x
       and gc.position_y = v_y
  ) then
    raise exception 'map cell is already occupied' using errcode = '23505';
  end if;

  if nullif(p_combatant->>'character_id', '') is not null then
    if (p_combatant->>'character_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
      raise exception 'character_id must be a UUID' using errcode = '22023';
    end if;
    v_character_id := (p_combatant->>'character_id')::uuid;

    if not exists (
      select 1 from public.characters c
       where c.id = v_character_id
         and c.campaign_id = v_session.campaign_id
    ) then
      raise exception 'character does not belong to this campaign' using errcode = '22023';
    end if;
  else
    v_character_id := null;
  end if;

  if v_entity_type = 'player' and v_character_id is null then
    raise exception 'player combatants require a campaign character' using errcode = '22023';
  end if;

  if p_combatant ? 'initiative' and p_combatant->'initiative' <> 'null'::jsonb then
    if jsonb_typeof(p_combatant->'initiative') is distinct from 'number'
       or (p_combatant->>'initiative') !~ '^-?[0-9]+$' then
      raise exception 'initiative must be an integer or null' using errcode = '22023';
    end if;
    v_initiative := (p_combatant->>'initiative')::integer;
  end if;

  if p_combatant ? 'initiative_order' and p_combatant->'initiative_order' <> 'null'::jsonb then
    if jsonb_typeof(p_combatant->'initiative_order') is distinct from 'number'
       or (p_combatant->>'initiative_order') !~ '^-?[0-9]+$' then
      raise exception 'initiative_order must be an integer or null' using errcode = '22023';
    end if;
    v_initiative_order := (p_combatant->>'initiative_order')::integer;
  end if;

  v_conditions := coalesce(p_combatant->'conditions', '[]'::jsonb);
  v_resources := coalesce(p_combatant->'resources', '{}'::jsonb);
  if jsonb_typeof(v_conditions) is distinct from 'array' then
    raise exception 'conditions must be a JSON array' using errcode = '22023';
  end if;
  if jsonb_typeof(v_resources) is distinct from 'object' then
    raise exception 'resources must be a JSON object' using errcode = '22023';
  end if;

  -- The database-generated combatant id is also the Creature id used by the engine.
  v_stat_block := jsonb_set(v_stat_block, '{id}', to_jsonb(v_combatant_id::text), true);

  insert into public.game_combatants (
    id, session_id, character_id, entity_type, name, stat_block,
    position_x, position_y, initiative, initiative_order, conditions, resources
  ) values (
    v_combatant_id, p_session_id, v_character_id, v_entity_type, v_name, v_stat_block,
    v_x, v_y, v_initiative, v_initiative_order, v_conditions, v_resources
  );

  v_next_version := v_session.state_version + 1;
  select coalesce(max(sequence), 0) + 1
    into v_sequence
    from public.game_events
   where session_id = p_session_id;

  update public.game_sessions
     set state_version = v_next_version,
         updated_at = now()
   where id = p_session_id;

  insert into public.game_events (
    session_id, sequence, state_version, actor_user_id, event_type, payload
  ) values (
    p_session_id,
    v_sequence,
    v_next_version,
    p_actor_user_id,
    'combatant_added',
    jsonb_build_object(
      'combatant_id', v_combatant_id,
      'entity_type', v_entity_type,
      'name', v_name,
      'position', jsonb_build_object('x', v_x, 'y', v_y),
      'character_id', v_character_id
    )
  );

  return jsonb_build_object(
    'combatant_id', v_combatant_id,
    'state_version', v_next_version,
    'sequence', v_sequence
  );
end;
$$;

revoke all on function public.add_game_combatant_atomic(uuid, bigint, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.add_game_combatant_atomic(uuid, bigint, uuid, jsonb) to service_role;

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

create or replace function public.move_game_combatant_atomic(
  p_session_id uuid,
  p_combatant_id uuid,
  p_expected_version bigint,
  p_actor_user_id uuid,
  p_from_x integer,
  p_from_y integer,
  p_to_x integer,
  p_to_y integer,
  p_movement_cost integer
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_session public.game_sessions%rowtype;
  v_combatant public.game_combatants%rowtype;
  v_membership public.campaign_members%rowtype;
  v_speed integer;
  v_used integer;
  v_remaining integer;
  v_resources jsonb;
  v_version bigint;
  v_sequence bigint;
begin
  if p_session_id is null or p_combatant_id is null or p_actor_user_id is null
     or p_expected_version is null or p_expected_version < 0
     or p_movement_cost is null or p_movement_cost < 0 then
    raise exception 'invalid movement command' using errcode = '22023';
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
    raise exception 'game session version conflict'
      using errcode = '40001',
            detail = format('expected %s, actual %s', p_expected_version, v_session.state_version);
  end if;

  select * into v_combatant
    from public.game_combatants
   where id = p_combatant_id and session_id = p_session_id
   for update;
  if not found then
    raise exception 'combatant not found' using errcode = 'P0002';
  end if;

  select * into v_membership
    from public.campaign_members
   where campaign_id = v_session.campaign_id and user_id = p_actor_user_id;
  if not found then
    raise exception 'campaign membership required' using errcode = '42501';
  end if;
  if v_membership.role <> 'master'
     and (v_combatant.entity_type <> 'player'
          or v_membership.character_id is null
          or v_membership.character_id <> v_combatant.character_id) then
    raise exception 'user may move only their own player character' using errcode = '42501';
  end if;

  if v_combatant.position_x <> p_from_x or v_combatant.position_y <> p_from_y then
    raise exception 'combatant position changed' using errcode = '40001';
  end if;
  if p_to_x < 0 or p_to_y < 0
     or p_to_x >= v_session.map_width or p_to_y >= v_session.map_height then
    raise exception 'destination outside map' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.game_combatants other
     where other.session_id = p_session_id
       and other.id <> p_combatant_id
       and other.position_x = p_to_x and other.position_y = p_to_y
  ) then
    raise exception 'destination occupied' using errcode = '23505';
  end if;

  v_speed := nullif(v_combatant.stat_block->>'speed', '')::integer;
  if v_speed is null or v_speed < 0 then
    raise exception 'creature speed is invalid' using errcode = '22023';
  end if;
  v_resources := coalesce(v_combatant.resources, '{}'::jsonb);
  v_used := coalesce(nullif(v_resources->>'movement_used', '')::integer, 0);
  if v_used < 0 or v_used > v_speed then
    raise exception 'stored movement usage is invalid' using errcode = '22023';
  end if;
  v_remaining := v_speed - v_used;
  if p_movement_cost > v_remaining then
    raise exception 'not enough movement remaining' using errcode = '22023';
  end if;

  v_resources := jsonb_set(v_resources, '{movement_used}', to_jsonb(v_used + p_movement_cost), true);
  update public.game_combatants
     set position_x = p_to_x,
         position_y = p_to_y,
         resources = v_resources,
         updated_at = now()
   where id = p_combatant_id;

  v_version := v_session.state_version + 1;
  select coalesce(max(sequence), 0) + 1 into v_sequence
    from public.game_events where session_id = p_session_id;

  update public.game_sessions
     set state_version = v_version, updated_at = now()
   where id = p_session_id;

  insert into public.game_events (
    session_id, sequence, state_version, actor_user_id, event_type, payload
  ) values (
    p_session_id, v_sequence, v_version, p_actor_user_id, 'combatant_moved',
    jsonb_build_object(
      'combatant_id', p_combatant_id,
      'from', jsonb_build_object('x', p_from_x, 'y', p_from_y),
      'to', jsonb_build_object('x', p_to_x, 'y', p_to_y),
      'movement_cost', p_movement_cost,
      'movement_used', v_used + p_movement_cost,
      'movement_remaining', v_remaining - p_movement_cost
    )
  );

  return jsonb_build_object(
    'combatant_id', p_combatant_id,
    'position', jsonb_build_object('x', p_to_x, 'y', p_to_y),
    'movement_cost', p_movement_cost,
    'movement_used', v_used + p_movement_cost,
    'movement_remaining', v_remaining - p_movement_cost,
    'state_version', v_version,
    'sequence', v_sequence
  );
end;
$$;

revoke all on function public.move_game_combatant_atomic(uuid, uuid, bigint, uuid, integer, integer, integer, integer, integer)
  from public, anon, authenticated;
grant execute on function public.move_game_combatant_atomic(uuid, uuid, bigint, uuid, integer, integer, integer, integer, integer)
  to service_role;

alter table public.game_sessions
  add column if not exists active_combatant_id uuid references public.game_combatants(id) on delete set null,
  add column if not exists current_turn_index integer not null default 0 check (current_turn_index >= 0);

create or replace function public.start_game_combat_atomic(
  p_session_id uuid,
  p_expected_version bigint,
  p_actor_user_id uuid,
  p_initiative jsonb
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_session public.game_sessions%rowtype;
  v_count integer;
  v_item jsonb;
  v_id uuid;
  v_roll integer;
  v_total integer;
  v_order integer := 0;
  v_first uuid;
  v_sequence bigint;
  v_version bigint;
begin
  if p_session_id is null or p_actor_user_id is null or p_expected_version is null
     or p_expected_version < 0 or jsonb_typeof(p_initiative) is distinct from 'array' then
    raise exception 'invalid combat start command' using errcode = '22023';
  end if;
  select * into v_session from public.game_sessions where id = p_session_id for update;
  if not found then raise exception 'game session not found' using errcode = 'P0002'; end if;
  if v_session.status <> 'active' then raise exception 'session is not active' using errcode = '55000'; end if;
  if v_session.state_version <> p_expected_version then
    raise exception 'game session version conflict' using errcode = '40001';
  end if;
  if not exists (select 1 from public.campaign_members cm
    where cm.campaign_id = v_session.campaign_id and cm.user_id = p_actor_user_id and cm.role = 'master') then
    raise exception 'only a master may start combat' using errcode = '42501';
  end if;
  if v_session.mode = 'combat' then raise exception 'combat already started' using errcode = '55000'; end if;

  select count(*) into v_count from public.game_combatants where session_id = p_session_id;
  if v_count < 2 or jsonb_array_length(p_initiative) <> v_count then
    raise exception 'initiative must include every combatant; at least two are required' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_initiative) e
    where jsonb_typeof(e) <> 'object'
       or coalesce(e->>'combatant_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
       or coalesce(e->>'roll','') !~ '^(20|[1-9])$'
       or coalesce(e->>'total','') !~ '^-?[0-9]+$'
  ) then raise exception 'invalid initiative entry' using errcode = '22023'; end if;
  if (select count(distinct e->>'combatant_id') from jsonb_array_elements(p_initiative) e) <> v_count then
    raise exception 'initiative contains duplicate combatants' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_initiative) e
    where not exists (select 1 from public.game_combatants gc
      where gc.id = (e->>'combatant_id')::uuid and gc.session_id = p_session_id)
  ) then raise exception 'initiative contains a foreign combatant' using errcode = '22023'; end if;

  for v_item in select value from jsonb_array_elements(p_initiative) loop
    v_id := (v_item->>'combatant_id')::uuid;
    v_roll := (v_item->>'roll')::integer;
    v_total := (v_item->>'total')::integer;
    update public.game_combatants
      set initiative = v_total, initiative_order = v_order,
          resources = jsonb_set(
            jsonb_set(
              jsonb_set(
                jsonb_set(coalesce(resources,'{}'::jsonb), '{movement_used}', '0'::jsonb, true),
                '{action_used}', 'false'::jsonb, true),
              '{bonus_action_used}', 'false'::jsonb, true),
            '{reaction_used}', 'false'::jsonb, true),
          updated_at = now()
      where id = v_id;
    if v_order = 0 then v_first := v_id; end if;
    v_order := v_order + 1;
  end loop;

  v_version := v_session.state_version + 1;
  select coalesce(max(sequence),0)+1 into v_sequence from public.game_events where session_id=p_session_id;
  update public.game_sessions set mode='combat', current_round=1, current_turn_index=0,
    active_combatant_id=v_first, state_version=v_version, updated_at=now()
    where id=p_session_id;
  insert into public.game_events(session_id,sequence,state_version,actor_user_id,event_type,payload)
  values(p_session_id,v_sequence,v_version,p_actor_user_id,'combat_started',
    jsonb_build_object('round',1,'active_combatant_id',v_first,'initiative',p_initiative));
  return jsonb_build_object('round',1,'turn_index',0,'active_combatant_id',v_first,
    'state_version',v_version,'sequence',v_sequence);
end;
$$;

create or replace function public.end_game_turn_atomic(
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
  v_active public.game_combatants%rowtype;
  v_next public.game_combatants%rowtype;
  v_membership public.campaign_members%rowtype;
  v_count integer;
  v_next_index integer;
  v_round integer;
  v_sequence bigint;
  v_version bigint;
  v_resources jsonb;
begin
  if p_session_id is null or p_actor_user_id is null or p_expected_version is null or p_expected_version < 0 then
    raise exception 'invalid end turn command' using errcode='22023';
  end if;
  select * into v_session from public.game_sessions where id=p_session_id for update;
  if not found then raise exception 'game session not found' using errcode='P0002'; end if;
  if v_session.status <> 'active' or v_session.mode <> 'combat' then
    raise exception 'session is not in active combat' using errcode='55000';
  end if;
  if v_session.state_version <> p_expected_version then raise exception 'version conflict' using errcode='40001'; end if;
  select * into v_active from public.game_combatants
    where id=v_session.active_combatant_id and session_id=p_session_id for update;
  if not found then raise exception 'active combatant not found' using errcode='P0002'; end if;
  select * into v_membership from public.campaign_members
    where campaign_id=v_session.campaign_id and user_id=p_actor_user_id;
  if not found then raise exception 'campaign membership required' using errcode='42501'; end if;
  if v_membership.role <> 'master'
     and (v_active.entity_type <> 'player' or v_membership.character_id is null
       or v_membership.character_id <> v_active.character_id) then
    raise exception 'only the active player or master may end this turn' using errcode='42501';
  end if;

  select count(*) into v_count from public.game_combatants
    where session_id=p_session_id and initiative_order is not null;
  if v_count < 2 then raise exception 'combat initiative is incomplete' using errcode='22023'; end if;
  v_next_index := (v_session.current_turn_index + 1) % v_count;
  v_round := v_session.current_round + case when v_next_index = 0 then 1 else 0 end;
  select * into v_next from public.game_combatants
    where session_id=p_session_id and initiative_order=v_next_index for update;
  if not found then raise exception 'next combatant not found' using errcode='P0002'; end if;

  v_resources := coalesce(v_next.resources,'{}'::jsonb);
  v_resources := jsonb_set(v_resources,'{movement_used}','0'::jsonb,true);
  v_resources := jsonb_set(v_resources,'{action_used}','false'::jsonb,true);
  v_resources := jsonb_set(v_resources,'{bonus_action_used}','false'::jsonb,true);
  v_resources := jsonb_set(v_resources,'{reaction_used}','false'::jsonb,true);
  update public.game_combatants set resources=v_resources, updated_at=now() where id=v_next.id;

  v_version := v_session.state_version+1;
  select coalesce(max(sequence),0)+1 into v_sequence from public.game_events where session_id=p_session_id;
  update public.game_sessions set current_round=v_round,current_turn_index=v_next_index,
    active_combatant_id=v_next.id,state_version=v_version,updated_at=now() where id=p_session_id;
  insert into public.game_events(session_id,sequence,state_version,actor_user_id,event_type,payload)
  values(p_session_id,v_sequence,v_version,p_actor_user_id,'turn_ended',
    jsonb_build_object('previous_combatant_id',v_active.id,'active_combatant_id',v_next.id,
      'round',v_round,'turn_index',v_next_index));
  return jsonb_build_object('round',v_round,'turn_index',v_next_index,
    'active_combatant_id',v_next.id,'state_version',v_version,'sequence',v_sequence);
end;
$$;

revoke all on function public.start_game_combat_atomic(uuid,bigint,uuid,jsonb) from public,anon,authenticated;
revoke all on function public.end_game_turn_atomic(uuid,bigint,uuid) from public,anon,authenticated;
grant execute on function public.start_game_combat_atomic(uuid,bigint,uuid,jsonb) to service_role;
grant execute on function public.end_game_turn_atomic(uuid,bigint,uuid) to service_role;

create or replace function public.resolve_game_weapon_attack_atomic(
  p_session_id uuid,
  p_attacker_id uuid,
  p_target_id uuid,
  p_expected_version bigint,
  p_actor_user_id uuid,
  p_target_stat_block jsonb,
  p_attack_result jsonb
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_session public.game_sessions%rowtype;
  v_attacker public.game_combatants%rowtype;
  v_target public.game_combatants%rowtype;
  v_member public.campaign_members%rowtype;
  v_resources jsonb;
  v_version bigint;
  v_sequence bigint;
begin
  if p_session_id is null or p_attacker_id is null or p_target_id is null
     or p_actor_user_id is null or p_expected_version is null or p_expected_version < 0
     or p_attacker_id = p_target_id
     or jsonb_typeof(p_target_stat_block) is distinct from 'object'
     or jsonb_typeof(p_attack_result) is distinct from 'object' then
    raise exception 'invalid weapon attack command' using errcode='22023';
  end if;
  select * into v_session from public.game_sessions where id=p_session_id for update;
  if not found then raise exception 'game session not found' using errcode='P0002'; end if;
  if v_session.status <> 'active' or v_session.mode <> 'combat' then
    raise exception 'session is not in active combat' using errcode='55000';
  end if;
  if v_session.state_version <> p_expected_version then
    raise exception 'game session version conflict' using errcode='40001';
  end if;
  if v_session.active_combatant_id <> p_attacker_id then
    raise exception 'attacker does not own active turn' using errcode='42501';
  end if;
  select * into v_member from public.campaign_members
    where campaign_id=v_session.campaign_id and user_id=p_actor_user_id;
  if not found then raise exception 'campaign membership required' using errcode='42501'; end if;
  select * into v_attacker from public.game_combatants
    where id=p_attacker_id and session_id=p_session_id for update;
  if not found then raise exception 'attacker not found' using errcode='P0002'; end if;
  select * into v_target from public.game_combatants
    where id=p_target_id and session_id=p_session_id for update;
  if not found then raise exception 'target not found in session' using errcode='P0002'; end if;
  if v_member.role <> 'master' and
     (v_attacker.entity_type <> 'player' or v_member.character_id is null
       or v_member.character_id <> v_attacker.character_id) then
    raise exception 'only active player or master may attack' using errcode='42501';
  end if;
  if v_attacker.entity_type <> 'player' and v_member.role <> 'master' then
    raise exception 'only master may control non-player combatants' using errcode='42501';
  end if;
  if coalesce(v_attacker.resources->>'action_used','false') = 'true' then
    raise exception 'action already used' using errcode='55000';
  end if;
  if coalesce((p_target_stat_block->>'hitPoints')::integer,-1) < 0
     or coalesce((p_target_stat_block->>'hitPoints')::integer,-1) > coalesce((p_target_stat_block->>'maxHitPoints')::integer,-1)
     or coalesce((p_target_stat_block->>'temporaryHitPoints')::integer,-1) < 0 then
    raise exception 'invalid resolved target hit points' using errcode='22023';
  end if;

  v_resources := jsonb_set(coalesce(v_attacker.resources,'{}'::jsonb),'{action_used}','true'::jsonb,true);
  update public.game_combatants set resources=v_resources, updated_at=now() where id=p_attacker_id;
  update public.game_combatants set stat_block=p_target_stat_block, updated_at=now() where id=p_target_id;
  v_version := v_session.state_version + 1;
  select coalesce(max(sequence),0)+1 into v_sequence from public.game_events where session_id=p_session_id;
  update public.game_sessions set state_version=v_version, updated_at=now() where id=p_session_id;
  insert into public.game_events(session_id,sequence,state_version,actor_user_id,event_type,payload)
  values(p_session_id,v_sequence,v_version,p_actor_user_id,'weapon_attack_resolved',p_attack_result);
  return jsonb_build_object('attacker_id',p_attacker_id,'target_id',p_target_id,
    'state_version',v_version,'sequence',v_sequence,
    'target_hit_points',(p_target_stat_block->>'hitPoints')::integer,
    'target_temporary_hit_points',(p_target_stat_block->>'temporaryHitPoints')::integer,
    'action_used',true);
end;
$$;

revoke all on function public.resolve_game_weapon_attack_atomic(uuid,uuid,uuid,bigint,uuid,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.resolve_game_weapon_attack_atomic(uuid,uuid,uuid,bigint,uuid,jsonb,jsonb) to service_role;

create or replace function public.resolve_game_weapon_attack_sequence_atomic(
  p_session_id uuid,
  p_attacker_id uuid,
  p_target_id uuid,
  p_expected_version bigint,
  p_actor_user_id uuid,
  p_weapon_id text,
  p_target_stat_block jsonb,
  p_attack_result jsonb
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_session public.game_sessions%rowtype;
  v_attacker public.game_combatants%rowtype;
  v_target public.game_combatants%rowtype;
  v_member public.campaign_members%rowtype;
  v_resources jsonb;
  v_version bigint;
  v_sequence bigint;
  v_turn_key text;
  v_attacks_used integer;
  v_attacks_per_action integer;
  v_expected_weapon text;
  v_entry jsonb;
  v_slot integer;
  v_count integer;
  v_action_used boolean;
begin
  if p_session_id is null or p_attacker_id is null or p_target_id is null
     or p_actor_user_id is null or p_expected_version is null or p_expected_version < 0
     or p_attacker_id = p_target_id or p_weapon_id is null or length(p_weapon_id) < 1 or length(p_weapon_id) > 80
     or jsonb_typeof(p_target_stat_block) is distinct from 'object'
     or jsonb_typeof(p_attack_result) is distinct from 'object' then
    raise exception 'invalid weapon attack command' using errcode='22023';
  end if;
  select * into v_session from public.game_sessions where id=p_session_id for update;
  if not found then raise exception 'game session not found' using errcode='P0002'; end if;
  if v_session.status <> 'active' or v_session.mode <> 'combat' then
    raise exception 'session is not in active combat' using errcode='55000';
  end if;
  if v_session.state_version <> p_expected_version then
    raise exception 'game session version conflict' using errcode='40001';
  end if;
  if v_session.active_combatant_id <> p_attacker_id then
    raise exception 'attacker does not own active turn' using errcode='42501';
  end if;
  select * into v_member from public.campaign_members
    where campaign_id=v_session.campaign_id and user_id=p_actor_user_id;
  if not found then raise exception 'campaign membership required' using errcode='42501'; end if;
  select * into v_attacker from public.game_combatants
    where id=p_attacker_id and session_id=p_session_id for update;
  if not found then raise exception 'attacker not found' using errcode='P0002'; end if;
  select * into v_target from public.game_combatants
    where id=p_target_id and session_id=p_session_id for update;
  if not found then raise exception 'target not found in session' using errcode='P0002'; end if;
  if v_member.role <> 'master' and
     (v_attacker.entity_type <> 'player' or v_member.character_id is null
       or v_member.character_id <> v_attacker.character_id) then
    raise exception 'only active player or master may attack' using errcode='42501';
  end if;
  if v_attacker.entity_type <> 'player' and v_member.role <> 'master' then
    raise exception 'only master may control non-player combatants' using errcode='42501';
  end if;

  v_attacks_per_action := coalesce((v_attacker.stat_block #>> '{attackProfile,attacksPerAction}')::integer,1);
  if v_attacks_per_action < 1 or v_attacks_per_action > 8 then
    raise exception 'invalid persisted attack profile' using errcode='22023';
  end if;
  if jsonb_typeof(v_attacker.stat_block #> '{attackProfile,multiattack}') = 'array' then
    if exists (
      select 1 from jsonb_array_elements(v_attacker.stat_block #> '{attackProfile,multiattack}') e
      where coalesce(e->>'weaponId','') = ''
         or coalesce(e->>'count','') !~ '^[1-8]$'
    ) or (
      select coalesce(sum((e->>'count')::integer),0)
      from jsonb_array_elements(v_attacker.stat_block #> '{attackProfile,multiattack}') e
    ) <> v_attacks_per_action then
      raise exception 'invalid persisted multiattack sequence' using errcode='22023';
    end if;
  end if;
  v_turn_key := coalesce(v_session.current_round,1)::text || ':' ||
    coalesce(v_session.current_turn_index,0)::text || ':' || p_attacker_id::text;
  v_resources := coalesce(v_attacker.resources,'{}'::jsonb);
  if v_resources->>'attack_turn_key' = v_turn_key then
    v_attacks_used := coalesce((v_resources->>'attacks_used')::integer,0);
  else
    v_attacks_used := 0;
  end if;
  if v_attacks_used < 0 or v_attacks_used >= v_attacks_per_action then
    raise exception 'all attacks in action already used' using errcode='55000';
  end if;
  if coalesce(v_resources->>'action_used','false') = 'true' then
    raise exception 'action already used' using errcode='55000';
  end if;

  if not exists (
    select 1 from jsonb_array_elements(coalesce(v_attacker.stat_block->'weapons','[]'::jsonb)) w
    where w->>'id' = p_weapon_id
  ) then
    raise exception 'weapon is not in persisted attacker profile' using errcode='22023';
  end if;

  -- Multiattack is a master-authored ordered routine. Each slot can only use its declared weapon.
  if jsonb_typeof(v_attacker.stat_block #> '{attackProfile,multiattack}') = 'array' then
    v_slot := v_attacks_used;
    for v_entry in select value from jsonb_array_elements(v_attacker.stat_block #> '{attackProfile,multiattack}') loop
      v_count := coalesce((v_entry->>'count')::integer,0);
      if v_slot < v_count then
        v_expected_weapon := v_entry->>'weaponId';
        exit;
      end if;
      v_slot := v_slot - v_count;
    end loop;
    if v_expected_weapon is null or v_expected_weapon <> p_weapon_id then
      raise exception 'weapon does not match next multiattack slot' using errcode='22023';
    end if;
  end if;

  if coalesce((p_target_stat_block->>'hitPoints')::integer,-1) < 0
     or coalesce((p_target_stat_block->>'hitPoints')::integer,-1) > coalesce((p_target_stat_block->>'maxHitPoints')::integer,-1)
     or coalesce((p_target_stat_block->>'temporaryHitPoints')::integer,-1) < 0 then
    raise exception 'invalid resolved target hit points' using errcode='22023';
  end if;

  v_attacks_used := v_attacks_used + 1;
  v_action_used := v_attacks_used >= v_attacks_per_action;
  v_resources := jsonb_set(v_resources,'{attack_turn_key}',to_jsonb(v_turn_key),true);
  v_resources := jsonb_set(v_resources,'{attacks_used}',to_jsonb(v_attacks_used),true);
  v_resources := jsonb_set(v_resources,'{action_used}',to_jsonb(v_action_used),true);
  update public.game_combatants set resources=v_resources, updated_at=now() where id=p_attacker_id;
  update public.game_combatants set stat_block=p_target_stat_block, updated_at=now() where id=p_target_id;
  v_version := v_session.state_version + 1;
  select coalesce(max(sequence),0)+1 into v_sequence from public.game_events where session_id=p_session_id;
  update public.game_sessions set state_version=v_version, updated_at=now() where id=p_session_id;
  insert into public.game_events(session_id,sequence,state_version,actor_user_id,event_type,payload)
  values(p_session_id,v_sequence,v_version,p_actor_user_id,'weapon_attack_resolved',
    p_attack_result || jsonb_build_object('attack_number',v_attacks_used,'attacks_per_action',v_attacks_per_action));
  return jsonb_build_object('attacker_id',p_attacker_id,'target_id',p_target_id,
    'state_version',v_version,'sequence',v_sequence,
    'target_hit_points',(p_target_stat_block->>'hitPoints')::integer,
    'target_temporary_hit_points',(p_target_stat_block->>'temporaryHitPoints')::integer,
    'attacks_used',v_attacks_used,'attacks_per_action',v_attacks_per_action,
    'action_used',v_action_used);
end;
$$;

revoke all on function public.resolve_game_weapon_attack_sequence_atomic(uuid,uuid,uuid,bigint,uuid,text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.resolve_game_weapon_attack_sequence_atomic(uuid,uuid,uuid,bigint,uuid,text,jsonb,jsonb) to service_role;

create or replace function public.resolve_game_weapon_attack_v2_atomic(
  p_session_id uuid,
  p_attacker_id uuid,
  p_target_id uuid,
  p_expected_version bigint,
  p_actor_user_id uuid,
  p_weapon_id text,
  p_attack_kind text,
  p_target_stat_block jsonb,
  p_attack_result jsonb
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_session public.game_sessions%rowtype;
  v_attacker public.game_combatants%rowtype;
  v_target public.game_combatants%rowtype;
  v_member public.campaign_members%rowtype;
  v_resources jsonb;
  v_ammunition jsonb;
  v_weapon jsonb;
  v_version bigint;
  v_sequence bigint;
  v_turn_key text;
  v_attacks_used integer;
  v_attacks_per_action integer;
  v_expected_weapon text;
  v_entry jsonb;
  v_slot integer;
  v_count integer;
  v_action_used boolean;
  v_ammo_type text;
  v_ammo_count integer;
  v_loading_ids jsonb;
  v_loading_turn_key text;
  v_bonus_used boolean;
begin
  if p_session_id is null or p_attacker_id is null or p_target_id is null
     or p_actor_user_id is null or p_expected_version is null or p_expected_version < 0
     or coalesce(p_weapon_id,'') = '' or coalesce(p_attack_kind,'') not in ('attack','offhand')
     or jsonb_typeof(p_target_stat_block) is distinct from 'object'
     or jsonb_typeof(p_attack_result) is distinct from 'object' then
    raise exception 'invalid weapon attack command' using errcode='22023';
  end if;
  select * into v_session from public.game_sessions where id=p_session_id for update;
  if not found then raise exception 'game session not found' using errcode='P0002'; end if;
  if v_session.status <> 'active' or v_session.mode <> 'combat' then
    raise exception 'session is not in active combat' using errcode='55000';
  end if;
  if v_session.state_version <> p_expected_version then raise exception 'version conflict' using errcode='40001'; end if;
  if v_session.active_combatant_id <> p_attacker_id then raise exception 'attacker does not own active turn' using errcode='42501'; end if;
  select * into v_member from public.campaign_members where campaign_id=v_session.campaign_id and user_id=p_actor_user_id;
  if not found then raise exception 'campaign membership required' using errcode='42501'; end if;
  select * into v_attacker from public.game_combatants where id=p_attacker_id and session_id=p_session_id for update;
  if not found then raise exception 'attacker not found' using errcode='P0002'; end if;
  select * into v_target from public.game_combatants where id=p_target_id and session_id=p_session_id for update;
  if not found then raise exception 'target not found' using errcode='P0002'; end if;
  if v_member.role <> 'master' and (v_attacker.entity_type <> 'player' or v_member.character_id is null or v_member.character_id <> v_attacker.character_id) then
    raise exception 'only active player or master may attack' using errcode='42501';
  end if;
  if v_attacker.entity_type <> 'player' and v_member.role <> 'master' then raise exception 'only master may control non-player combatants' using errcode='42501'; end if;

  select w into v_weapon from jsonb_array_elements(coalesce(v_attacker.stat_block->'weapons','[]'::jsonb)) w where w->>'id'=p_weapon_id limit 1;
  if v_weapon is null then raise exception 'weapon is not in persisted attacker profile' using errcode='22023'; end if;

  v_attacks_per_action := coalesce((v_attacker.stat_block #>> '{attackProfile,attacksPerAction}')::integer,1);
  if v_attacks_per_action < 1 or v_attacks_per_action > 8 then raise exception 'invalid persisted attack profile' using errcode='22023'; end if;
  if jsonb_typeof(v_attacker.stat_block #> '{attackProfile,multiattack}')='array' then
    if exists (select 1 from jsonb_array_elements(v_attacker.stat_block #> '{attackProfile,multiattack}') e
      where coalesce(e->>'weaponId','')='' or coalesce(e->>'count','') !~ '^[1-8]$')
      or (select coalesce(sum((e->>'count')::integer),0) from jsonb_array_elements(v_attacker.stat_block #> '{attackProfile,multiattack}') e)<>v_attacks_per_action then
      raise exception 'invalid persisted multiattack sequence' using errcode='22023';
    end if;
  end if;
  v_turn_key := coalesce(v_session.current_round,1)::text || ':' || coalesce(v_session.current_turn_index,0)::text || ':' || p_attacker_id::text;
  v_resources := coalesce(v_attacker.resources,'{}'::jsonb);
  if v_resources->>'attack_turn_key'=v_turn_key then v_attacks_used:=coalesce((v_resources->>'attacks_used')::integer,0); else v_attacks_used:=0; end if;
  if v_attacks_used<0 or v_attacks_used>v_attacks_per_action then raise exception 'invalid persisted attack counter' using errcode='22023'; end if;
  v_action_used := coalesce(v_resources->>'action_used','false')='true';
  v_bonus_used := coalesce(v_resources->>'bonus_action_used','false')='true';

  if p_attack_kind='attack' then
    if v_action_used or v_attacks_used >= v_attacks_per_action then raise exception 'attack action already used' using errcode='55000'; end if;
    if coalesce(v_weapon->>'hand','main')='off' then raise exception 'off-hand weapon requires bonus action' using errcode='22023'; end if;
    if jsonb_typeof(v_attacker.stat_block #> '{attackProfile,multiattack}')='array' then
      v_slot:=v_attacks_used;
      for v_entry in select value from jsonb_array_elements(v_attacker.stat_block #> '{attackProfile,multiattack}') loop
        v_count:=coalesce((v_entry->>'count')::integer,0);
        if v_slot < v_count then v_expected_weapon:=v_entry->>'weaponId'; exit; end if;
        v_slot:=v_slot-v_count;
      end loop;
      if v_expected_weapon is null or v_expected_weapon<>p_weapon_id then raise exception 'weapon does not match next attack slot' using errcode='22023'; end if;
    end if;
  else
    if v_bonus_used then raise exception 'bonus action already used' using errcode='55000'; end if;
    if v_attacks_used < 1 or v_resources->>'attack_turn_key' is distinct from v_turn_key then raise exception 'main-hand attack required before off-hand attack' using errcode='55000'; end if;
    if v_resources->>'qualifying_attack_turn_key' is distinct from v_turn_key then raise exception 'main-hand light melee attack required before off-hand attack' using errcode='55000'; end if;
    if coalesce(v_weapon->>'hand','main')<>'off'
       or coalesce((v_weapon->>'light')::boolean,false) is not true
       or coalesce(v_weapon->>'weaponType',case when coalesce((v_weapon->>'rangeFeet')::integer,5)>coalesce((v_weapon->>'reachFeet')::integer,5) then 'ranged' else 'melee' end)<>'melee' then
      raise exception 'off-hand attack requires an equipped light melee weapon' using errcode='22023';
    end if;
  end if;

  -- Ranged ammunition is deducted once per attack. Counts live in canonical combatant resources.
  v_ammo_type:=nullif(v_weapon->>'ammunitionType','');
  if v_ammo_type is not null then
    v_ammunition:=coalesce(v_resources->'ammunition','{}'::jsonb);
    if jsonb_typeof(v_ammunition)<>'object' or coalesce(v_ammunition->>v_ammo_type,'') !~ '^[0-9]+$' then
      raise exception 'ammunition unavailable' using errcode='55000';
    end if;
    v_ammo_count:=(v_ammunition->>v_ammo_type)::integer;
    if v_ammo_count<1 then raise exception 'ammunition unavailable' using errcode='55000'; end if;
    v_ammunition:=jsonb_set(v_ammunition,array[v_ammo_type],to_jsonb(v_ammo_count-1),true);
    v_resources:=jsonb_set(v_resources,'{ammunition}',v_ammunition,true);
  end if;

  -- Loading permits only one attack with this weapon during a creature's turn.
  if coalesce((v_weapon->>'loading')::boolean,false) then
    v_loading_turn_key:=v_resources->>'loading_turn_key';
    v_loading_ids:=case when v_loading_turn_key=v_turn_key then coalesce(v_resources->'loading_weapon_ids','[]'::jsonb) else '[]'::jsonb end;
    if jsonb_typeof(v_loading_ids)<>'array' then v_loading_ids:='[]'::jsonb; end if;
    if v_loading_ids ? p_weapon_id then raise exception 'loading weapon already fired this turn' using errcode='55000'; end if;
    v_loading_ids:=v_loading_ids || jsonb_build_array(p_weapon_id);
    v_resources:=jsonb_set(v_resources,'{loading_turn_key}',to_jsonb(v_turn_key),true);
    v_resources:=jsonb_set(v_resources,'{loading_weapon_ids}',v_loading_ids,true);
  end if;

  if p_attack_kind='attack' then
    v_attacks_used:=v_attacks_used+1;
    v_action_used:=v_attacks_used>=v_attacks_per_action;
    v_resources:=jsonb_set(v_resources,'{attack_turn_key}',to_jsonb(v_turn_key),true);
    v_resources:=jsonb_set(v_resources,'{attacks_used}',to_jsonb(v_attacks_used),true);
    v_resources:=jsonb_set(v_resources,'{action_used}',to_jsonb(v_action_used),true);
    v_resources:=jsonb_set(v_resources,'{last_attack_weapon_id}',to_jsonb(p_weapon_id),true);
    v_resources:=jsonb_set(v_resources,'{last_attack_hand}',to_jsonb(coalesce(v_weapon->>'hand','main')),true);
    if coalesce(v_weapon->>'hand','main')='main' and coalesce((v_weapon->>'light')::boolean,false) is true
       and coalesce(v_weapon->>'weaponType',case when coalesce((v_weapon->>'rangeFeet')::integer,5)>coalesce((v_weapon->>'reachFeet')::integer,5) then 'ranged' else 'melee' end)='melee' then
      v_resources:=jsonb_set(v_resources,'{qualifying_attack_turn_key}',to_jsonb(v_turn_key),true);
    end if;
  else
    v_resources:=jsonb_set(v_resources,'{bonus_action_used}','true'::jsonb,true);
  end if;

  if coalesce((p_target_stat_block->>'hitPoints')::integer,-1)<0
     or coalesce((p_target_stat_block->>'hitPoints')::integer,-1)>coalesce((p_target_stat_block->>'maxHitPoints')::integer,-1)
     or coalesce((p_target_stat_block->>'temporaryHitPoints')::integer,-1)<0 then
    raise exception 'invalid resolved target hit points' using errcode='22023';
  end if;
  update public.game_combatants set resources=v_resources,updated_at=now() where id=p_attacker_id;
  update public.game_combatants set stat_block=p_target_stat_block,updated_at=now() where id=p_target_id;
  v_version:=v_session.state_version+1;
  select coalesce(max(sequence),0)+1 into v_sequence from public.game_events where session_id=p_session_id;
  update public.game_sessions set state_version=v_version,updated_at=now() where id=p_session_id;
  insert into public.game_events(session_id,sequence,state_version,actor_user_id,event_type,payload)
  values(p_session_id,v_sequence,v_version,p_actor_user_id,'weapon_attack_resolved',
    p_attack_result || jsonb_build_object('attack_kind',p_attack_kind,'attacks_used',v_attacks_used,'attacks_per_action',v_attacks_per_action,'bonus_action_used',case when p_attack_kind='offhand' then true else v_bonus_used end));
  return jsonb_build_object('attacker_id',p_attacker_id,'target_id',p_target_id,'state_version',v_version,'sequence',v_sequence,
    'target_hit_points',(p_target_stat_block->>'hitPoints')::integer,'target_temporary_hit_points',(p_target_stat_block->>'temporaryHitPoints')::integer,
    'attacks_used',v_attacks_used,'attacks_per_action',v_attacks_per_action,'action_used',case when p_attack_kind='attack' then v_action_used else v_action_used end,
    'bonus_action_used',case when p_attack_kind='offhand' then true else v_bonus_used end,
    'ammunition',coalesce(v_resources->'ammunition','{}'::jsonb));
end;
$$;

revoke all on function public.resolve_game_weapon_attack_v2_atomic(uuid,uuid,uuid,bigint,uuid,text,text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.resolve_game_weapon_attack_v2_atomic(uuid,uuid,uuid,bigint,uuid,text,text,jsonb,jsonb) to service_role;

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
alter table public.description_pool enable row level security;;
