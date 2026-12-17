-- 421: no guardar sesiones del Time Tracker de menos de 1 minuto (decisión del dueño, 2026-12-16).
--
-- Cada sesión se INSERTA viva (casi en 0 s) y se cierra después con un UPDATE (is_live → false), así que no se puede
-- rechazar en el INSERT. Este trigger AFTER mira el CIERRE: si la sesión se cierra con menos de 60 s, se borra.
--  · Solo en el paso de viva a cerrada (old.is_live and not new.is_live), o en el INSERT de una fila ya cerrada
--    (las filas pendientes del cronómetro sin conexión y la app de escritorio timetracker-client).
--  · Corta = duration_seconds < 60 Y tramo de reloj (end_ms - start_ms) < 60 s: una fila que fue casi todo descanso
--    registrado no se borra.
--  · Nunca: manuales (manual = true), ya en nómina (payroll_id), ni con capturas de pantalla (la FK de screenshots
--    borra en cascada: no se pierden capturas).
--  · NO toca datos históricos: una edición posterior de una fila corta vieja no la borra (no es un cierre) y no hay
--    limpieza de lo que ya existe.
--  · Cubre todos los que escriben: cronómetro web, app de escritorio, el cron de huérfanas y el tope de 10 h (corre
--    después de los BEFORE triggers existentes: corta_salto_de_latido y guard_session_store, que no se tocan).
--  · SECURITY DEFINER: la regla RLS de borrado de sessions es solo para admins; el empleado cierra la suya y la base
--    la borra por él.
-- Sin ALTER ROLE / ALTER DATABASE. No recrea ninguna función existente.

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
  if coalesce(new.duration_seconds, 0) >= 60 then
    return null;
  end if;
  if new.start_ms is not null and new.end_ms is not null and new.end_ms - new.start_ms >= 60000 then
    return null;
  end if;
  if exists (select 1 from timetracker.screenshots s where s.session_id = new.id) then
    return null;
  end if;
  delete from timetracker.sessions where id = new.id;
  return null;
end;
$function$;

revoke all on function timetracker.descarta_sesion_corta() from public, anon, authenticated;

drop trigger if exists sessions_descarta_corta_al_cerrar on timetracker.sessions;
create trigger sessions_descarta_corta_al_cerrar
  after update of is_live on timetracker.sessions
  for each row
  when (old.is_live and not new.is_live)
  execute function timetracker.descarta_sesion_corta();

drop trigger if exists sessions_descarta_corta_al_insertar on timetracker.sessions;
create trigger sessions_descarta_corta_al_insertar
  after insert on timetracker.sessions
  for each row
  when (not new.is_live)
  execute function timetracker.descarta_sesion_corta();

do $chk$
begin
  if (select count(*) from pg_trigger where tgrelid = 'timetracker.sessions'::regclass
      and tgname in ('sessions_descarta_corta_al_cerrar', 'sessions_descarta_corta_al_insertar') and not tgisinternal) <> 2 then
    raise exception '421: faltan los triggers de sesiones cortas';
  end if;
  if (select count(*) from pg_trigger where tgrelid = 'timetracker.sessions'::regclass
      and tgname in ('sessions_corta_salto_de_latido', 'tt_guard_session_store') and not tgisinternal) <> 2 then
    raise exception '421: se perdió un trigger anterior de sessions';
  end if;
end
$chk$;

-- Para deshacer (no ejecutar en el flujo normal):
-- drop trigger if exists sessions_descarta_corta_al_cerrar on timetracker.sessions;
-- drop trigger if exists sessions_descarta_corta_al_insertar on timetracker.sessions;
-- drop function if exists timetracker.descarta_sesion_corta();
-- delete from public.schema_migrations where name = '421_sesiones_de_menos_de_un_minuto.sql';

-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('421_sesiones_de_menos_de_un_minuto.sql', '7d5a67c73b85640c9847d1dbc67efd692cc96b70ebb3558a8d482e843d93216a') on conflict (name) do nothing;
