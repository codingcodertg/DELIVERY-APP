-- 446: Nomina y solicitudes — la base repite reglas que la app ya aplica (D-NEXT, 2026-12-26).
--
-- Ninguna regla nueva: cada guarda dice la regla de hoy y donde vive en la app.
--   1) timetracker.sessions     Lo que esta dentro de un pago no cambia sus horas ni se borra: antes se reabre el pago. Una entrada
--                               nueva nace fuera de un pago; pagarla es un paso aparte.
--                               (team-requests/page.tsx, ManagerReports.tsx)
--   2) timetracker.assignments  No se quita una asignacion con horas sin pagar o con el reloj en marcha. (quita-asignacion.ts)
--   3) timetracker.requests     Nace pendiente; se resuelve una vez (una aprobada que no se pudo aplicar vuelve a pendiente); un
--                               ajuste o un borrado se aprueba solo sobre una sesion de quien la pide y sin pagar. No cambia de
--                               persona, ni lo pedido una vez resuelta. (ajuste-de-sesion.ts)
--   4) clockin.time_off_requests  Nace pendiente; la decide una vez un encargado, y nunca la suya. No cambia de persona ni
--                               de empresa; decidida, no cambia lo pedido ni se borra. (actions/timeoff.ts)
--   5) clockin.timesheet_approvals  Con el periodo firmado, las aprobaciones no se ponen ni se quitan. (actions/reports.ts)
--
-- Pasan siempre: la service key y los trabajos sin usuario (cron, SQL). Reabrir un pago, borrarlo y pagar siguen igual.
-- Una sesion con el reloj EN MARCHA no se frena aunque ya tenga pago: el cronometro tiene que poder parar.
-- Orden: puede entrar antes o despues del cliente. No depende de la 436. No re-crea ninguna funcion existente.
-- Sin begin/commit propios. No toca politicas, roles de conexion ni la base, ni reescribe filas.
-- Los rechazos van sin codigo 42501: el cliente lo lee como sesion caducada.
-- Para deshacer:
--   drop trigger if exists zz_guarda_lo_pagado on timetracker.sessions;
--   drop trigger if exists zz_guarda_horas_sin_pagar on timetracker.assignments;
--   drop trigger if exists zz_guarda_solicitud on timetracker.requests;
--   drop trigger if exists zz_guarda_decision on clockin.time_off_requests;
--   drop trigger if exists zz_guarda_periodo_firmado on clockin.timesheet_approvals;
--   drop function if exists timetracker.guarda_lo_pagado(), timetracker.guarda_horas_sin_pagar(), timetracker.guarda_solicitud(),
--     clockin.guarda_decision_de_tiempo_libre(), clockin.guarda_aprobacion_firmada();
--   y borrar la fila del registro.

set local lock_timeout = '3s';

create or replace function timetracker.guarda_lo_pagado() returns trigger
language plpgsql security definer set search_path to 'public' as $fn$
begin
  if TG_OP = 'INSERT' then
    if coalesce(auth.role(), '') not in ('', 'service_role') and NEW.payroll_id is not null then
      raise exception 'A new entry starts outside any payment / Una entrada nueva empieza fuera de un pago';
    end if;
    return NEW;
  end if;
  if coalesce(auth.role(), '') not in ('', 'service_role') and OLD.payroll_id is not null and not coalesce(OLD.is_live, false) then
    if TG_OP = 'DELETE' then
      raise exception 'This time is already inside a payment: reopen that payment first / Este tiempo ya esta en un pago: primero reabre ese pago';
    end if;
    -- Quedarse sin proyecto o sin asignacion es lo que hace la base al borrarlos: eso pasa. Cambiarlos por otros, no.
    if NEW.employee_uid is distinct from OLD.employee_uid or NEW.date is distinct from OLD.date or NEW.week_of is distinct from OLD.week_of
       or NEW.start_ms is distinct from OLD.start_ms or NEW.end_ms is distinct from OLD.end_ms
       or NEW.duration_seconds is distinct from OLD.duration_seconds or NEW.lunch_seconds is distinct from OLD.lunch_seconds
       or NEW.break_seconds is distinct from OLD.break_seconds or NEW.idle_seconds is distinct from OLD.idle_seconds
       or coalesce(NEW.is_live, false)
       or (NEW.project_id is not null and NEW.project_id is distinct from OLD.project_id)
       or (NEW.assignment_id is not null and NEW.assignment_id is distinct from OLD.assignment_id) then
      raise exception 'This time is already inside a payment: reopen that payment first / Este tiempo ya esta en un pago: primero reabre ese pago';
    end if;
  end if;
  if TG_OP = 'DELETE' then return OLD; end if;
  return NEW;
