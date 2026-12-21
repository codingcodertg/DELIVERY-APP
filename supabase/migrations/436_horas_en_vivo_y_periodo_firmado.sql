-- 436: Time Tracker — el empleado solo ficha en vivo; un periodo firmado no se reescribe (D-NEXT, 2026-12-21).
--
-- 1) timetracker.sessions. Un empleado solo escribe lo que hace el cronometro: arrancar ahora, latir, pausar y parar. La base
--    no le deja meter horas a mano, mover el inicio, el dia o el proyecto, ni alargar una sesion ya parada; eso va por
--    «Solicitudes». Quedan fuera (como siempre) el admin de Time Tracker, la service key y los trabajos sin usuario (pg_cron).
--    TRABAJO SIN RED: una fila que llega mas de 15 minutos tarde NO se pierde ni se paga sola: su tramo entra como solicitud
--    'add' pendiente. Si venia viva, el reloj sigue desde ahora. Vale tambien con clientes viejos (reciben su fila).
-- 2) clockin.time_entries y las comidas de clockin.exceptions. En un periodo firmado (clockin.pay_period_signoffs) nadie cambia
--    horas, tampoco el dueno: antes se reabre (revocar la firma), que es lo que ya hace la app. Fichar EN VIVO se deja siempre,
--    porque un periodo se puede firmar con la semana en curso. Fotos, notas, GPS y «resuelto» no son horas y no se tocan.
--
-- Orden: puede entrar antes o despues del cliente.
-- Sin begin/commit propios. No toca roles de conexion ni la base, ni reescribe filas.
-- Para deshacer:
--   drop trigger if exists tt_guard_horas_del_empleado on timetracker.sessions;
--   drop trigger if exists sessions_quita_la_pasada_a_solicitud on timetracker.sessions;
--   drop trigger if exists zz_periodo_firmado on clockin.time_entries;
--   drop trigger if exists zz_periodo_firmado on clockin.exceptions;
--   drop function if exists timetracker.guard_horas_del_empleado(), timetracker.quita_la_pasada_a_solicitud(),
--     clockin.guard_periodo_firmado(), clockin.periodo_firmado(uuid, timestamptz);
--   drop table if exists timetracker.sesion_tope;
--   y borrar la fila del registro. Las solicitudes creadas se quedan: son horas por revisar.

set local lock_timeout = '3s';

-- Lo que la base sabe de una sesion y el cliente no puede escribir: si la cerro el servidor, y desde cuando y con cuanto se reabrio.
create table if not exists timetracker.sesion_tope (
  session_id   uuid primary key references timetracker.sessions(id) on delete cascade,
  por_servidor boolean not null default false,
  dur_base     integer,
  desde_ms     bigint
);
alter table timetracker.sesion_tope enable row level security;
revoke all on timetracker.sesion_tope from public, anon, authenticated;

create or replace function timetracker.guard_horas_del_empleado() returns trigger
language plpgsql security definer set search_path to 'public' as $fn$
declare
  ahora   bigint := floor(extract(epoch from clock_timestamp()) * 1000);
  tz      constant text := 'America/Chicago';
  neto    integer;
  desde   timestamp;
  tope    timetracker.sesion_tope%rowtype;
