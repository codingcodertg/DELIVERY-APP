-- 362: calendario de choferes y cupo por día (el dueño, 2026-12-01: «EL CALENDARIO LO ARMA ADMIN ONLY»).
--
-- Quién trabaja cada fecha = patrón de la semana (delivery_driver_week) + excepciones del día (delivery_driver_day).
-- Domingo siempre cerrado. Un día sin choferes = cerrado. Los días cerrados a mano siguen en delivery_closed_days (361).
-- Cupo de un chofer (driver_day_capacity): órdenes y millas al día, sembrados con el p80 histórico (ver el informe del
-- PR). El día se llena con el primer tope que se acabe: órdenes, millas (route_miles × 2) o minutos de turno.
-- La misma cuenta está en src/lib/cupo-del-dia.ts: si cambia una constante, cambia en los dos.
--
-- Constantes: turno 570 min (lun–vie 8:30–18:00), 450 (sáb 8:30–16:00); 45 mph; 20 min por parada; 12 mi de ida por
-- defecto. Las etapas canceled / rejected / draft y las órdenes de práctica no ocupan cupo.

create table if not exists public.delivery_driver_week (
  dow smallint not null check (dow between 1 and 6),
  driver_id uuid not null references public.profiles(id) on delete cascade,
  primary key (dow, driver_id)
);
create table if not exists public.delivery_driver_day (
  day date not null,
  driver_id uuid not null references public.profiles(id) on delete cascade,
  works boolean not null,
  set_by uuid default auth.uid(),
  set_at timestamptz not null default now(),
  primary key (day, driver_id)
);
create table if not exists public.driver_day_capacity (
  driver_id uuid primary key references public.profiles(id) on delete cascade,
  max_orders integer not null check (max_orders >= 0),
  max_miles numeric not null check (max_miles >= 0),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);

do $$ declare t text; begin
  foreach t in array array['delivery_driver_week','delivery_driver_day','driver_day_capacity'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t||'_read', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.is_admin())', t||'_read', t);
    execute format('drop policy if exists %I on public.%I', t||'_admin', t);
    execute format('create policy %I on public.%I for all to authenticated using (public.is_admin()) with check (public.is_admin())', t||'_admin', t);
  end loop;
end $$;

-- Los días cerrados ahora también los maneja el admin desde el calendario.
drop policy if exists closed_days_admin on public.delivery_closed_days;
create policy closed_days_admin on public.delivery_closed_days for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- Semilla: sin ella, aplicar esta migración cerraría todos los días (sin choferes = cerrado). Lun–sáb, los choferes
-- enrutables de hoy; el admin lo ajusta en el calendario.
insert into public.delivery_driver_week(dow, driver_id)
select g.dow, ds.profile_id
from public.driver_settings ds
join public.profiles p on p.id = ds.profile_id and p.left_at is null
cross join generate_series(1, 6) as g(dow)
where ds.routable
on conflict do nothing;

-- Topes por chofer: p80 de los días entregados (29 sep – 30 nov 2026). Steven tiene solo 8 días: tope de flota.
insert into public.driver_day_capacity(driver_id, max_orders, max_miles)
select ds.profile_id,
  case p.full_name when 'Julio Jijon' then 10 when 'Ernesto Castillo' then 9 when 'Maximo Garza' then 6 else 9 end,
  case p.full_name when 'Julio Jijon' then 208 when 'Ernesto Castillo' then 199 when 'Maximo Garza' then 329 else 200 end
from public.driver_settings ds join public.profiles p on p.id = ds.profile_id
where ds.routable
on conflict (driver_id) do nothing;

create or replace function public.choferes_del_dia(p_day date) returns setof uuid
language sql stable security definer set search_path = public as $$
  select w.driver_id from public.delivery_driver_week w
   where extract(isodow from p_day) between 1 and 6 and w.dow = extract(isodow from p_day)::int
     and not exists (select 1 from public.delivery_driver_day x where x.day = p_day and x.driver_id = w.driver_id and not x.works)
  union
  select x.driver_id from public.delivery_driver_day x
   where x.day = p_day and x.works and extract(isodow from p_day) between 1 and 6