end $fn$;

create or replace function timetracker.guarda_horas_sin_pagar() returns trigger
language plpgsql security definer set search_path to 'public' as $fn$
begin
  if coalesce(auth.role(), '') not in ('', 'service_role') and exists (
       select 1 from timetracker.sessions s
        where s.assignment_id = OLD.id and s.payroll_id is null and (coalesce(s.duration_seconds, 0) > 0 or coalesce(s.is_live, false))) then
    raise exception 'This assignment has unpaid hours: pay them first / Esta asignacion tiene horas sin pagar: pagalas primero';
  end if;
  return OLD;
end $fn$;

create or replace function timetracker.guarda_solicitud() returns trigger
language plpgsql security definer set search_path to 'public' as $fn$
declare
  sid text;
begin
  if coalesce(auth.role(), '') in ('', 'service_role') then return NEW; end if;
  if TG_OP = 'INSERT' then
    if NEW.status is distinct from 'pending' or NEW.resolved_by is not null or NEW.resolved_at is not null then
      raise exception 'A request starts as pending / Una solicitud empieza pendiente';
    end if;
    return NEW;
  end if;
  if NEW.employee_uid is distinct from OLD.employee_uid then
    raise exception 'A request stays with the person who sent it / Una solicitud se queda con quien la mando';
  end if;
  if OLD.status <> 'pending' and (NEW.type is distinct from OLD.type or NEW.payload is distinct from OLD.payload
       or (NEW.status is distinct from OLD.status and not (OLD.status = 'approved' and NEW.status = 'pending'))) then
    raise exception 'This request was already decided / Esta solicitud ya se resolvio';
  end if;
  if OLD.status = 'pending' and NEW.status = 'approved' and NEW.type in ('adjust', 'delete') then
    sid := NEW.payload ->> 'sessionId';
    -- El texto se compara como uuid solo si lo parece: uno mal escrito es «no esta», no un error de Postgres.
    if not exists (
         select 1 from timetracker.sessions s
          where s.id = case when sid ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then sid::uuid end
            and s.employee_uid = NEW.employee_uid and s.payroll_id is null) then
      raise exception 'The entry of this request is not there, is not theirs, or is already paid / La entrada de esta solicitud no esta, no es suya o ya esta pagada';
    end if;
  end if;
  return NEW;
end $fn$;

create or replace function clockin.guarda_decision_de_tiempo_libre() returns trigger
language plpgsql security definer set search_path to 'public' as $fn$
begin
  if coalesce(auth.role(), '') in ('', 'service_role') then
    if TG_OP = 'DELETE' then return OLD; end if;
    return NEW;
  end if;
  if TG_OP = 'INSERT' then
    if NEW.status::text <> 'pending' or NEW.reviewed_by is not null or NEW.reviewed_at is not null then
      raise exception 'Time off requests start as pending / El tiempo libre empieza pendiente';
    end if;
    return NEW;
  end if;
  if TG_OP = 'DELETE' then
    if OLD.status::text <> 'pending' then
      raise exception 'This request was already decided / Esta solicitud ya se resolvio';
    end if;
    return OLD;
  end if;
  if NEW.employee_id is distinct from OLD.employee_id or NEW.company_id is distinct from OLD.company_id then
    raise exception 'A request stays with the person who sent it / Una solicitud se queda con quien la mando';
  end if;
  if OLD.status::text <> 'pending' and (NEW.status is distinct from OLD.status or NEW.reviewed_by is distinct from OLD.reviewed_by
       or NEW.reviewed_at is distinct from OLD.reviewed_at or NEW.type is distinct from OLD.type
       or NEW.start_date is distinct from OLD.start_date or NEW.end_date is distinct from OLD.end_date) then
    raise exception 'This request was already decided / Esta solicitud ya se resolvio';
  end if;
  if auth.uid() = OLD.employee_id and (NEW.status is distinct from OLD.status or NEW.reviewed_by is distinct from OLD.reviewed_by
       or NEW.reviewed_at is distinct from OLD.reviewed_at) then
    raise exception 'Someone else has to decide your own request / Tu propia solicitud la decide otra persona';
  end if;
  return NEW;
