-- 378: Security — intentos fallidos de entrar y bloqueo del dispositivo (D-1269, 2026-12-05).
--
-- Roberto, 3 dic: Brian intentó entrar una y otra vez con la contraseña mal. «Si alguien intenta entrar muchas veces y
-- no se acuerda de la contraseña, quizá deberíamos bloquear el dispositivo, tipo "contacta a un admin"».
--
-- Qué hace: el login pasa por /api/auth/sign-in, que pregunta aquí antes de probar la contraseña y anota después.
--   · 5 fallos en 15 min desde un dispositivo (cookie rtg_device de D-811) → ese dispositivo queda bloqueado hasta que un
--     admin lo desbloquee en Central Hub Monitoring (nunca el de un admin).
--   · 10 fallos contra una cuenta o 30 desde una IP → espera que vence sola (15, 30, 60 min… tope 4 h); durante ella solo
--     se prueba la contraseña desde un dispositivo donde esa cuenta ya entró antes.
--   · Todo bloqueo responde igual y tarda lo mismo; no se puede saber qué cuentas son admin.
-- Cada fallo, bloqueo, espera y desbloqueo deja línea en security_events.
--
-- Las funciones del login solo las puede llamar la llave de servicio (la ruta del servidor): con la llave anónima
-- nadie puede bloquear dispositivos ajenos ni leer quién es admin. Desbloquear es de un admin con sesión.
--
-- Sin begin/commit propios. Para deshacer: drop function public.security_login_gate(text, text, text, integer),
-- public.security_login_record(text, text, text, boolean, text, integer, integer, integer, integer),
-- public.security_login_counts(text, text, text, integer), public.security_login_is_admin(text), public.security_login_trusted(text, text),
-- public.security_login_unblock(bigint); drop table public.security_login_cooldowns, public.security_login_blocks, public.security_login_attempts;
-- borrar la fila del registro.

-- ---------------------------------------------------------------------------
-- 1. Las tablas
-- ---------------------------------------------------------------------------
-- Sin llave foránea a security_devices: esas filas nacen DESPUÉS de entrar, y aquí se anota justo lo de antes.
create table if not exists public.security_login_attempts (
  id          bigint generated always as identity primary key,
  device_id   text,
  ip          text,
  identifier  text,
  user_id     uuid references auth.users(id) on delete set null,
  ok          boolean not null,
  user_agent  text,
  at          timestamptz not null default now()
);
create index if not exists login_attempts_device_idx on public.security_login_attempts (device_id, at desc);
create index if not exists login_attempts_ident_idx on public.security_login_attempts (identifier, at desc);
create index if not exists login_attempts_ip_idx on public.security_login_attempts (ip, at desc);
create index if not exists login_attempts_at_idx on public.security_login_attempts (at);

-- Un bloqueo por llave: 'dev:<id>' (5 fallos), 'acct:<identificador>' (10) o 'ip:<ip>' (30).
create table if not exists public.security_login_blocks (
  id            bigint generated always as identity primary key,
  key           text not null,
  kind          text not null check (kind in ('device', 'account', 'ip')),
  device_id     text,
  ip            text,
  identifier    text,
  user_id       uuid references auth.users(id) on delete set null,
  attempts      integer not null default 0,
  user_agent    text,
  blocked_at    timestamptz not null default now(),
  unblocked_at  timestamptz,
  unblocked_by  uuid references auth.users(id) on delete set null
);
create unique index if not exists login_blocks_open_uidx on public.security_login_blocks (key) where unblocked_at is null;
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
-- 2. Esperas por cuenta e IP (diseño final tras tres revisiones de seguridad)
-- ---------------------------------------------------------------------------
-- 10 fallos contra una cuenta o 30 desde una IP abren una ESPERA que vence sola, más larga cada vez (15, 30, 60 min…
-- hasta 4 h, contando las de las últimas 24 h de esa llave). Durante la espera la contraseña solo se prueba desde un
-- dispositivo de CONFIANZA para esa cuenta (uno donde ya entró antes); desde cualquier otro, o sin id, se rechaza igual.
create table if not exists public.security_login_cooldowns (
  id          bigint generated always as identity primary key,
  key         text not null,               -- 'acct:<identificador>' o 'ip:<ip>'
  started_at  timestamptz not null default now(),
  until       timestamptz not null
);
create index if not exists login_cooldowns_key_idx on public.security_login_cooldowns (key, until desc);
alter table public.security_login_cooldowns enable row level security;
drop policy if exists login_cooldowns_admin on public.security_login_cooldowns;
create policy login_cooldowns_admin on public.security_login_cooldowns for select to authenticated using (public.security_is_admin());
revoke all on public.security_login_cooldowns from anon;
grant select on public.security_login_cooldowns to authenticated;