begin
  -- Los rechazos van sin codigo 42501: el cliente lo lee como sesion caducada y pediria volver a entrar.
  if coalesce(auth.role(), '') in ('', 'service_role') then
    -- La cerro el SERVIDOR (cron de huerfanas, pg_cron). Se apunta aqui, donde el cliente no escribe: `live_note` es suya.
    if TG_OP = 'UPDATE' and OLD.is_live and not coalesce(NEW.is_live, false) then
      insert into timetracker.sesion_tope (session_id, por_servidor) values (OLD.id, true)
        on conflict (session_id) do update set por_servidor = true;
    end if;
    return NEW;
  end if;
  if public.is_timetracker_admin() then return NEW; end if;

  if TG_OP = 'INSERT' then
    if coalesce(NEW.manual, false) or NEW.payroll_id is not null or NEW.start_ms is null
       or coalesce(NEW.source, 'timer') not in ('timer', 'desktop') or NEW.employee_uid is distinct from auth.uid() then
      raise exception 'Hours are not added by hand: send a request for approval';
    end if;
    NEW.created_at := now();
    if NEW.live_note like 'closed:%' then NEW.live_note := null; end if;
    NEW.start_ms := least(NEW.start_ms, ahora);
    NEW.end_ms := greatest(NEW.start_ms, least(coalesce(NEW.end_ms, NEW.start_ms), ahora));
    neto := least(greatest(coalesce(NEW.duration_seconds, 0), 0), ((NEW.end_ms - NEW.start_ms) / 1000)::int);
    NEW.duration_seconds := neto;

    if NEW.start_ms < ahora - 900000 then -- llega mas de 15 minutos tarde
      if neto >= 60 and not exists (
           select 1 from timetracker.requests q
            where q.employee_uid = NEW.employee_uid and q.payload ->> 'startMs' = NEW.start_ms::text
              and (q.payload ->> 'automatic')::boolean) then
        desde := date_trunc('minute', to_timestamp(NEW.start_ms / 1000.0) at time zone tz);
        insert into timetracker.requests (employee_uid, type, status, payload) values (NEW.employee_uid, 'add', 'pending',
          jsonb_build_object(
            'automatic', true, 'startMs', NEW.start_ms, 'endMs', NEW.end_ms,
            'employeeName', NEW.employee_name, 'projectId', NEW.project_id, 'assignmentId', NEW.assignment_id, 'storeId', NEW.store_id,
            'date', to_char(desde, 'YYYY-MM-DD'), 'fromTime', to_char(desde, 'HH24:MI'),
            'toTime', to_char(desde + make_interval(mins => least(1439, round(neto / 60.0)::int)), 'HH24:MI'),
            'hours', round(neto / 3600.0, 2),
            'reason', 'Automatic: time tracked without connection, received late / Automático: tiempo fichado sin conexión, llegó tarde'));
      end if;
      NEW.start_ms := ahora;
      NEW.end_ms := ahora;
      NEW.duration_seconds := 0; NEW.active_seconds := 0; NEW.idle_seconds := 0;
      NEW.lunch_seconds := 0; NEW.break_seconds := 0; NEW.break_events := '[]'::jsonb;
      if not coalesce(NEW.is_live, false) then NEW.live_note := 'closed:a-solicitud'; end if; -- la quita el AFTER INSERT
    end if;
    -- El dia y la semana salen del inicio, no de lo que diga el cliente (la semana del cliente vale si contiene el dia).
    NEW.date := (to_timestamp(NEW.start_ms / 1000.0) at time zone tz)::date;
    if NEW.week_of is null or NEW.date < NEW.week_of or NEW.date > NEW.week_of + 6 then
      NEW.week_of := NEW.date - ((extract(dow from NEW.date)::int - extract(dow from coalesce(NEW.week_of, date '2026-11-27'))::int + 7) % 7);
    end if;
    return NEW;
  end if;

  if NEW.employee_uid is distinct from OLD.employee_uid or NEW.start_ms is distinct from OLD.start_ms
     or NEW.manual is distinct from OLD.manual or NEW.source is distinct from OLD.source
     or NEW.payroll_id is distinct from OLD.payroll_id or NEW.date is distinct from OLD.date
     or NEW.week_of is distinct from OLD.week_of or NEW.project_id is distinct from OLD.project_id
     or NEW.assignment_id is distinct from OLD.assignment_id then
    raise exception 'This change needs approval: send a request';
  end if;
  -- La nota la escribe el cliente: nada de lo que sigue decide por ella. Solo se cuida lo que otros leen.
  if not coalesce(OLD.is_live, false) and not coalesce(NEW.is_live, false) then NEW.live_note := OLD.live_note;
  elsif NEW.live_note = 'closed:cron' then NEW.live_note := null; end if;
  if NEW.end_ms is not distinct from OLD.end_ms and NEW.duration_seconds is not distinct from OLD.duration_seconds
     and (NEW.is_live is not distinct from OLD.is_live or not coalesce(NEW.is_live, false)) then return NEW; end if;

  select * into tope from timetracker.sesion_tope t where t.session_id = OLD.id;
  if not coalesce(OLD.is_live, false) then
    if coalesce(tope.por_servidor, false) and OLD.start_ms > ahora - 36000000 then
      -- La cerro el servidor y arranco hace menos de 10 h (el tope del cronometro web): se retoma con su tiempo, UNA vez.
      update timetracker.sesion_tope t set por_servidor = false where t.session_id = OLD.id;
    elsif coalesce(NEW.is_live, false) and OLD.start_ms > ahora - 86400000 and OLD.live_note is distinct from 'closed:cap10h' then
      -- Cualquier otra se puede volver a poner en marcha, pero lo que paso mientras estuvo parada NO cuenta.
      tope.dur_base := coalesce(OLD.duration_seconds, 0); tope.desde_ms := ahora;
      insert into timetracker.sesion_tope (session_id, dur_base, desde_ms) values (OLD.id, tope.dur_base, ahora)
        on conflict (session_id) do update set dur_base = excluded.dur_base, desde_ms = excluded.desde_ms, por_servidor = false;
    elsif not coalesce(NEW.is_live, false) and OLD.start_ms > ahora - 86400000
          and coalesce(NEW.end_ms, 0) <= coalesce(OLD.end_ms, 0) + 300000
          and coalesce(NEW.duration_seconds, 0) <= coalesce(OLD.duration_seconds, 0) + 300 then
      -- Un Stop repetido o que llega unos minutos despues: no suma nada, pero tampoco es un error.
      NEW.end_ms := least(NEW.end_ms, OLD.end_ms);
      NEW.duration_seconds := least(NEW.duration_seconds, OLD.duration_seconds);
    else
      raise exception 'This session is already closed: send a request to change it';
    end if;
  end if;
  -- Un aparato con el reloj atrasado manda un fin anterior al inicio de la fila: se usa lo que dice que lleva contado.
  if coalesce(NEW.end_ms, OLD.end_ms) < OLD.start_ms then NEW.end_ms := OLD.start_ms + greatest(coalesce(NEW.duration_seconds, 0), 0)::bigint * 1000; end if;
  NEW.end_ms := greatest(OLD.start_ms, least(coalesce(NEW.end_ms, OLD.end_ms), ahora));
  NEW.duration_seconds := least(greatest(coalesce(NEW.duration_seconds, 0), 0), ((NEW.end_ms - OLD.start_ms) / 1000)::int);
  if tope.dur_base is not null then -- reabierta: lo que llevaba mas lo corrido desde que se reabrio
    NEW.duration_seconds := least(NEW.duration_seconds, tope.dur_base + ((ahora - tope.desde_ms) / 1000)::int);
  end if;
  return NEW;
