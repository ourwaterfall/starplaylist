-- Community preset library (run once in the Supabase SQL editor). Also turn on
-- Authentication > Sign In / Providers > "Allow anonymous sign-ins".
create table if not exists public.community_presets (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null default auth.uid(),
  style text not null check (char_length(style) between 1 and 64),
  name text not null check (char_length(name) between 1 and 80),
  note text not null default '' check (char_length(note) <= 280),
  author text not null default '' check (char_length(author) <= 60),
  source_id text not null default '' check (char_length(source_id) <= 128),
  config jsonb not null check (pg_column_size(config) < 200000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner, source_id)
);

create index if not exists community_presets_style_idx
  on public.community_presets (style, updated_at desc);

alter table public.community_presets enable row level security;

drop policy if exists "anyone can read" on public.community_presets;
create policy "anyone can read" on public.community_presets
  for select to anon, authenticated using (true);

drop policy if exists "add your own" on public.community_presets;
create policy "add your own" on public.community_presets
  for insert to authenticated with check (owner = auth.uid());

drop policy if exists "edit your own" on public.community_presets;
create policy "edit your own" on public.community_presets
  for update to authenticated using (owner = auth.uid()) with check (owner = auth.uid());

drop policy if exists "remove your own" on public.community_presets;
create policy "remove your own" on public.community_presets
  for delete to authenticated using (owner = auth.uid());

grant select on public.community_presets to anon, authenticated;
grant insert, update, delete on public.community_presets to authenticated;
