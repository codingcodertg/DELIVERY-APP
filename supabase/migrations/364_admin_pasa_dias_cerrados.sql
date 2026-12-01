-- 364: el admin puede poner o mover órdenes en días cerrados (el dueño, 2026-12-01: «admin sí puede hacer lo que él quiera»).
-- Re-crea las dos funciones desde su definición VIVA y solo añade la salida del admin.
CREATE OR REPLACE FUNCTION public.bloquea_dia_sin_cupo()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  if public.current_user_role() = 'admin' then return new; end if;  -- 364: el admin pasa días llenos y cerrados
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
end $function$
;

CREATE OR REPLACE FUNCTION public.bloquea_dia_cerrado()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if public.current_user_role() = 'admin' then return new; end if;  -- 364: el admin pasa días cerrados
  if new.delivery_date is not null
     and (tg_op = 'INSERT' or new.delivery_date is distinct from old.delivery_date)
     and exists (select 1 from public.delivery_closed_days c where c.day = new.delivery_date) then
    raise exception 'Day % is closed for deliveries. Pick the next available day.', to_char(new.delivery_date,'Mon DD')
      using errcode = 'P0001';
  end if;
  return new;
end $function$
;