end $fn$;

-- La fila cerrada que paso a solicitud no se queda: se borra DESPUES de insertar, asi el cliente recibe su fila y deja de
-- reintentarla (mismo patron que timetracker.descarta_sesion_corta).
create or replace function timetracker.quita_la_pasada_a_solicitud() returns trigger
language plpgsql security definer set search_path to 'public' as $fn$
begin
  delete from timetracker.sessions where id = NEW.id and not is_live and duration_seconds = 0;
  return null;
end $fn$;

create or replace function clockin.periodo_firmado(p_company uuid, p_ts timestamptz) returns boolean
language sql stable security definer set search_path to 'public' as $fn$
  -- Viernes a jueves, hora Central: la misma cuenta que periodStartOf().
  select exists (select 1 from clockin.pay_period_signoffs s, (select (p_ts at time zone 'America/Chicago')::date as d) x
                  where s.company_id = p_company and s.period_start = x.d - ((extract(dow from x.d)::int + 2) % 7));
$fn$;

create or replace function clockin.guard_periodo_firmado() returns trigger
language plpgsql security definer set search_path to 'public' as $fn$
declare
  cerrado constant text := 'This pay period is signed off and locked. Ask the owner to reopen it.';
  desde   constant timestamptz := now() - interval '10 minutes';
  hasta   constant timestamptz := now() + interval '1 minute';
  gerente boolean;
  t_old   timestamptz;
  t_new   timestamptz;
  c_old   uuid;
  c_new   uuid;
  turno   clockin.time_entries%rowtype;
