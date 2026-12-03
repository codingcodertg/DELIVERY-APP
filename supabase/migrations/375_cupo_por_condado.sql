-- 375: cupo por condado (Roberto, admin, 2026-12-03: «The daily limit is shared with Hidalgo county stores. Cameron County
-- has its own.»). Hasta la 369 el cupo del día era UNA bolsa para toda la compañía; ahora hay una por condado:
--  * Condado de una tienda: Cameron = RDZ Brownsville (código BRO) y cualquier tienda cuyo nombre o dirección (Ajustes →
--    settings.stores) diga Brownsville / Harlingen / San Benito / Cameron. Todo lo demás (Pharr, Edinburg, McAllen,
--    Weslaco, Mission…) es Hidalgo. La regla vive SOLO en condado_de_tienda (y su espejo src/lib/condado.ts).
--  * Un chofer cuenta en el condado de su tienda base (driver_settings.base_store; si no, la de su perfil).
--  * Una orden cuenta en el condado de su tienda de RECOGIDA (pickup_name, si es una tienda de Ajustes); si no, la que
--    vendió (store).
--  * cupo_de_dias_calc / cupo_de_dias reciben p_condado ('Hidalgo' | 'Cameron'). Sin él (null) cuentan toda la compañía,
--    como antes: así los clientes viejos siguen funcionando mientras se publica.
--  * El disparador bloquea un día solo cuando el condado DE ESA ORDEN está lleno o sin choferes.
--
-- Re-crea las tres funciones desde su definición VIVA (2026-12-03: calc con el filtro de la 369, el disparador con la línea
-- de la 364). Cambia la firma de las dos de cupo: se borran las viejas y se re-dan los mismos permisos (calc sin permiso a
-- clientes; cupo_de_dias solo authenticated).

create or replace function public.condado_de_tienda(p_tienda text) returns text
language sql stable security definer set search_path = public as $$
  select case
    when p_tienda is null or btrim(p_tienda) = '' then 'Hidalgo'
    when upper(btrim(p_tienda)) = 'BRO' then 'Cameron'
    when (p_tienda || ' ' || coalesce((
            select s->>'address' from public.settings st, jsonb_array_elements(coalesce(st.stores, '[]'::jsonb)) s
             where s->>'name' = p_tienda limit 1), ''))
         ~* '(brownsville|harlingen|san benito|cameron)' then 'Cameron'
    else 'Hidalgo'
  end
$$;
-- Solo para las funciones security definer de esta migración: ningún cliente la llama (la app usa src/lib/condado.ts).
revoke all on function public.condado_de_tienda(text) from public, anon, authenticated;

-- La orden: la tienda de recogida si es una tienda de Ajustes (un proveedor como «DALTILE» no lo es); si no, la que vendió.
create or replace function public.condado_de_orden(p_recogida text, p_vendida text) returns text
language sql stable security definer set search_path = public as $$
  select public.condado_de_tienda(case
    when exists (select 1 from public.settings st, jsonb_array_elements(coalesce(st.stores, '[]'::jsonb)) s
                  where s->>'name' = p_recogida) then p_recogida
    when nullif(btrim(coalesce(p_vendida, '')), '') is not null then p_vendida
    else p_recogida
  end)
$$;
-- Solo para las funciones security definer de esta migración: ningún cliente la llama (la app usa src/lib/condado.ts).
revoke all on function public.condado_de_orden(text, text) from public, anon, authenticated;

-- El chofer: su tienda base (la misma regla que tiendaBaseDelChofer: Ajustes → Rutas, si no la del perfil).
create or replace function public.condado_del_chofer(p_chofer uuid) returns text
language sql stable security definer set search_path = public as $$
  select public.condado_de_tienda((
    select coalesce(nullif(btrim(ds.base_store), ''), p.store)
      from public.profiles p left join public.driver_settings ds on ds.profile_id = p.id
     where p.id = p_chofer))
$$;
-- Solo para las funciones security definer de esta migración: ningún cliente la llama (la app usa src/lib/condado.ts).
revoke all on function public.condado_del_chofer(uuid) from public, anon, authenticated;