-- Contadores: dispositivo (desde el último acierto/desbloqueo ahí), cuenta e IP (desde el fin de su última espera).
create or replace function public.security_login_counts(p_device text, p_ip text, p_ident text, p_window_seconds integer)
  returns table (dev integer, acct integer, ip integer) language sql stable security definer set search_path = public, pg_temp as $$
  with w as (select now() - make_interval(secs => p_window_seconds) as desde)
  select
    (select count(*)::int from public.security_login_attempts a, w where p_device is not null and a.device_id = p_device and not a.ok
       and a.at > greatest(w.desde,
         coalesce((select max(b.unblocked_at) from public.security_login_blocks b where b.key = 'dev:' || p_device), '-infinity'),
         coalesce((select max(b.at) from public.security_login_attempts b where b.device_id = p_device and b.ok), '-infinity'))),
    (select count(*)::int from public.security_login_attempts a, w where coalesce(p_ident, '') <> '' and a.identifier = p_ident and not a.ok
       and a.at > greatest(w.desde, coalesce((select max(c.until) from public.security_login_cooldowns c where c.key = 'acct:' || p_ident), '-infinity'))),
    (select count(*)::int from public.security_login_attempts a, w where coalesce(p_ip, '') <> '' and a.ip = p_ip and not a.ok
       and a.at > greatest(w.desde, coalesce((select max(c.until) from public.security_login_cooldowns c where c.key = 'ip:' || p_ip), '-infinity')));
$$;
revoke execute on function public.security_login_counts(text, text, text, integer) from public, anon, authenticated;
grant  execute on function public.security_login_counts(text, text, text, integer) to service_role;

create or replace function public.security_login_is_admin(p_ident text)
  returns boolean language sql stable security definer set search_path = public, auth, pg_temp as $$
  select coalesce((select pr.role::text = 'admin' from auth.users u join public.profiles pr on pr.id = u.id where lower(u.email) = p_ident limit 1), false);
$$;
revoke execute on function public.security_login_is_admin(text) from public, anon, authenticated;
grant  execute on function public.security_login_is_admin(text) to service_role;

-- Dispositivo de confianza para esa cuenta: el servidor ya lo vio entrar bien con ella (security_device_users de la 229,
-- o un acierto anotado aquí). Sin id, o uno nunca visto, no es de confianza.
create or replace function public.security_login_trusted(p_device text, p_ident text)
  returns boolean language sql stable security definer set search_path = public, auth, pg_temp as $$
  select p_device is not null and coalesce(p_ident, '') <> '' and (
    exists (select 1 from public.security_device_users du join auth.users u on u.id = du.user_id where du.device_id = p_device and lower(u.email) = p_ident)
    or exists (select 1 from public.security_login_attempts a where a.device_id = p_device and a.identifier = p_ident and a.ok));
$$;
revoke execute on function public.security_login_trusted(text, text) from public, anon, authenticated;
grant  execute on function public.security_login_trusted(text, text) to service_role;

