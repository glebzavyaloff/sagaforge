-- SagaForge 014: persistent tabletop game sessions.
-- The generator tables remain unchanged; gameplay state lives in separate tables.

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