-- Firma nueva: fuera las de tres argumentos (si no, una llamada con tres quedaría ambigua).
drop function if exists public.cupo_de_dias(date, date, uuid);
drop function if exists public.cupo_de_dias_calc(date, date, uuid);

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
revoke all on function public.cupo_de_dias_calc(date, date, uuid, text) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.cupo_de_dias(p_desde date, p_hasta date, p_excluir uuid DEFAULT NULL::uuid, p_condado text DEFAULT NULL::text)
 RETURNS TABLE(day date, estado text, motivo text, nota text, choferes integer, quedan integer, cap_ordenes integer, cap_millas numeric, cap_minutos integer, usado_ordenes integer, usado_millas numeric, usado_minutos integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare rol text; adm boolean := false;
begin
  select p.role into rol from public.profiles p where p.id = auth.uid();
  if auth.uid() is null or rol is null or rol not in ('sales','manager','logistics','admin') then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  adm := rol = 'admin';
  if p_excluir is not null and not exists (
       select 1 from public.deliveries x
        where x.id = p_excluir
          and (rol <> 'sales' or x.created_by = auth.uid() or x.assigned_sales_rep = auth.uid())) then
    p_excluir := null;
  end if;
  return query
    select c.day, c.estado, c.motivo, case when adm then c.nota end, case when adm then c.choferes end, c.quedan,
      case when adm then c.cap_ordenes end, case when adm then c.cap_millas end, case when adm then c.cap_minutos end,
      case when adm then c.usado_ordenes end, case when adm then c.usado_millas end, case when adm then c.usado_minutos end
    from public.cupo_de_dias_calc(p_desde, p_hasta, p_excluir, p_condado) c;  -- 375: por condado
end $function$;
revoke all on function public.cupo_de_dias(date, date, uuid, text) from public, anon;
grant execute on function public.cupo_de_dias(date, date, uuid, text) to authenticated;

CREATE OR REPLACE FUNCTION public.bloquea_dia_sin_cupo()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r record; nuevo numeric; sig date; solo_millas boolean := false;
  cond text; cambia_condado boolean := false; conds text[]; c_ text;  -- 375
begin
  if new.delivery_date is null or auth.uid() is null then return new; end if;
  if new.stage in ('canceled','rejected','draft') or coalesce(new.is_training, false) then return new; end if;
  -- En la calle (picked_up / delivered): solo se salta en un UPDATE de una orden que YA ocupaba cupo ese día (etapa previa
  -- contada, misma fecha, no de práctica). Un alta, o un salto desde borrador/anulada/rechazada, pasa por el tope.
  -- 375: el cupo es del condado de la orden (tienda de recogida; si no, la que vendió). Cambiarla de condado es como
  -- cambiarla de día: pasa por el tope del condado nuevo.
  cond := public.condado_de_orden(new.pickup_name, new.store);
  if tg_op = 'UPDATE' then
    cambia_condado := cond is distinct from public.condado_de_orden(old.pickup_name, old.store);
  end if;
  if tg_op = 'UPDATE' and new.stage in ('picked_up','delivered') and not cambia_condado
     and old.stage in ('pending','approved','fulfilling','ready','picked_up','delivered')
     and not coalesce(old.is_training, false)
     and new.delivery_date is not distinct from old.delivery_date then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    if new.delivery_date is not distinct from old.delivery_date and not cambia_condado
       and old.stage not in ('canceled','rejected','draft')
       and not coalesce(old.is_training, false) then
      -- misma fecha, ya ocupaba cupo: solo cuenta si le suben las millas
      if coalesce(new.route_miles, 0) <= coalesce(old.route_miles, 0) then return new; end if;
      solo_millas := true;
    end if;
  end if;
  -- 375, falla cerrada: si NI la recogida NI la que vendió son tiendas de Ajustes (texto libre), no se sabe el condado y
  -- no se da por Hidalgo: se miran los DOS y basta que uno esté lleno o cerrado para bloquear. Tiendas conocidas: solo el suyo.
  if exists (select 1 from public.settings st, jsonb_array_elements(coalesce(st.stores, '[]'::jsonb)) s
              where s->>'name' in (new.pickup_name, new.store)) then
    conds := array[cond];
  else
    conds := array['Cameron', 'Hidalgo'];  -- siempre en este orden: los candados se toman igual en todas las sesiones
  end if;
  foreach c_ in array conds loop
    perform pg_advisory_xact_lock(hashtext('cupo_del_dia:' || new.delivery_date::text || ':' || c_));
  end loop;
  if public.current_user_role() = 'admin' then return new; end if;  -- 364: el admin pasa días llenos y cerrados (364:)
  foreach cond in array conds loop
  select * into r from public.cupo_de_dias_calc(new.delivery_date, new.delivery_date, new.id, cond);
  if r.estado = 'cerrado' and not solo_millas then
    select min(c.day) into sig from public.cupo_de_dias_calc(new.delivery_date + 1, new.delivery_date + 60, new.id, cond) c where c.estado = 'abierto';
    raise exception 'Day % is closed for deliveries (% County). Next available day: %.', to_char(new.delivery_date,'Mon DD'), cond, coalesce(to_char(sig,'Mon DD'),'none')
      using errcode = 'P0001';
  end if;
  if r.estado = 'cerrado' then continue; end if;  -- solo millas en un día cerrado: como antes, pasa
  nuevo := 2 * coalesce(nullif(new.route_miles, 0), 12);
  if r.usado_ordenes + 1 > r.cap_ordenes or r.usado_millas + nuevo > r.cap_millas
     or r.usado_minutos + round(nuevo / 45.0 * 60 + 20) > r.cap_minutos then
    select min(c.day) into sig from public.cupo_de_dias_calc(new.delivery_date + 1, new.delivery_date + 60, new.id, cond) c where c.estado = 'abierto';
    raise exception 'Day % is full for deliveries (% County). Next available day: %.', to_char(new.delivery_date,'Mon DD'), cond, coalesce(to_char(sig,'Mon DD'),'none')
      using errcode = 'P0001';
  end if;
  end loop;
  return new;
end $function$;

-- Cambiar la tienda de recogida o la que vendió puede mover la orden de condado: el disparador también mira esas columnas.
drop trigger if exists bloquea_dia_sin_cupo on public.deliveries;
create trigger bloquea_dia_sin_cupo before insert or update of delivery_date, stage, is_training, route_miles, pickup_name, store
  on public.deliveries for each row execute function public.bloquea_dia_sin_cupo();

do $chk$ begin
  if public.condado_de_tienda('RDZ Brownsville') <> 'Cameron' or public.condado_de_tienda('BRO') <> 'Cameron'
     or public.condado_de_tienda('RDZ Pharr') <> 'Hidalgo' or public.condado_de_tienda(null) <> 'Hidalgo' then
    raise exception '375: condado_de_tienda no da lo esperado';
  end if;
  if has_function_privilege('authenticated', 'public.cupo_de_dias_calc(date, date, uuid, text)', 'execute') then
    raise exception '375: cupo_de_dias_calc quedó abierta a clientes';
  end if;
  if has_function_privilege('anon', 'public.cupo_de_dias(date, date, uuid, text)', 'execute')
     or not has_function_privilege('authenticated', 'public.cupo_de_dias(date, date, uuid, text)', 'execute') then
    raise exception '375: permisos de cupo_de_dias mal';
  end if;
  if not exists (select 1 from pg_proc where proname = 'cupo_de_dias_calc' and prosrc like '%369:%' and prosrc like '%375:%') then
    raise exception '375: cupo_de_dias_calc perdió el filtro de la 369 o no tiene el del condado';
  end if;
  if not exists (select 1 from pg_proc where proname = 'bloquea_dia_sin_cupo' and prosrc like '%364:%' and prosrc like '%375:%') then
    raise exception '375: bloquea_dia_sin_cupo perdió la línea de la 364 o no tiene la del condado';
  end if;
  if has_function_privilege('authenticated', 'public.condado_de_tienda(text)', 'execute')
     or has_function_privilege('authenticated', 'public.condado_de_orden(text, text)', 'execute')
     or has_function_privilege('authenticated', 'public.condado_del_chofer(uuid)', 'execute')
     or has_function_privilege('anon', 'public.condado_de_orden(text, text)', 'execute') then
    raise exception '375: las funciones de condado quedaron abiertas a clientes';
  end if;
  if not exists (select 1 from pg_proc where proname = 'bloquea_dia_sin_cupo'
                   and prosrc like '%array[''Cameron'', ''Hidalgo'']%' and prosrc like '%foreach cond in array conds%') then
    raise exception '375: el disparador no falla cerrado con tiendas desconocidas';
  end if;
end $chk$;

notify pgrst, 'reload schema';
-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('375_cupo_por_condado.sql', '5867da3934b326aa5f2400158cff2180708ec2325d7e539cb8282e84f64f683d') on conflict (name) do nothing;
