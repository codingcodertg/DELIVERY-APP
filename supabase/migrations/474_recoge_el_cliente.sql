-- 474 - Una orden de cliente que el CLIENTE RECOGE en la tienda ("Sales Order for Customer Pickup"). ESCRITA, SIN APLICAR.
--
-- El dueno, 2026-12-30. El material viene de otra(s) tienda(s) por sus SO de siempre (sales_order_of) y el cliente lo recoge.
-- No habia ninguna columna que lo dijera, y "sin direccion" no sirve: una orden a medio llenar tampoco la tiene.
--
--   1. deliveries.customer_pickup (false en todas las que ya existen: no cambian).
--   2. guard_recoge_cliente: una de estas no lleva dia, chofer ni puesto en el plan. Asi no la ven el motor, el cupo ni los
--      avisos, que leen por dia o por chofer. Al marcarla entregada, entregada_fija_fecha (473) le pone hoy; al deshacerlo,
--      vuelve a quedarse sin dia. La marca se pone al crearla o en borrador; despues, solo un admin.
--   3. cupo_de_dias_calc y rutas_del_dia: ya recogida lleva el dia de hoy, y no gasta cupo ni sale en la ruta del dia.
--      Re-creadas desde la definicion EN VIVO (leida 2026-12-30 con pg_get_functiondef); solo cambian las lineas "-- 474".
--      create or replace conserva sus permisos.
--
-- No toca guard_delivery_stage: la marcan quienes hoy ya pueden. Ni avanza_factura_por_material: al llegar todas sus SO sale de
-- Pending Material como cualquier Customer Sales Order.
--
-- ORDEN: antes o despues de publicar la web, da igual. Sin ella, la web no ofrece el tipo nuevo. Idempotente. Sin begin/commit
-- propios.

alter table public.deliveries add column if not exists customer_pickup boolean not null default false;

comment on column public.deliveries.customer_pickup is '474: el cliente la recoge en la tienda (Sales Order for Customer Pickup). Sin dia, chofer ni ruta.';

create or replace function public.guard_recoge_cliente()
  returns trigger language plpgsql security definer set search_path = public as $$
begin
  if TG_OP = 'UPDATE' and NEW.customer_pickup is distinct from OLD.customer_pickup and OLD.stage <> 'draft'
     and auth.uid() is not null and coalesce(public.current_user_role(), '') <> 'admin' then
    raise exception 'PICKUP_FIXED: whether the customer picks it up is decided while the order is a draft';
  end if;
  if not NEW.customer_pickup then return NEW; end if;
  if coalesce(btrim(NEW.assigned_driver), '') <> '' or NEW.plan_rank is not null then
    raise exception 'PICKUP_NO_ROUTE: the customer picks this order up at the store: it gets no driver and no route';
  end if;
  if NEW.stage not in ('delivered', 'canceled') and NEW.delivery_date is not null then
    if TG_OP = 'UPDATE' and OLD.stage = 'delivered' then
      NEW.delivery_date := null; -- se deshizo: el dia lo habia puesto la entrega
    else
      raise exception 'PICKUP_NO_DATE: the customer picks this order up at the store: it is not scheduled';
    end if;
  end if;
  return NEW;
end $$;

revoke execute on function public.guard_recoge_cliente() from public, anon;
grant execute on function public.guard_recoge_cliente() to authenticated, service_role;

drop trigger if exists deliveries_guard_recoge_cliente on public.deliveries;
create trigger deliveries_guard_recoge_cliente
  before insert or update of customer_pickup, stage, delivery_date, assigned_driver, plan_rank on public.deliveries
  for each row execute function public.guard_recoge_cliente();

CREATE OR REPLACE FUNCTION public.cupo_de_dias_calc(p_desde date, p_hasta date, p_excluir uuid DEFAULT NULL::uuid, p_condado text DEFAULT NULL::text)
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
       -- 375: solo los choferes del condado pedido (el de su tienda base). Sin condado, toda la compañía.
       and (p_condado is null or public.condado_del_chofer(cd.id) = p_condado)
       -- 369: un chofer con tiempo libre APROBADO (vacaciones o enfermedad) ese día no cuenta, salvo que el admin lo
       -- haya puesto a trabajar ese día a mano (delivery_driver_day.works = true: la excepción del día manda).
       and (not exists (select 1 from clockin.time_off_requests t
                         where t.employee_id = cd.id and t.status = 'approved' and t.type in ('vacation','sick')
                           and d between t.start_date and t.end_date
                           -- revisada de verdad: con revisor, y no aprobada por la misma persona (salvo admin)
                           and t.reviewed_by is not null
                           and (t.reviewed_by <> t.employee_id
                                or exists (select 1 from public.profiles r where r.id = t.reviewed_by and r.role = 'admin')))
            or exists (select 1 from public.delivery_driver_day x where x.day = d and x.driver_id = cd.id and x.works));
    -- un chofer sin fila de tope usa el de la flota (9 órdenes, 200 mi)
    select cap_ordenes + coalesce(sum(floor(9 * f)), 0), cap_millas + coalesce(round(sum(200 * f), 1), 0)
      into cap_ordenes, cap_millas
      from public.choferes_del_dia(d) cd(id) where not exists (select 1 from public.driver_day_capacity c where c.driver_id = cd.id)
       and (p_condado is null or public.condado_del_chofer(cd.id) = p_condado)  -- 375
       -- 369: un chofer con tiempo libre APROBADO (vacaciones o enfermedad) ese día no cuenta, salvo que el admin lo
       -- haya puesto a trabajar ese día a mano (delivery_driver_day.works = true: la excepción del día manda).
       and (not exists (select 1 from clockin.time_off_requests t
                         where t.employee_id = cd.id and t.status = 'approved' and t.type in ('vacation','sick')
                           and d between t.start_date and t.end_date
                           -- revisada de verdad: con revisor, y no aprobada por la misma persona (salvo admin)
                           and t.reviewed_by is not null
                           and (t.reviewed_by <> t.employee_id
                                or exists (select 1 from public.profiles r where r.id = t.reviewed_by and r.role = 'admin')))
            or exists (select 1 from public.delivery_driver_day x where x.day = d and x.driver_id = cd.id and x.works));
    cap_minutos := turno * choferes;
    select count(*), coalesce(round(sum(m), 1), 0), coalesce(sum(round(m / 45.0 * 60 + 20)), 0)::int
      into usado_ordenes, usado_millas, usado_minutos
      from (select 2 * coalesce(nullif(x.route_miles, 0), 12) m from public.deliveries x
             where x.delivery_date = d and x.stage not in ('canceled','rejected','draft')
               and not coalesce(x.is_training, false) and (p_excluir is null or x.id <> p_excluir)
               and not x.customer_pickup -- 474: el cliente la recoge en la tienda; no usa camión
               -- 375: solo las órdenes del condado pedido (el de su tienda de recogida; si no, la que vendió)
               and (p_condado is null or public.condado_de_orden(x.pickup_name, x.store) = p_condado)) t;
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