begin
  if coalesce(auth.role(), '') in ('', 'service_role') then
    if TG_OP = 'DELETE' then return OLD; end if;
    return NEW;
  end if;
  gerente := clockin.auth_is_manager();

  if TG_TABLE_NAME = 'time_entries' then
    if TG_OP = 'UPDATE' then
      if NEW.clock_in_at is not distinct from OLD.clock_in_at and NEW.clock_out_at is not distinct from OLD.clock_out_at
         and NEW.lunch_minutes is not distinct from OLD.lunch_minutes and NEW.employee_id = OLD.employee_id
         and NEW.company_id = OLD.company_id
         and (NEW.status is not distinct from OLD.status or 'void' not in (NEW.status::text, OLD.status::text)) then return NEW; end if;
      -- Salida en vivo de un turno abierto y reciente (uno olvidado de otra semana no entra por aqui).
      if OLD.clock_out_at is null and OLD.clock_in_at > now() - interval '24 hours' and NEW.clock_out_at between desde and hasta
         and NEW.clock_in_at = OLD.clock_in_at and NEW.lunch_minutes is not distinct from OLD.lunch_minutes
         and NEW.employee_id = OLD.employee_id and NEW.company_id = OLD.company_id and NEW.status::text <> 'void' then return NEW; end if;
    elsif TG_OP = 'INSERT' then
      if not gerente and coalesce(NEW.lunch_minutes, 0) <> 0 then raise exception 'Lunch minutes are not set when clocking in'; end if;
      -- Entrada en vivo.
      if NEW.clock_out_at is null and NEW.clock_in_at between desde and hasta and coalesce(NEW.lunch_minutes, 0) = 0 then return NEW; end if;
    end if;
    if TG_OP <> 'INSERT' then t_old := OLD.clock_in_at; c_old := OLD.company_id; end if;
    if TG_OP <> 'DELETE' then t_new := NEW.clock_in_at; c_new := NEW.company_id; end if;
  else
    -- exceptions: solo la comida cuenta en las horas.
    if TG_OP = 'UPDATE' then
      if NEW.reason is not distinct from OLD.reason and NEW.left_at is not distinct from OLD.left_at
         and NEW.returned_at is not distinct from OLD.returned_at and NEW.time_entry_id is not distinct from OLD.time_entry_id
         and NEW.employee_id = OLD.employee_id and NEW.company_id = OLD.company_id then return NEW; end if;
      if 'lunch' in (coalesce(OLD.reason::text, ''), coalesce(NEW.reason::text, '')) and NEW.time_entry_id is distinct from OLD.time_entry_id then
        raise exception 'A lunch stays with its own shift';
      end if;
    end if;
    if TG_OP <> 'DELETE' and NEW.reason::text = 'lunch' then
      -- La comida es de un turno de la MISMA persona. Sin turno no descuenta nada: solo un encargado puede dejarla asi.
      if NEW.time_entry_id is null then
        if not gerente then raise exception 'A lunch needs its shift'; end if;
      else
        select * into turno from clockin.time_entries e where e.id = NEW.time_entry_id;
        if turno.id is null or turno.employee_id <> NEW.employee_id or turno.company_id <> NEW.company_id then
          raise exception 'A lunch belongs to a shift of the same person';
        end if;
      end if;
      if NEW.returned_at < NEW.left_at then raise exception 'A lunch cannot end before it starts'; end if;
      if not gerente and (case when TG_OP = 'INSERT' then NEW.returned_at is not null or turno.clock_out_at is not null
                                    or NEW.left_at is null or NEW.left_at not between desde and hasta
                               else NEW.returned_at not between desde and hasta end) then
        raise exception 'Lunch is punched live: ask your manager to correct it';
      end if;
      -- Comida en vivo (salir o volver) de un turno abierto y reciente: vale aunque la semana en curso ya este firmada. Un turno
      -- abierto todavia no tiene horas, asi que no cambia nada de lo firmado; uno ya cerrado, si, y sigue abajo.
      if turno.id is not null and turno.clock_out_at is null and turno.clock_in_at > now() - interval '24 hours'
         and (case when TG_OP = 'INSERT' then NEW.returned_at is null and NEW.left_at between desde and hasta
                   else OLD.reason::text = 'lunch' and OLD.returned_at is null and NEW.returned_at between desde and hasta
                        and NEW.left_at is not distinct from OLD.left_at and NEW.employee_id = OLD.employee_id
                        and NEW.company_id = OLD.company_id end) then return NEW; end if;
      c_new := NEW.company_id;
      t_new := coalesce(turno.clock_in_at, NEW.left_at, NEW.created_at);
    end if;
    if TG_OP <> 'INSERT' and OLD.reason::text = 'lunch' then
      c_old := OLD.company_id;
      select e.clock_in_at into t_old from clockin.time_entries e where e.id = OLD.time_entry_id;
      t_old := coalesce(t_old, OLD.left_at, OLD.created_at);
    end if;
  end if;

  if (t_old is not null and clockin.periodo_firmado(c_old, t_old)) or (t_new is not null and clockin.periodo_firmado(c_new, t_new)) then
    raise exception '%', cerrado;
  end if;
  if TG_OP = 'DELETE' then return OLD; end if;
  return NEW;
