-- 421: no guardar sesiones del Time Tracker de menos de 1 minuto (decisión del dueño, 2026-12-16).
--
-- Cada sesión se INSERTA viva y se cierra después con un UPDATE (is_live → false). Al CIERRE, si la sesión es corta
-- según el SERVIDOR, se descarta: se copia entera a timetracker.sesiones_descartadas (auditoría, recuperable) y se
-- quita de timetracker.sessions.
--
-- Qué es «corta» lo decide el servidor, no el cliente (revisión de seguridad, 2026-12-16):
--  · now() - created_at < 60 s en el momento del cierre. created_at lo pone la base al insertar y aquí se fija:
--    nadie que no sea admin puede cambiarlo en un UPDATE (sessions_fija_created_at). Así una sesión vieja nunca
--    entra en la regla, aunque alguien la reabra y la vuelva a cerrar o edite duration/start/end.
--  · Además duration_seconds < 60 (si el cliente dice más, se respeta: nunca se descarta de más).
--  · Nunca: manuales, ya en nómina (payroll_id), con capturas (la FK de screenshots borra en cascada).
--  · Una fila que se INSERTA ya cerrada (pendientes sin conexión) no se toca aquí: el cliente ya no manda las cortas
--    y el servidor no puede saber cuánto duraron.
--  · NO toca datos históricos: no hay limpieza de lo que ya existe.
--
-- Sobre bloquear la reapertura (is_live false → true) para no-admins: NO se hace aquí. El cronómetro reabre a
-- propósito filas cerradas por el cron tras un crash o recarga (D-246, D-916) y su cola sin conexión escribe el
-- parche de Stop sobre filas ya cerradas; bloquearlo rompería eso. Con created_at fijo, reabrir no permite borrar
-- historial: solo puede descartarse una fila creada hace menos de 60 s.
--
-- SECURITY DEFINER: la regla RLS de borrado de sessions es solo para admins. Sin ALTER ROLE / ALTER DATABASE.
-- No recrea ninguna función existente.

create table if not exists timetracker.sesiones_descartadas (
  id uuid primary key,
  employee_uid uuid,
  fila jsonb not null,
  motivo text not null,
  descartada_at timestamptz not null default now(),
  descartada_por uuid default auth.uid()
);
alter table timetracker.sesiones_descartadas enable row level security;
drop policy if exists "tt descartadas read" on timetracker.sesiones_descartadas;
create policy "tt descartadas read" on timetracker.sesiones_descartadas
  for select to authenticated using ((select public.is_timetracker_admin()));
revoke insert, update, delete on timetracker.sesiones_descartadas from anon, authenticated;

-- created_at no se cambia en un UPDATE (salvo un admin del Time Tracker).
create or replace function timetracker.fija_created_at_de_sesion()
 returns trigger
 language plpgsql
 set search_path to ''
as $function$
begin
  if new.created_at is distinct from old.created_at and not coalesce(public.is_timetracker_admin(), false) then
    new.created_at := old.created_at;
  end if;
  return new;
end;
$function$;

drop trigger if exists sessions_fija_created_at on timetracker.sessions;
create trigger sessions_fija_created_at
  before update of created_at on timetracker.sessions
  for each row
  execute function timetracker.fija_created_at_de_sesion();

create or replace function timetracker.descarta_sesion_corta()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
begin
  if coalesce(new.manual, false) or new.is_live or new.payroll_id is not null then
    return null;
  end if;
  -- La edad la mide el servidor: solo una fila creada hace menos de 60 s.
  if new.created_at is null or now() - new.created_at >= interval '60 seconds' then
    return null;
  end if;
  if coalesce(new.duration_seconds, 0) >= 60 then
    return null;
  end if;
  if exists (select 1 from timetracker.screenshots s where s.session_id = new.id) then
    return null;
  end if;
  insert into timetracker.sesiones_descartadas (id, employee_uid, fila, motivo)
  values (new.id, new.employee_uid, to_jsonb(new), 'menos_de_1_minuto')
  on conflict (id) do nothing;
  delete from timetracker.sessions where id = new.id;
  return null;
end;
$function$;

revoke all on function timetracker.descarta_sesion_corta() from public, anon, authenticated;
revoke all on function timetracker.fija_created_at_de_sesion() from public, anon, authenticated;

drop trigger if exists sessions_descarta_corta_al_insertar on timetracker.sessions;
drop trigger if exists sessions_descarta_corta_al_cerrar on timetracker.sessions;
create trigger sessions_descarta_corta_al_cerrar
  after update of is_live on timetracker.sessions
  for each row
  when (old.is_live and not new.is_live)
  execute function timetracker.descarta_sesion_corta();

do $chk$
begin
  if not exists (select 1 from pg_trigger where tgrelid = 'timetracker.sessions'::regclass
      and tgname = 'sessions_descarta_corta_al_cerrar' and not tgisinternal) then
    raise exception '421: falta el trigger de sesiones cortas';
  end if;
  if not exists (select 1 from pg_trigger where tgrelid = 'timetracker.sessions'::regclass
      and tgname = 'sessions_fija_created_at' and not tgisinternal) then
    raise exception '421: falta el trigger que fija created_at';
  end if;
  if (select count(*) from pg_trigger where tgrelid = 'timetracker.sessions'::regclass
      and tgname in ('sessions_corta_salto_de_latido', 'tt_guard_session_store') and not tgisinternal) <> 2 then
    raise exception '421: se perdió un trigger anterior de sessions';
  end if;
  if (select column_default from information_schema.columns where table_schema = 'timetracker'
      and table_name = 'sessions' and column_name = 'created_at') is null then
    raise exception '421: sessions.created_at no tiene valor por defecto';
  end if;
end
$chk$;

-- Para deshacer (no ejecutar en el flujo normal):
-- drop trigger if exists sessions_descarta_corta_al_cerrar on timetracker.sessions;
-- drop trigger if exists sessions_fija_created_at on timetracker.sessions;
-- drop function if exists timetracker.descarta_sesion_corta();
-- drop function if exists timetracker.fija_created_at_de_sesion();
-- (timetracker.sesiones_descartadas se conserva: es la auditoría; para recuperar una fila, insertar desde fila)
-- delete from public.schema_migrations where name = '421_sesiones_de_menos_de_un_minuto.sql';

-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('421_sesiones_de_menos_de_un_minuto.sql', 'deda9f3d6eb8234b8ed6f5f3699a9b013e42ebfff4f9e42291b2a1c55e97038e') on conflict (name) do nothing;