CREATE OR REPLACE FUNCTION public.rutas_del_dia(p_fecha date)
 RETURNS TABLE(id uuid, order_no bigint, order_code text, order_suffix text, stage text, assigned_driver text, route_seq integer, pickup_seq numeric, load_no integer, actual_pallets numeric, est_pallets numeric, store text, store_lat double precision, store_lng double precision, delivery_lat double precision, delivery_lng double precision, delivery_city text, delivery_windows text, delivery_date date, delivery_duration text, pickup_duration text, pod_delivered_at timestamp with time zone, pickup_gps_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  hoy date := (now() at time zone 'America/Chicago')::date;
begin
  -- Solo quien tiene el modulo de entregas (o es admin). Sin sesion, `auth.uid()` es null y esto es falso.
  if not coalesce((select public.has_deliveries_access()), false) then
    raise exception 'rutas_del_dia: requires the deliveries module' using errcode = '42501';
  end if;
  -- La ruta del dia, no un historial.
  if p_fecha is null or p_fecha < hoy - 7 or p_fecha > hoy + 7 then
    return;
  end if;
  return query
    select d.id, d.order_no, d.order_code, d.order_suffix, d.stage, d.assigned_driver, d.route_seq, d.pickup_seq, d.load_no,
           d.actual_pallets, d.est_pallets, d.store,
           t.lat, t.lng,
           d.delivery_lat, d.delivery_lng,
           public.ciudad_de_la_direccion(d.delivery_address),
           d.delivery_windows, d.delivery_date, d.delivery_duration, d.pickup_duration, d.pod_delivered_at, d.pickup_gps_at
      from public.deliveries d
      left join lateral (
        select nullif(s ->> 'lat', '')::double precision as lat, nullif(s ->> 'lng', '')::double precision as lng
          from public.settings st, jsonb_array_elements(coalesce(st.stores, '[]'::jsonb)) s
         where st.id = 1
           and btrim(coalesce(d.store, '')) <> ''
           and lower(btrim(s ->> 'name')) = lower(btrim(d.store))
         limit 1
      ) t on true
     where d.delivery_date = p_fecha
       and not d.is_training
       and not d.customer_pickup -- 474
       and d.stage not in ('draft', 'rejected', 'canceled')
     order by d.assigned_driver nulls last, d.route_seq nulls last, d.order_no;
end;
$function$;

do $chk$
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'deliveries' and column_name = 'customer_pickup' and is_nullable = 'NO') then
    raise exception '474: falta deliveries.customer_pickup';
  end if;
  if not exists (select 1 from pg_trigger where tgrelid = 'public.deliveries'::regclass and tgname = 'deliveries_guard_recoge_cliente' and tgenabled = 'O') then
    raise exception '474: falta el disparador o esta apagado';
  end if;
  if position('x.customer_pickup' in pg_get_functiondef('public.cupo_de_dias_calc(date, date, uuid, text)'::regprocedure)) = 0
     or position('d.customer_pickup' in pg_get_functiondef('public.rutas_del_dia(date)'::regprocedure)) = 0 then
    raise exception '474: el cupo o la ruta del dia no quedaron como debian';
  end if;
  if has_function_privilege('anon', 'public.guard_recoge_cliente()', 'execute') then
    raise exception '474: anon puede ejecutar la funcion (303)';
  end if;
end $chk$;

-- ---------------------------------------------------------------------------
-- Para deshacer (en este orden; antes, terminar o anular las que esten abiertas: sin la columna serian entregas sin direccion):
--   drop trigger deliveries_guard_recoge_cliente on public.deliveries; drop function public.guard_recoge_cliente();
--   volver a crear cupo_de_dias_calc y rutas_del_dia sin las lineas "-- 474";
--   alter table public.deliveries drop column customer_pickup;
--   delete from public.schema_migrations where name = '474_recoge_el_cliente.sql';
-- ---------------------------------------------------------------------------

-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('474_recoge_el_cliente.sql', '57fd524484e0bc0353cd4ae04ecacdbf875b7e485ff7d83a68911032a64ece27') on conflict (name) do nothing;
