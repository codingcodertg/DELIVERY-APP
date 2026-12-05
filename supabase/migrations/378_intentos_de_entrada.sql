-- 378: Security — intentos fallidos de entrar y bloqueo del dispositivo (D-1269, 2026-12-05).
--
-- Roberto, 3 dic: Brian intentó entrar una y otra vez con la contraseña mal. «Si alguien intenta entrar muchas veces y
-- no se acuerda de la contraseña, quizá deberíamos bloquear el dispositivo, tipo "contacta a un admin"».
--
-- Qué hace: el login deja de ir del navegador directo a Supabase Auth y pasa por /api/auth/sign-in, que antes de probar
-- la contraseña pregunta aquí y después anota el resultado. Tras 5 intentos fallidos en 15 minutos desde el MISMO
-- dispositivo (la cookie rtg_device de D-811; sin cookie, la IP), ese dispositivo queda bloqueado para entrar hasta que
-- un admin lo desbloquee con un botón en Central Hub Monitoring. Cada intento fallido, el bloqueo y el desbloqueo dejan
-- línea en security_events.
--
-- Un admin NUNCA queda bloqueado para siempre: sus fallos cuentan, pero en vez de bloqueo tiene una espera (el mismo
-- límite, 5 en 15 minutos, por cuenta y dispositivo); y entra aunque el dispositivo esté bloqueado. Quién es admin lo
-- decide esta función mirando la base, no lo que mande el navegador.
--
-- Las dos funciones del login solo las puede llamar la llave de servicio (la ruta del servidor): con la llave anónima
-- nadie puede bloquear dispositivos ajenos ni leer quién es admin. Desbloquear es de un admin con sesión.
--
-- Sin begin/commit propios. Para deshacer: drop function public.security_login_gate(text, text, text, integer, integer);
-- drop function public.security_login_record(text, text, text, boolean, text, integer, integer);
-- drop function public.security_login_unblock(bigint); drop table public.security_login_blocks, public.security_login_attempts;
-- borrar la fila del registro.

-- ---------------------------------------------------------------------------
-- 1. Las tablas
-- ---------------------------------------------------------------------------
-- device_key = el id del dispositivo, o 'ip:<ip>' cuando la petición no trajo id. Sin llave foránea a security_devices:
-- esas filas nacen DESPUÉS de entrar, y aquí se anota justo lo de antes.
create table if not exists public.security_login_attempts (
  id          bigint generated always as identity primary key,
  device_key  text not null,
  device_id   text,
  ip          text,
  identifier  text,
  user_id     uuid references auth.users(id) on delete set null,
  ok          boolean not null,
  user_agent  text,
  at          timestamptz not null default now()
);
create index if not exists login_attempts_key_at_idx on public.security_login_attempts (device_key, at desc);
create index if not exists login_attempts_at_idx on public.security_login_attempts (at);

create table if not exists public.security_login_blocks (
  id            bigint generated always as identity primary key,
  device_key    text not null,
  device_id     text,
  ip            text,
  -- La última cuenta que se intentó (lo que se escribió, en minúsculas) y su perfil si existe.
  identifier    text,
  user_id       uuid references auth.users(id) on delete set null,
  attempts      integer not null default 0,
  user_agent    text,
  blocked_at    timestamptz not null default now(),
  unblocked_at  timestamptz,
  unblocked_by  uuid references auth.users(id) on delete set null
);
-- Un solo bloqueo ABIERTO por dispositivo.
create unique index if not exists login_blocks_open_uidx on public.security_login_blocks (device_key) where unblocked_at is null;
create index if not exists login_blocks_at_idx on public.security_login_blocks (blocked_at desc);

alter table public.security_login_attempts enable row level security;
alter table public.security_login_blocks   enable row level security;
drop policy if exists login_attempts_admin on public.security_login_attempts;
create policy login_attempts_admin on public.security_login_attempts for select to authenticated using (public.security_is_admin());
drop policy if exists login_blocks_admin on public.security_login_blocks;
create policy login_blocks_admin on public.security_login_blocks for select to authenticated using (public.security_is_admin());
revoke all on public.security_login_attempts, public.security_login_blocks from anon;
grant select on public.security_login_attempts, public.security_login_blocks to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Antes de probar la contraseña: ¿puede intentarlo?
-- ---------------------------------------------------------------------------
-- Devuelve { blocked, admin, retry_after } (retry_after en segundos, solo para la espera de un admin). Los fallos que
-- cuentan son los de la ventana posteriores al último acierto y al último desbloqueo de ese dispositivo.
create or replace function public.security_login_gate(p_device_key text, p_ip text, p_identifier text, p_max integer default 5, p_window_seconds integer default 900)
  returns jsonb language plpgsql security definer set search_path = public, auth, pg_temp as $$
