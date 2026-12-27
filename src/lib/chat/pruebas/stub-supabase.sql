-- El Supabase de mentira para probar los permisos del chat en memoria (PGlite). NO es una migración: nunca se aplica.
-- Lleva solo lo que la 441 da por hecho, con los mismos permisos por defecto que Supabase, que son los que muerden:
-- allí todo lo nuevo de «public» nace con permiso para anon y authenticated.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;

create schema auth;
create schema realtime;
create function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb) $$;
create function auth.uid() returns uuid language sql stable as $$ select nullif(auth.jwt() ->> 'sub', '')::uuid $$;
grant usage on schema auth, public, realtime to anon, authenticated, service_role;
grant execute on all functions in schema auth to anon, authenticated, service_role;

alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;

-- Perfiles: lo que usa el chat. left_at es una FECHA (migración 205). Lectura amplia, como en la 099.
create table public.profiles (
  id        uuid primary key,
  full_name text,
  role      text not null default 'sales',
  left_at   date
);
alter table public.profiles enable row level security;
revoke all on public.profiles from anon;
create policy "profiles select" on public.profiles for select to authenticated using (true);

-- Como en supabase/roles.sql y la 099.
create function public.current_user_role() returns text language sql stable security definer set search_path = public as $$
  select role from public.profiles where id = auth.uid() $$;
create function public.is_admin() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.current_user_role() = 'admin', false) $$;

-- El chat de hoy, como lo dejan la 184 y la 318.
create publication supabase_realtime;
create table public.chat_messages (
  id          uuid primary key default gen_random_uuid(),
  from_user   uuid not null references public.profiles(id) on delete cascade,
  to_user     uuid not null references public.profiles(id) on delete cascade,
  body        text not null,
  created_at  timestamptz not null default now(),
  read_at     timestamptz,
  constraint chat_messages_body_len check (char_length(btrim(body)) between 1 and 2000),
  constraint chat_messages_not_self check (from_user <> to_user)
);
alter table public.chat_messages enable row level security;
revoke all on public.chat_messages from public, anon, authenticated;
grant select, insert on public.chat_messages to authenticated;
grant update (read_at) on public.chat_messages to authenticated;
create policy "chat select own" on public.chat_messages for select to authenticated
  using (from_user = (select auth.uid()) or to_user = (select auth.uid()));
create policy "chat insert as self" on public.chat_messages for insert to authenticated
  with check (from_user = (select auth.uid()));
create policy "chat mark read" on public.chat_messages for update to authenticated
  using (to_user = (select auth.uid())) with check (to_user = (select auth.uid()));
alter publication supabase_realtime add table public.chat_messages;

-- La campana, como la dejan la 001, la 080 y la 318 (lo que importa aquí: cada quien lee y marca lo suyo; sin política de
-- borrado). El chat de siempre deja en ella una fila kind «chat» con quién escribe y un recorte del texto.
create table public.notifications (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles(id) on delete cascade,
  delivery_id uuid,
  order_no    bigint,
  kind        text not null,
  message     text not null,
  read        boolean not null default false,
  created_at  timestamptz not null default now(),
  message_es  text,
  link        text
);
create function public.notif_puede_avisar_a_otros() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select p.role in ('admin', 'manager', 'driver') from public.profiles p where p.id = auth.uid()), false) $$;
alter table public.notifications enable row level security;
grant select, insert, update, delete on public.notifications to authenticated;
grant all on public.notifications to service_role;
create policy "notif read own" on public.notifications for select to authenticated using ((user_id = (select auth.uid())));
create policy "notif update own" on public.notifications for update to authenticated
  using ((user_id = (select auth.uid()))) with check ((user_id = (select auth.uid())));
create policy "notif insert (propia o de quien avisa)" on public.notifications for insert to authenticated
  with check (user_id = (select auth.uid()) or (select public.notif_puede_avisar_a_otros()));
alter publication supabase_realtime add table public.notifications;

-- Tiempo real: la tabla cuya política decide quién abre un tema privado, y el tema que se está pidiendo.
create table realtime.messages (id bigserial primary key, topic text, extension text, payload jsonb);
alter table realtime.messages enable row level security;
grant select, insert on realtime.messages to authenticated;
grant usage on all sequences in schema realtime to authenticated;
create function realtime.topic() returns text language sql stable as $$
  select nullif(current_setting('realtime.topic', true), '') $$;

-- El almacén (lo mínimo para la 443): el servicio no está, solo la tabla cuya política decide quién sube y quién lee. Los
-- permisos de tabla son TODOS, como en Supabase: lo que no se puede, lo cierra la RLS y no un permiso que falte aquí.
create schema storage;
create table storage.buckets (
  id text primary key, name text not null unique, public boolean default false, file_size_limit bigint, allowed_mime_types text[]
);
create table storage.objects (
  id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id), name text,
  owner uuid, owner_id text, metadata jsonb, created_at timestamptz default now(), unique (bucket_id, name)
);
alter table storage.buckets enable row level security;
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$
  select (string_to_array(name, '/'))[1:cardinality(string_to_array(name, '/')) - 1] $$;
grant usage on schema storage to anon, authenticated, service_role;
grant all on storage.buckets, storage.objects to anon, authenticated, service_role;
-- Otro cubo con su política, como los demás del hub: la 443 no puede abrirlo ni cerrarlo.
insert into storage.buckets (id, name) values ('otro-cubo', 'otro-cubo');
create policy "otro cubo: cada quien lo suyo" on storage.objects for select to authenticated
  using (bucket_id = 'otro-cubo' and owner_id = (select auth.uid())::text);

-- El registro de migraciones del repo (102).
create table public.schema_migrations (name text primary key, checksum text, applied_at timestamptz default now());
revoke all on public.schema_migrations from anon, authenticated;
