-- 369: calendario 2 en 1 (el dueño, 2026-12-02: «el calendario así como lo tienes de los slots para órdenes… que se
-- integre 2 en 1»). El tiempo libre APROBADO de un chofer (clockin.time_off_requests, tipos vacation / sick) lo saca del
-- cupo de ese día, salvo que el admin lo marque trabajando ese día en /calendar (delivery_driver_day.works = true).
-- Pendientes, denegadas, cambios de horario e intercambios de turno NO cambian el cupo (la pantalla solo avisa).
-- employee_id de time_off_requests es profiles.id (FK), el mismo id que driver_id.
--
-- Re-crea cupo_de_dias_calc desde su definición VIVA (2026-12-02, igual a la 362) y solo añade el filtro en las dos
-- consultas de capacidad: `choferes`, `cap_ordenes`, `cap_millas` y `cap_minutos` siguen la misma lista. Misma firma:
-- el revoke de la 362 se conserva. La misma regla vive en src/lib/cupo-del-dia.ts (choferesDelDia).
CREATE OR REPLACE FUNCTION public.cupo_de_dias_calc(p_desde date, p_hasta date, p_excluir uuid DEFAULT NULL::uuid)
 RETURNS TABLE(day date, estado text, motivo text, nota text, choferes integer, quedan integer, cap_ordenes integer, cap_millas numeric, cap_minutos integer, usado_ordenes integer, usado_millas numeric, usado_minutos integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare d date; turno int; f numeric;
begin
  if p_hasta < p_desde or p_hasta - p_desde > 120 then raise exception 'Bad range.' using errcode = '22023'; end if;
  d := p_desde;
  while d <= p_hasta loop
    day := d;
    turno := case extract(isodow from d)::int when 7 then 0 when 6 then 450 else 570 end;
    f := turno / 570.0;
    select count(*), coalesce(sum(floor(c.max_orders * f)), 0), coalesce(round(sum(c.max_miles * f), 1), 0)
      into choferes, cap_ordenes, cap_millas
      from public.choferes_del_dia(d) cd(id) left join public.driver_day_capacity c on c.driver_id = cd.id
      where true
       -- 369: un chofer con tiempo libre APROBADO (vacaciones o enfermedad) ese día no cuenta, salvo que el admin lo
       -- haya puesto a trabajar ese día a mano (delivery_driver_day.works = true: la excepción del día manda).
       and (not exists (select 1 from clockin.time_off_requests t
                         where t.employee_id = cd.id and t.status = 'approved' and t.type in ('vacation','sick')
                           and d between t.start_date and t.end_date)
            or exists (select 1 from public.delivery_driver_day x where x.day = d and x.driver_id = cd.id and x.works));
    -- un chofer sin fila de tope usa el de la flota (9 órdenes, 200 mi)
    select cap_ordenes + coalesce(sum(floor(9 * f)), 0), cap_millas + coalesce(round(sum(200 * f), 1), 0)
      into cap_ordenes, cap_millas
      from public.choferes_del_dia(d) cd(id) where not exists (select 1 from public.driver_day_capacity c where c.driver_id = cd.id)
       -- 369: un chofer con tiempo libre APROBADO (vacaciones o enfermedad) ese día no cuenta, salvo que el admin lo
       -- haya puesto a trabajar ese día a mano (delivery_driver_day.works = true: la excepción del día manda).
       and (not exists (select 1 from clockin.time_off_requests t
                         where t.employee_id = cd.id and t.status = 'approved' and t.type in ('vacation','sick')
                           and d between t.start_date and t.end_date)
            or exists (select 1 from public.delivery_driver_day x where x.day = d and x.driver_id = cd.id and x.works));
    cap_minutos := turno * choferes;
    select count(*), coalesce(round(sum(m), 1), 0), coalesce(sum(round(m / 45.0 * 60 + 20)), 0)::int
      into usado_ordenes, usado_millas, usado_minutos
      from (select 2 * coalesce(nullif(x.route_miles, 0), 12) m from public.deliveries x
             where x.delivery_date = d and x.stage not in ('canceled','rejected','draft')
               and not coalesce(x.is_training, false) and (p_excluir is null or x.id <> p_excluir)) t;
    nota := null;
    if turno = 0 then estado := 'cerrado'; motivo := 'domingo';
    elsif exists (select 1 from public.delivery_closed_days c where c.day = d) then
      estado := 'cerrado'; motivo := 'cerrado'; select c.reason into nota from public.delivery_closed_days c where c.day = d;
    elsif choferes = 0 then estado := 'cerrado'; motivo := 'sin_choferes';
    elsif usado_ordenes + 1 > cap_ordenes or usado_millas + 24 > cap_millas or usado_minutos + 52 > cap_minutos then
      estado := 'lleno'; motivo := null;
    else estado := 'abierto'; motivo := null;
    end if;
    quedan := case when estado = 'abierto' then greatest(1, least(cap_ordenes - usado_ordenes,
      floor((cap_millas - usado_millas) / 24)::int, (cap_minutos - usado_minutos) / 52)) else 0 end;
    return next;
    d := d + 1;
  end loop;
end $function$;

do $chk$ begin
  if not exists (select 1 from pg_proc where proname = 'cupo_de_dias_calc' and prosrc like '%369:%') then
    raise exception '369: cupo_de_dias_calc no quedó con el filtro de tiempo libre';
  end if;
  if has_function_privilege('authenticated', 'public.cupo_de_dias_calc(date, date, uuid)', 'execute') then
    raise exception '369: cupo_de_dias_calc quedó abierta a clientes';
  end if;
end $chk$;
-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('369_ausencias_en_cupo.sql', '2458e9861e66d60119113b88c6c1fdf20d8f5183a08a8754a152adeefe78b6ee') on conflict (name) do nothing;
