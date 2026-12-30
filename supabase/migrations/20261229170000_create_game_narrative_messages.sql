create table public.game_narrative_messages (
  id bigint generated always as identity primary key,

  session_id uuid not null
    references public.game_sessions(id)
    on delete cascade,

  user_id uuid
    references public.profiles(id)
    on delete set null,

  role text not null
    check (role in ('user', 'assistant')),

  content text not null
    check (length(btrim(content)) between 1 and 12000),

  created_at timestamptz not null default now(),

  constraint game_narrative_messages_author_check
    check (
      (role = 'user' and user_id is not null)
      or
      (role = 'assistant' and user_id is null)
    )
);

create index idx_game_narrative_messages_session_id
  on public.game_narrative_messages (session_id, id);

alter table public.game_narrative_messages
  enable row level security;

revoke all on table public.game_narrative_messages
  from public, anon, authenticated;

grant select, insert
  on table public.game_narrative_messages
  to service_role;

revoke all on sequence
  public.game_narrative_messages_id_seq
  from public, anon, authenticated;

grant usage, select on sequence
  public.game_narrative_messages_id_seq
  to service_role;
