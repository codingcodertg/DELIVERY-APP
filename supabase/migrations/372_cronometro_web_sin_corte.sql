-- 372: el cronómetro WEB no se para solo (decisión del dueño, 2026-12-02).
--
-- Hallazgo: Safari en iPhone (Nick Huerta) congela el JavaScript con la pantalla bloqueada o la pestaña en segundo
-- plano. Sin latidos, la base cortaba la fila (305, 'closed:guard') en cuanto volvía un latido >16 min después del
-- último, el cron de huérfanas la cerraba a los 15 min sin latido ('closed:cron') y la página la cerraba al volver
-- ('closed:orphan-page'). La persona seguía trabajando y el reloj se había parado.
--
-- Regla nueva:
--   · Filas del cronómetro web (source = 'timer'): el tiempo va del Start al Stop. Ni salto de latido, ni huérfana.
--   · Tope de seguridad: una fila web que sigue viva 10 h después de su arranque se cierra en start_ms + 10 h, con
--     duration_seconds = 10 h menos comida, descansos e inactividad, y live_note = 'closed:cap10h'. Esa nota la enseña
--     Nómina (Manager Reports) con una pastilla «revisar» para que el encargado la corrija.
--   · Filas del cliente de escritorio de Time Tracker (source = 'desktop'): EXACTAMENTE igual que antes (305 intacto).
--     Cualquier otro source (manual, adjusted) también sigue con la regla de 305.
--
-- La marca ya existía: `source` se fija al insertar ('desktop' si la página corre dentro del cliente de escritorio,
-- window.ttDesktop; 'timer' en un navegador). No hace falta columna nueva.
--
-- Qué hace:
--   1. Rehace timetracker.corta_salto_de_latido() desde la definición en vivo: filas 'timer' salen antes del corte de
--      305 y solo se les aplica el tope de 10 h (también si el Stop llega tarde: nunca más de 10 h por fila).
--   2. timetracker.cierra_web_tras_10h(): cierra las filas web vivas pasadas de 10 h. Una por una, con su propio
--      manejador: si mover end_ms choca con otra fila (082), se cierra en su último latido con la misma nota.
--   3. pg_cron 'tt-tope-web-10h' cada 10 min.
--
-- No borra ni recalcula datos existentes. Para deshacer: ver al final.

create or replace function timetracker.corta_salto_de_latido()
returns trigger
language plpgsql
as $fn$
begin
  -- 372: cronómetro web. Sin corte por salto de latido; solo el tope de 10 h desde el arranque.
  if OLD.is_live is true and OLD.source = 'timer' then
    if OLD.start_ms is not null and NEW.end_ms is not null
       and NEW.end_ms > OLD.start_ms + 36000000 then
      NEW.is_live := false;
      NEW.end_ms := OLD.start_ms + 36000000;
      NEW.duration_seconds := greatest(0, 36000 - coalesce(NEW.lunch_seconds, 0) - coalesce(NEW.break_seconds, 0) - coalesce(NEW.idle_seconds, 0));
      NEW.live_note := 'closed:cap10h';
    end if;
    return NEW;
  end if;

  -- 305, sin cambios: escritorio y el resto.
  if OLD.is_live is true and NEW.is_live is true
     and OLD.end_ms is not null and NEW.end_ms is not null
     and NEW.end_ms - OLD.end_ms > 960000 then
    NEW.is_live := false;
    NEW.end_ms := OLD.end_ms;
    NEW.duration_seconds := OLD.duration_seconds;
    NEW.live_note := 'closed:guard';
  end if;
  return NEW;
end
$fn$;

create or replace function timetracker.cierra_web_tras_10h()
returns integer
language plpgsql
security definer
set search_path = timetracker, public
as $fn$
declare
  r record;
  n integer := 0;
  tope bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint - 36000000;
begin
  for r in
    select s.id, s.start_ms from timetracker.sessions s
    where s.is_live and s.source = 'timer' and s.start_ms is not null and s.start_ms < tope
  loop
    begin
      update timetracker.sessions
         set is_live = false,
             end_ms = r.start_ms + 36000000,
             duration_seconds = greatest(0, 36000 - coalesce(lunch_seconds, 0) - coalesce(break_seconds, 0) - coalesce(idle_seconds, 0)),
             live_note = 'closed:cap10h'
       where id = r.id and is_live;
      n := n + 1;
    exception when others then
      -- Choca con otra fila (082): se cierra donde quedó su último latido, con la misma marca para revisar.
      update timetracker.sessions
         set is_live = false, live_note = 'closed:cap10h'
       where id = r.id and is_live;
      n := n + 1;
    end;
  end loop;
  return n;
end
$fn$;

revoke execute on function timetracker.cierra_web_tras_10h() from public, anon, authenticated;

select cron.schedule('tt-tope-web-10h', '*/10 * * * *', $cmd$select timetracker.cierra_web_tras_10h()$cmd$);

-- Verificación: si algo no quedó, la migración falla y no queda registrada.
do $chk$
begin
  if not exists (
    select 1 from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'timetracker' and c.relname = 'sessions'
      and t.tgname = 'sessions_corta_salto_de_latido' and not t.tgisinternal
  ) then
    raise exception '372: falta el trigger sessions_corta_salto_de_latido';
  end if;
  if position('closed:cap10h' in pg_get_functiondef('timetracker.corta_salto_de_latido()'::regprocedure)) = 0 then
    raise exception '372: corta_salto_de_latido no tiene el tope web';
  end if;
  if position('closed:guard' in pg_get_functiondef('timetracker.corta_salto_de_latido()'::regprocedure)) = 0 then
    raise exception '372: corta_salto_de_latido perdió el corte de 305';
  end if;
  if not exists (select 1 from cron.job where jobname = 'tt-tope-web-10h' and command like '%cierra_web_tras_10h%') then
    raise exception '372: falta el job tt-tope-web-10h';
  end if;
end
$chk$;

-- Para deshacer (no ejecutar en el flujo normal):
-- select cron.unschedule('tt-tope-web-10h');
-- drop function if exists timetracker.cierra_web_tras_10h();
-- (y volver a crear corta_salto_de_latido con el cuerpo de 305)
-- delete from public.schema_migrations where name = '372_cronometro_web_sin_corte.sql';

-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('372_cronometro_web_sin_corte.sql', '1b72542bf3db6e8bfa860e187ab1714954d9f2c9f747125f605d2f8f92532678') on conflict (name) do nothing;