$$;

-- Cupo de un rango de días. Security definer: ventas solo ve SUS órdenes (RLS) y así el cupo nunca se le llenaría.
-- Devuelve números, no órdenes. p_excluir = la propia orden al editarla.
-- Cálculo interno (sin permiso para clientes): lo usan el disparador y la envoltura pública de abajo.
create or replace function public.cupo_de_dias_calc(p_desde date, p_hasta date, p_excluir uuid default null)
returns table(day date, estado text, motivo text, nota text, choferes int,
              cap_ordenes int, cap_millas numeric, cap_minutos int,
              usado_ordenes int, usado_millas numeric, usado_minutos int)
language plpgsql stable security definer set search_path = public as $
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
      from public.choferes_del_dia(d) cd(id) left join public.driver_day_capacity c on c.driver_id = cd.id;
    -- un chofer sin fila de tope usa el de la flota (9 órdenes, 200 mi)
    select cap_ordenes + coalesce(sum(floor(9 * f)), 0), cap_millas + coalesce(round(sum(200 * f), 1), 0)
      into cap_ordenes, cap_millas
      from public.choferes_del_dia(d) cd(id) where not exists (select 1 from public.driver_day_capacity c where c.driver_id = cd.id);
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
    return next;
    d := d + 1;
  end loop;
end $$;
revoke all on function public.cupo_de_dias_calc(date, date, uuid) from public, anon, authenticated;

-- ¿Ve quien llama esta orden con SU RLS? Security invoker a propósito: así p_excluir no sirve de oráculo.
create or replace function public.cupo_puede_ver_orden(p_id uuid) returns boolean
language sql stable security invoker set search_path = public as $
  select exists (select 1 from public.deliveries d where d.id = p_id)
$;
revoke all on function public.cupo_puede_ver_orden(uuid) from public, anon;
grant execute on function public.cupo_puede_ver_orden(uuid) to authenticated;

-- Envoltura pública: solo quien agenda órdenes (ventas, gerente, logística, admin). Fuera del admin, solo estado y cuántas
-- órdenes caben (`quedan`, con una orden media de 24 mi / 52 min); los totales crudos van en null.
create or replace function public.cupo_de_dias(p_desde date, p_hasta date, p_excluir uuid default null)
returns table(day date, estado text, motivo text, nota text, choferes int, quedan int,
              cap_ordenes int, cap_millas numeric, cap_minutos int,
              usado_ordenes int, usado_millas numeric, usado_minutos int)
language plpgsql stable security definer set search_path = public as $
declare rol text := public.current_user_role(); adm boolean;
begin
  if auth.uid() is null or coalesce(rol, '') not in ('sales','manager','logistics','admin') then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  adm := rol = 'admin';
  -- La función corre como su dueño, pero el chequeo de abajo corre con el RLS de quien llama (security invoker).
  if p_excluir is not null and not public.cupo_puede_ver_orden(p_excluir) then p_excluir := null; end if;
  return query
    select c.day, c.estado, c.motivo, case when adm then c.nota end, case when adm then c.choferes end,
      case when c.estado = 'abierto' then greatest(1, least(c.cap_ordenes - c.usado_ordenes,
        floor((c.cap_millas - c.usado_millas) / 24)::int, (c.cap_minutos - c.usado_minutos) / 52)) else 0 end,
      case when adm then c.cap_ordenes end, case when adm then c.cap_millas end, case when adm then c.cap_minutos end,
      case when adm then c.usado_ordenes end, case when adm then c.usado_millas end, case when adm then c.usado_minutos end
    from public.cupo_de_dias_calc(p_desde, p_hasta, p_excluir) c;