end $fn$;

create or replace function clockin.guarda_aprobacion_firmada() returns trigger
language plpgsql security definer set search_path to 'public' as $fn$
begin
  if coalesce(auth.role(), '') not in ('', 'service_role') and (
       (TG_OP <> 'INSERT' and exists (select 1 from clockin.pay_period_signoffs s where s.company_id = OLD.company_id and s.period_start = OLD.period_start))
    or (TG_OP <> 'DELETE' and exists (select 1 from clockin.pay_period_signoffs s where s.company_id = NEW.company_id and s.period_start = NEW.period_start))) then
    raise exception 'This pay period is signed off and locked. Ask the owner to reopen it.';
  end if;
  if TG_OP = 'DELETE' then return OLD; end if;
  return NEW;
end $fn$;

revoke all on function timetracker.guarda_lo_pagado(), timetracker.guarda_horas_sin_pagar(), timetracker.guarda_solicitud(),
  clockin.guarda_decision_de_tiempo_libre(), clockin.guarda_aprobacion_firmada() from public, anon, authenticated;

-- `create or replace` y no `drop` + `create`: el drop pide el candado que frena tambien las lecturas.
create or replace trigger zz_guarda_lo_pagado before insert or update or delete on timetracker.sessions
  for each row execute function timetracker.guarda_lo_pagado();
create or replace trigger zz_guarda_horas_sin_pagar before delete on timetracker.assignments
  for each row execute function timetracker.guarda_horas_sin_pagar();
create or replace trigger zz_guarda_solicitud before insert or update on timetracker.requests
  for each row execute function timetracker.guarda_solicitud();
create or replace trigger zz_guarda_decision before insert or update or delete on clockin.time_off_requests
  for each row execute function clockin.guarda_decision_de_tiempo_libre();
create or replace trigger zz_guarda_periodo_firmado before insert or update or delete on clockin.timesheet_approvals
  for each row execute function clockin.guarda_aprobacion_firmada();

do $chk$
begin
  if (select count(*) from pg_trigger t where not t.tgisinternal and t.tgenabled = 'O' and (t.tgname, t.tgrelid) in (
        ('zz_guarda_lo_pagado', 'timetracker.sessions'::regclass), ('zz_guarda_horas_sin_pagar', 'timetracker.assignments'::regclass),
        ('zz_guarda_solicitud', 'timetracker.requests'::regclass), ('zz_guarda_decision', 'clockin.time_off_requests'::regclass),
        ('zz_guarda_periodo_firmado', 'clockin.timesheet_approvals'::regclass))) <> 5 then
    raise exception '446: faltan triggers';
  end if;
  if has_function_privilege('authenticated', 'timetracker.guarda_lo_pagado()', 'execute') then
    raise exception '446: las guardas no deben ser llamables por usuarios';
  end if;
end $chk$;

-- @ledger-below
insert into public.schema_migrations (name, checksum)
  values ('446_guardas_de_nomina.sql', '83f976f357e77377e5cbf7625b1be8241641ea768203b3412236b9f936dd8aea') on conflict (name) do nothing;