declare
  v_ident  text := lower(left(coalesce(p_identifier, ''), 200));
  v_user   uuid;
  v_admin  boolean := false;
  v_desde  timestamptz;
  v_fallos integer;
  v_viejo  timestamptz;
begin
  if p_device_key is null or length(p_device_key) = 0 then return jsonb_build_object('blocked', false, 'admin', false); end if;
  select u.id into v_user from auth.users u where lower(u.email) = v_ident limit 1;
  if v_user is not null then
    select coalesce(pr.role::text = 'admin', false) into v_admin from public.profiles pr where pr.id = v_user;
  end if;
  v_admin := coalesce(v_admin, false);
  if v_admin then
    v_desde := greatest(
      now() - make_interval(secs => p_window_seconds),
      coalesce((select max(a.at) from public.security_login_attempts a where a.device_key = p_device_key and a.user_id = v_user and a.ok), '-infinity'::timestamptz),
      coalesce((select max(b.unblocked_at) from public.security_login_blocks b where b.device_key = p_device_key), '-infinity'::timestamptz));
    select count(*), min(a.at) into v_fallos, v_viejo from public.security_login_attempts a
     where a.device_key = p_device_key and a.user_id = v_user and not a.ok and a.at > v_desde;
    if v_fallos >= p_max then
      return jsonb_build_object('blocked', false, 'admin', true,
        'retry_after', greatest(1, ceil(extract(epoch from (v_viejo + make_interval(secs => p_window_seconds) - now())))::integer));
    end if;
    return jsonb_build_object('blocked', false, 'admin', true);
  end if;
  return jsonb_build_object('blocked', exists (select 1 from public.security_login_blocks b where b.device_key = p_device_key and b.unblocked_at is null), 'admin', false);
end $$;
revoke execute on function public.security_login_gate(text, text, text, integer, integer) from public, anon, authenticated;
grant  execute on function public.security_login_gate(text, text, text, integer, integer) to service_role;

-- ---------------------------------------------------------------------------
-- 3. Después: anotar el resultado y, si toca, bloquear
-- ---------------------------------------------------------------------------
-- Solo se llama con un resultado REAL de Supabase (contraseña buena o mala), nunca con un fallo de red o un 429.
-- Devuelve { blocked, remaining }.
create or replace function public.security_login_record(p_device_key text, p_ip text, p_identifier text, p_ok boolean, p_user_agent text, p_max integer default 5, p_window_seconds integer default 900)
  returns jsonb language plpgsql security definer set search_path = public, auth, pg_temp as $$
declare
  v_ident   text := lower(left(coalesce(p_identifier, ''), 200));
  v_device  text := case when p_device_key like 'ip:%' then null else left(p_device_key, 64) end;
  v_ip      text := left(coalesce(p_ip, ''), 64);
  v_ua      text := left(coalesce(p_user_agent, ''), 400);
  v_user    uuid;
  v_admin   boolean := false;
  v_desde   timestamptz;
  v_fallos  integer;
  v_donde   text;