-- ---------------------------------------------------------------------------
-- 3. Antes de probar la contraseña
-- ---------------------------------------------------------------------------
-- Devuelve { blocked, try_anyway }. La pantalla recibe la misma respuesta (423) en todo bloqueo.
--   · dispositivo bloqueado (duro) → bloqueado; un admin no: se prueba su contraseña.
--   · cuenta o IP en espera → solo desde un dispositivo de confianza se prueba la contraseña; si no, bloqueado.
create or replace function public.security_login_gate(p_device text, p_ip text, p_identifier text, p_window_seconds integer default 900)
  returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_ident text := nullif(lower(left(coalesce(p_identifier, ''), 200)), '');
  v_dev   text := nullif(left(coalesce(p_device, ''), 64), '');
  v_ip    text := nullif(left(coalesce(p_ip, ''), 64), '');
  v_dev_bloq boolean;
  v_espera   boolean;
begin
  v_dev_bloq := v_dev is not null and exists (select 1 from public.security_login_blocks b where b.unblocked_at is null and b.key = 'dev:' || v_dev);
  v_espera := exists (select 1 from public.security_login_cooldowns c where c.until > now()
                       and c.key in ('acct:' || coalesce(v_ident, '-'), 'ip:' || coalesce(v_ip, '-')));
  if v_dev_bloq and not public.security_login_is_admin(v_ident) then
    return jsonb_build_object('blocked', true, 'try_anyway', false);
  end if;
  if v_espera then
    return jsonb_build_object('blocked', true, 'try_anyway', public.security_login_trusted(v_dev, v_ident));
  end if;
  if v_dev_bloq then  -- admin en un dispositivo bloqueado
    return jsonb_build_object('blocked', true, 'try_anyway', true);
  end if;
  return jsonb_build_object('blocked', false, 'try_anyway', false);
end $$;
revoke execute on function public.security_login_gate(text, text, text, integer) from public, anon, authenticated;
grant  execute on function public.security_login_gate(text, text, text, integer) to service_role;

-- ---------------------------------------------------------------------------
-- 4. Después: anotar el resultado; bloquear el dispositivo o abrir una espera
-- ---------------------------------------------------------------------------
create or replace function public.security_login_record(p_device text, p_ip text, p_identifier text, p_ok boolean, p_user_agent text, p_max_device integer default 5, p_max_account integer default 10, p_max_ip integer default 30, p_window_seconds integer default 900)
  returns jsonb language plpgsql security definer set search_path = public, auth, pg_temp as $$
declare
  v_ident text := nullif(lower(left(coalesce(p_identifier, ''), 200)), '');
  v_dev   text := nullif(left(coalesce(p_device, ''), 64), '');
  v_ip    text := nullif(left(coalesce(p_ip, ''), 64), '');
  v_ua    text := nullif(left(coalesce(p_user_agent, ''), 400), '');
  v_user  uuid;
  v_admin boolean;
  v_donde text;
  c record;
  k record;
  v_prev  integer;
  v_bloq  boolean := false;