end $;
revoke all on function public.cupo_de_dias(date, date, uuid) from public, anon;
grant execute on function public.cupo_de_dias(date, date, uuid) to authenticated;

-- El tope en la base. Se mira cuando la orden entra a ocupar cupo o cambia lo que ocupa: alta, fecha nueva, sale de
-- borrador / anulada / rechazada, deja de ser de práctica, o le suben las millas.
--  * Día cerrado (domingo, cerrado a mano, sin choferes): bloquea a TODOS los roles.
--  * Día lleno: bloquea a todos menos admin.
--  * picked_up / delivered: solo se saltan si la orden ya ocupaba cupo ese día (el chofer que entrega no se topa con esto);
--    un alta directa en esas etapas o un salto desde borrador sí pasa por el tope.
--  * Sin sesión (cron, llave de servicio): no se mira.
create or replace function public.bloquea_dia_sin_cupo() returns trigger
language plpgsql security definer set search_path = public as $
declare r record; nuevo numeric; sig date; solo_millas boolean := false;
begin
  if new.delivery_date is null or auth.uid() is null then return new; end if;
  if new.stage in ('canceled','rejected','draft') or coalesce(new.is_training, false) then return new; end if;
  -- En la calle (picked_up / delivered): solo se salta en un UPDATE de una orden que YA ocupaba cupo ese día (etapa previa
  -- contada, misma fecha, no de práctica). Un alta, o un salto desde borrador/anulada/rechazada, pasa por el tope.
  if tg_op = 'UPDATE' and new.stage in ('picked_up','delivered')
     and old.stage in ('pending','approved','fulfilling','ready','picked_up','delivered')
     and not coalesce(old.is_training, false)
     and new.delivery_date is not distinct from old.delivery_date then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    if new.delivery_date is not distinct from old.delivery_date
       and old.stage not in ('canceled','rejected','draft')
       and not coalesce(old.is_training, false) then
      -- misma fecha, ya ocupaba cupo: solo cuenta si le suben las millas
      if coalesce(new.route_miles, 0) <= coalesce(old.route_miles, 0) then return new; end if;
      solo_millas := true;
    end if;
  end if;
  perform pg_advisory_xact_lock(hashtext('cupo_del_dia:' || new.delivery_date::text));
  select * into r from public.cupo_de_dias_calc(new.delivery_date, new.delivery_date, new.id);
  if r.estado = 'cerrado' and not solo_millas then
    select min(c.day) into sig from public.cupo_de_dias_calc(new.delivery_date + 1, new.delivery_date + 60, new.id) c where c.estado = 'abierto';
    raise exception 'Day % is closed for deliveries. Next available day: %.', to_char(new.delivery_date,'Mon DD'), coalesce(to_char(sig,'Mon DD'),'none')
      using errcode = 'P0001';
  end if;
  if public.current_user_role() = 'admin' or r.estado = 'cerrado' then return new; end if;
  nuevo := 2 * coalesce(nullif(new.route_miles, 0), 12);
  if r.usado_ordenes + 1 > r.cap_ordenes or r.usado_millas + nuevo > r.cap_millas
     or r.usado_minutos + round(nuevo / 45.0 * 60 + 20) > r.cap_minutos then
    select min(c.day) into sig from public.cupo_de_dias_calc(new.delivery_date + 1, new.delivery_date + 60, new.id) c where c.estado = 'abierto';
    raise exception 'Day % is full for deliveries. Next available day: %.', to_char(new.delivery_date,'Mon DD'), coalesce(to_char(sig,'Mon DD'),'none')
      using errcode = 'P0001';
  end if;
  return new;
end $;

drop trigger if exists bloquea_dia_sin_cupo on public.deliveries;
create trigger bloquea_dia_sin_cupo before insert or update of delivery_date, stage, is_training, route_miles on public.deliveries
  for each row execute function public.bloquea_dia_sin_cupo();

notify pgrst, 'reload schema';