begin
  if p_device_key is null or length(p_device_key) = 0 then return jsonb_build_object('blocked', false); end if;
  select u.id into v_user from auth.users u where lower(u.email) = v_ident limit 1;
  if v_user is not null then
    select coalesce(pr.role::text = 'admin', false) into v_admin from public.profiles pr where pr.id = v_user;
  end if;
  v_admin := coalesce(v_admin, false);

  insert into public.security_login_attempts (device_key, device_id, ip, identifier, user_id, ok, user_agent)
    values (left(p_device_key, 80), v_device, nullif(v_ip, ''), nullif(v_ident, ''), v_user, coalesce(p_ok, false), nullif(v_ua, ''));
  -- Limpieza: lo de más de 30 días sobra.
  delete from public.security_login_attempts where at < now() - interval '30 days';

  if coalesce(p_ok, false) then return jsonb_build_object('blocked', false); end if;

  v_donde := coalesce('device ' || v_device, 'no device id') || coalesce(' · IP ' || nullif(v_ip, ''), '');
  insert into public.security_events (actor_id, target_id, target_name, kind, detail)
    values (null, v_user, nullif(v_ident, ''), 'login_failed', v_donde);

  -- Lo que cuenta: fallos del dispositivo en la ventana, después del último acierto y del último desbloqueo.
  v_desde := greatest(
    now() - make_interval(secs => p_window_seconds),
    coalesce((select max(a.at) from public.security_login_attempts a where a.device_key = p_device_key and a.ok), '-infinity'::timestamptz),
    coalesce((select max(b.unblocked_at) from public.security_login_blocks b where b.device_key = p_device_key), '-infinity'::timestamptz));
  select count(*) into v_fallos from public.security_login_attempts a where a.device_key = p_device_key and not a.ok and a.at > v_desde;

  if v_admin then
    -- Un admin no bloquea el dispositivo: le toca la espera de security_login_gate.
    return jsonb_build_object('blocked', false, 'remaining', greatest(0, p_max - v_fallos));
  end if;

  if v_fallos >= p_max then
    if not exists (select 1 from public.security_login_blocks b where b.device_key = p_device_key and b.unblocked_at is null) then
      insert into public.security_login_blocks (device_key, device_id, ip, identifier, user_id, attempts, user_agent)
        values (left(p_device_key, 80), v_device, nullif(v_ip, ''), nullif(v_ident, ''), v_user, v_fallos, nullif(v_ua, ''))
        on conflict do nothing;
      insert into public.security_events (actor_id, target_id, target_name, kind, detail)
        values (null, v_user, nullif(v_ident, ''), 'login_blocked', v_fallos || ' failed attempts · ' || v_donde);
    else
      update public.security_login_blocks set attempts = v_fallos, identifier = coalesce(nullif(v_ident, ''), identifier), user_id = coalesce(v_user, user_id)
       where device_key = p_device_key and unblocked_at is null;
    end if;
    return jsonb_build_object('blocked', true, 'remaining', 0);
  end if;
  return jsonb_build_object('blocked', false, 'remaining', p_max - v_fallos);
end $$;
revoke execute on function public.security_login_record(text, text, text, boolean, text, integer, integer) from public, anon, authenticated;
grant  execute on function public.security_login_record(text, text, text, boolean, text, integer, integer) to service_role;

-- ---------------------------------------------------------------------------
-- 4. Desbloquear: un admin, desde Central Hub Monitoring
-- ---------------------------------------------------------------------------
-- Cerrar el bloqueo también pone el contador a cero (los fallos que cuentan son los posteriores al desbloqueo).
create or replace function public.security_login_unblock(p_block bigint)
  returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_fila public.security_login_blocks%rowtype;
begin
  if not public.security_is_admin() then raise exception 'only an admin can unblock a device'; end if;
  update public.security_login_blocks set unblocked_at = now(), unblocked_by = auth.uid()
   where id = p_block and unblocked_at is null
   returning * into v_fila;
  if not found then return false; end if;
  insert into public.security_events (actor_id, target_id, target_name, kind, detail)
    values (auth.uid(), v_fila.user_id, v_fila.identifier, 'login_unblocked',
            coalesce('device ' || v_fila.device_id, 'no device id') || coalesce(' · IP ' || v_fila.ip, ''));
  return true;
end $$;
revoke execute on function public.security_login_unblock(bigint) from public, anon;
grant  execute on function public.security_login_unblock(bigint) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. En tiempo real, como las otras tablas de Security (233)
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'security_login_blocks') then
    alter publication supabase_realtime add table public.security_login_blocks;
  end if;
end $$;

-- ===========================================================================
-- Autocomprobación (mira el catálogo)
-- ===========================================================================
do $chk$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'security_login_blocks' and policyname = 'login_blocks_admin') then
    raise exception '378: security_login_blocks sin la política de admin';
  end if;
  if exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
              where n.nspname = 'public' and c.relname in ('security_login_attempts', 'security_login_blocks') and not c.relrowsecurity) then
    raise exception '378: una tabla nueva quedó sin RLS';
  end if;
  if has_function_privilege('anon', 'public.security_login_record(text, text, text, boolean, text, integer, integer)', 'execute')
     or has_function_privilege('authenticated', 'public.security_login_gate(text, text, text, integer, integer)', 'execute') then
    raise exception '378: las funciones del login quedaron abiertas a anon/authenticated';
  end if;
  if not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                  where n.nspname = 'public' and p.proname = 'security_login_unblock' and p.prosecdef) then
    raise exception '378: security_login_unblock no es security definer';
  end if;
end $chk$;

-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('378_intentos_de_entrada.sql', 'aa1616a36ffbf4f41e5ab72fc566077c3e34548c08163e60bbd1fd37d6dffccf') on conflict (name) do nothing;