begin
  select u.id into v_user from auth.users u where lower(u.email) = v_ident limit 1;
  v_admin := public.security_login_is_admin(v_ident);
  insert into public.security_login_attempts (device_id, ip, identifier, user_id, ok, user_agent)
    values (v_dev, v_ip, v_ident, v_user, coalesce(p_ok, false), v_ua);
  delete from public.security_login_attempts where at < now() - interval '30 days';
  delete from public.security_login_cooldowns where until < now() - interval '2 days';
  if coalesce(p_ok, false) then return jsonb_build_object('blocked', false); end if;

  v_donde := coalesce('device ' || v_dev, 'no device id') || coalesce(' · IP ' || v_ip, '');
  insert into public.security_events (actor_id, target_id, target_name, kind, detail) values (null, v_user, v_ident, 'login_failed', v_donde);
  select * into c from public.security_login_counts(v_dev, v_ip, v_ident, p_window_seconds);

  -- Dispositivo: bloqueo duro (nunca el de un admin).
  if v_dev is not null and not v_admin and c.dev >= p_max_device then
    v_bloq := true;
    if not exists (select 1 from public.security_login_blocks b where b.key = 'dev:' || v_dev and b.unblocked_at is null) then
      insert into public.security_login_blocks (key, kind, device_id, ip, identifier, user_id, attempts, user_agent)
        values ('dev:' || v_dev, 'device', v_dev, v_ip, v_ident, v_user, c.dev, v_ua) on conflict do nothing;
      insert into public.security_events (actor_id, target_id, target_name, kind, detail)
        values (null, v_user, v_ident, 'login_blocked', c.dev || ' failed attempts on this device · ' || v_donde);
    else
      update public.security_login_blocks set attempts = c.dev where key = 'dev:' || v_dev and unblocked_at is null;
    end if;
  end if;

  -- Cuenta e IP: espera que vence sola, 15 min × 2^(esperas de esa llave en 24 h), tope 4 h.
  for k in select * from (values ('acct:' || v_ident, c.acct, p_max_account, v_ident is not null), ('ip:' || v_ip, c.ip, p_max_ip, v_ip is not null)) as x(key, n, lim, aplica) loop
    if k.aplica and k.n >= k.lim and not exists (select 1 from public.security_login_cooldowns cd where cd.key = k.key and cd.until > now()) then
      select count(*) into v_prev from public.security_login_cooldowns cd where cd.key = k.key and cd.started_at > now() - interval '24 hours';
      insert into public.security_login_cooldowns (key, until) values (k.key, now() + make_interval(mins => least(240, 15 * power(2, least(v_prev, 4))::int)));
      insert into public.security_events (actor_id, target_id, target_name, kind, detail)
        values (null, v_user, v_ident, 'login_blocked', k.n || ' failed attempts · cooldown on ' || split_part(k.key, ':', 1) || ' · ' || v_donde);
      v_bloq := true;
    end if;
  end loop;
  if exists (select 1 from public.security_login_cooldowns cd where cd.until > now() and cd.key in ('acct:' || coalesce(v_ident, '-'), 'ip:' || coalesce(v_ip, '-'))) then v_bloq := true; end if;
  return jsonb_build_object('blocked', v_bloq, 'remaining', case when v_dev is null then null else greatest(0, p_max_device - c.dev) end);
end $$;
revoke execute on function public.security_login_record(text, text, text, boolean, text, integer, integer, integer, integer) from public, anon, authenticated;
grant  execute on function public.security_login_record(text, text, text, boolean, text, integer, integer, integer, integer) to service_role;

-- ---------------------------------------------------------------------------
-- 5. Desbloquear: un admin, desde Central Hub Monitoring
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
            v_fila.kind || ' block · ' || coalesce('device ' || v_fila.device_id, 'no device id') || coalesce(' · IP ' || v_fila.ip, ''));
  return true;
end $$;
revoke execute on function public.security_login_unblock(bigint) from public, anon;
grant  execute on function public.security_login_unblock(bigint) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. En tiempo real, como las otras tablas de Security (233)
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
  if has_function_privilege('anon', 'public.security_login_record(text, text, text, boolean, text, integer, integer, integer, integer)', 'execute')
     or has_function_privilege('authenticated', 'public.security_login_gate(text, text, text, integer)', 'execute')
     or has_function_privilege('anon', 'public.security_login_is_admin(text)', 'execute') then
    raise exception '378: las funciones del login quedaron abiertas a anon/authenticated';
  end if;
  if not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                  where n.nspname = 'public' and p.proname = 'security_login_unblock' and p.prosecdef) then
    raise exception '378: security_login_unblock no es security definer';
  end if;
end $chk$;

-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('378_intentos_de_entrada.sql', 'e5434ccf76a942bc48eb9a11abecc0b9eefd51c6e15ba38219b873be2d806997') on conflict (name) do nothing;