end $fn$;

revoke all on function timetracker.guard_horas_del_empleado(), timetracker.quita_la_pasada_a_solicitud(),
  clockin.guard_periodo_firmado(), clockin.periodo_firmado(uuid, timestamptz) from public, anon, authenticated;

-- `create or replace` y no `drop` + `create`: el drop pide el candado que frena tambien las lecturas.
create or replace trigger tt_guard_horas_del_empleado before insert or update on timetracker.sessions
  for each row execute function timetracker.guard_horas_del_empleado();
create or replace trigger sessions_quita_la_pasada_a_solicitud after insert on timetracker.sessions
  for each row when (new.live_note = 'closed:a-solicitud') execute function timetracker.quita_la_pasada_a_solicitud();
create or replace trigger zz_periodo_firmado before insert or update or delete on clockin.time_entries
  for each row execute function clockin.guard_periodo_firmado();
create or replace trigger zz_periodo_firmado before insert or update or delete on clockin.exceptions
  for each row execute function clockin.guard_periodo_firmado();

do $chk$
begin
  if (select count(*) from pg_trigger where not tgisinternal and tgenabled = 'O' and tgname in
        ('tt_guard_horas_del_empleado', 'sessions_quita_la_pasada_a_solicitud', 'zz_periodo_firmado')
        and tgrelid in ('timetracker.sessions'::regclass, 'clockin.time_entries'::regclass, 'clockin.exceptions'::regclass)) <> 4 then
    raise exception '436: faltan triggers';
  end if;
  if has_function_privilege('authenticated', 'clockin.periodo_firmado(uuid, timestamptz)', 'execute') then
    raise exception '436: periodo_firmado no debe ser llamable por usuarios';
  end if;
  if has_table_privilege('authenticated', 'timetracker.sesion_tope', 'select, insert, update, delete') then
    raise exception '436: sesion_tope no debe ser accesible';
  end if;
end $chk$;

-- @ledger-below
insert into public.schema_migrations (name, checksum)
  values ('436_horas_en_vivo_y_periodo_firmado.sql', '3eab361ac912966d40e9f9820a6549998e39e6ea44e0d00d7667792c700c0cc0') on conflict (name) do nothing;
