-- 440 — INICIAR DEVOLUCIÓN de una orden ya entregada (cliente o Intertienda).
--
-- El dueño, 2026-12-26: «hasta para intertiendas créame la opción de iniciar devolución: hoy se entregó un producto
-- equivocado a Pharr y se ocupa ir a recogerlo y devolverlo a McAllen… y así como Transfer la inicial, que sea DE-1234».
--
-- Una devolución es una ORDEN NUEVA (tipo Transfer: sin venta, sin factura, sin tarifa y sin avisos al cliente) que recoge
-- donde se entregó la original y la deja en una tienda de Ajustes. La original no cambia. NO es:
--   · «Regresar a tienda» (311): lo que NO se entregó;
--   · el cambio con regreso (367) ni su Transfer de seguimiento (371, return_of): el mismo viaje, otra marca.
--
-- Columnas nuevas en deliveries (la etiqueta se arma con ellas: el chofer puede no ver la original):
--   devolucion_de       la orden original (null si la original se borra)
--   devolucion_num      1, 2, 3…: la marca «esto es una devolución» y su ordinal
--   devolucion_factura  la factura con la que se nombraba la original («DE-170059»); sin factura, null
--   devolucion_motivo   wrong_product | damaged | customer_returned | wrong_quantity | other
--   devolucion_nota     la nota (obligatoria con «other»)
-- El código (order_code) es «DE-» + el de la original (DE-FZ487; la segunda, DE-FZ487-2): así sale bien en todas partes.
--
-- iniciar_devolucion(...): SECURITY DEFINER, un solo paso. Quién: puede_relevo() (admin, logística y route_plan) o
-- gerente/office; nunca un chofer. Solo órdenes que ya puede leer.
--
-- guard_delivery_stage NO SE RECREA. Un INSERT aprobado de logística no pasa por él, así que esta función usa la puerta que
-- la 371 ya dejó abierta para inserciones hechas por el servidor (order_type Transfer + return_of = rtg.traslado_regreso).
-- El trigger nuevo deliveries_guard_zz_devolucion, que corre DESPUÉS del guard, vacía return_of: la fila guardada nunca lo
-- lleva, así que no se confunde con el Transfer de la 371 ni choca con deliveries_return_of_uniq.
--
-- DESHACER:
--   drop function public.iniciar_devolucion(uuid, text, text, numeric, date, uuid, text, boolean);
--   drop trigger deliveries_guard_zz_devolucion on public.deliveries; drop function public.guard_devolucion();
--   drop index public.deliveries_devolucion_de_idx;
--   (las columnas se pueden quedar: sin la función nadie las llena. Quitarlas pierde el enlace de las devoluciones hechas.)
--   delete from public.schema_migrations where name = '440_iniciar_devolucion.sql';
-- NO se aplica desde la rama: la aplica el dueño/Claude tras revisar.

-- La puerta de la 371 tiene que estar en el guard VIVO: sin ella, logística no podría crear la devolución.
do $pre$
declare src text;
begin
  select prosrc into src from pg_proc where oid = to_regprocedure('public.guard_delivery_stage()');
  if src is null or src !~ 'NEW\.return_of is not null and NEW\.order_type = ''Transfer''' or src !~ 'rtg\.traslado_regreso' then
    raise exception '440: guard_delivery_stage no lleva la puerta de la 371; no aplicar sin revisar';
  end if;
  if to_regprocedure('public.puede_relevo()') is null or to_regprocedure('public.tiendas_visibles()') is null then
    raise exception '440: faltan puede_relevo() o tiendas_visibles()';
  end if;
end $pre$;

alter table public.deliveries
  add column if not exists devolucion_de uuid references public.deliveries(id) on delete set null,
  add column if not exists devolucion_num smallint,
  add column if not exists devolucion_factura text,
  add column if not exists devolucion_motivo text,
  add column if not exists devolucion_nota text;

alter table public.deliveries drop constraint if exists deliveries_devolucion_ck;
alter table public.deliveries add constraint deliveries_devolucion_ck check (
  (devolucion_num is null and devolucion_de is null and devolucion_factura is null and devolucion_motivo is null and devolucion_nota is null)
  or (devolucion_num >= 1 and devolucion_motivo in ('wrong_product', 'damaged', 'customer_returned', 'wrong_quantity', 'other')));

create index if not exists deliveries_devolucion_de_idx on public.deliveries (devolucion_de) where devolucion_de is not null;

-- ---------------------------------------------------------------------------
-- El guard de la devolución. Va DESPUÉS de deliveries_guard_stage (los BEFORE corren por orden alfabético).
-- ---------------------------------------------------------------------------
create or replace function public.guard_devolucion()
  returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- «DE-…» está RESERVADO para las devoluciones: sin la marca, nadie estrena ese código. Solo al crear o al cambiar el
  -- código: una fila de antes que ya lo tuviera se sigue guardando. (Producción, 2026-12-26: ninguna de 2068.)
  if NEW.order_code ~* '^\s*DE-' and NEW.devolucion_num is null then
    if TG_OP = 'INSERT' or (OLD.devolucion_num is null and NEW.order_code is distinct from OLD.order_code) then
      raise exception 'DEVOLUCION_CODIGO: order codes starting with DE- are reserved for returns';
    end if;
  end if;
  if TG_OP = 'INSERT' then
    if NEW.devolucion_num is null and NEW.devolucion_de is null and NEW.devolucion_factura is null
       and NEW.devolucion_motivo is null and NEW.devolucion_nota is null then
      return NEW;
    end if;
    if NEW.devolucion_de is not null and current_setting('rtg.devolucion', true) = NEW.devolucion_de::text then
      NEW.return_of := null; -- solo servía para la puerta de la 371
    elsif auth.uid() is not null and not (NEW.order_suffix is not null and exists (
        -- Una carga de una devolución que se parte en dos: misma orden, y copia la marca tal cual.
        select 1 from public.deliveries o
         where o.order_no = NEW.order_no and o.id <> NEW.id and o.is_training is not distinct from NEW.is_training
           and o.order_type = NEW.order_type and o.order_code is not distinct from NEW.order_code
           and o.devolucion_num = NEW.devolucion_num
           and o.devolucion_de is not distinct from NEW.devolucion_de
           and o.devolucion_factura is not distinct from NEW.devolucion_factura
           and o.devolucion_motivo is not distinct from NEW.devolucion_motivo
           and o.devolucion_nota is not distinct from NEW.devolucion_nota)) then
      -- Cualquier otra alta con la marca se rechaza: solo iniciar_devolucion() crea devoluciones.
      raise exception 'DEVOLUCION_MARCA: only "Start return" can create a return' using errcode = '42501';
    end if;
  elsif auth.uid() is not null then
    -- La marca es historia: no se pone, no se cambia y no se quita editando. Dos salvedades con el enlace: la llave foránea
    -- lo vacía cuando se borra la original, y una ficha abierta desde antes de ese borrado manda todavía el id que ya no existe.
    if OLD.devolucion_num is not null and OLD.devolucion_de is null and NEW.devolucion_de is not null
       and not exists (select 1 from public.deliveries o where o.id = NEW.devolucion_de) then
      NEW.devolucion_de := null;
    end if;
    if NEW.devolucion_num is distinct from OLD.devolucion_num
       or NEW.devolucion_factura is distinct from OLD.devolucion_factura
       or NEW.devolucion_motivo is distinct from OLD.devolucion_motivo
       or NEW.devolucion_nota is distinct from OLD.devolucion_nota
       or (NEW.devolucion_de is distinct from OLD.devolucion_de
           and not (NEW.devolucion_de is null and not exists (select 1 from public.deliveries o where o.id = OLD.devolucion_de))) then
      raise exception 'DEVOLUCION_MARCA: the return data of an order cannot be edited' using errcode = '42501';
    end if;
    if OLD.devolucion_num is not null and NEW.order_type is distinct from OLD.order_type then
      raise exception 'DEVOLUCION_TIPO: a return keeps its order type';
    end if;
  end if;
  if NEW.devolucion_num is not null and NEW.relay_step is not null then
    raise exception 'DEVOLUCION_RELEVO: a return cannot be a relay transfer';
  end if;
  return NEW;
end $$;
revoke all on function public.guard_devolucion() from public, anon, authenticated;

drop trigger if exists deliveries_guard_zz_devolucion on public.deliveries;
create trigger deliveries_guard_zz_devolucion before insert or update on public.deliveries
  for each row execute function public.guard_devolucion();

-- ---------------------------------------------------------------------------
-- La función
-- ---------------------------------------------------------------------------
create or replace function public.iniciar_devolucion(
  p_orden uuid, p_tienda text, p_motivo text, p_pallets numeric default null, p_fecha date default null,
  p_chofer uuid default null, p_nota text default null, p_otra boolean default false)
  returns uuid language plpgsql security definer set search_path = public as $$
declare
  r text := public.current_user_role();
  vis text[] := public.tiendas_visibles();
  yo text;
  o public.deliveries%rowtype;
  regla jsonb;
  destino jsonb;
  tienda_de jsonb;
  ahora timestamp := now() at time zone 'America/Chicago';
  hoy date := (now() at time zone 'America/Chicago')::date;
  dia date := coalesce(p_fecha, (now() at time zone 'America/Chicago')::date);
  nota text := nullif(btrim(coalesce(p_nota, '')), '');
  entregados numeric;
  devueltos numeric;
  pallets numeric;
  chofer text;
  factura text;
  visible text;
  base text;
  codigo text;
  n int;
  de_nombre text; de_direccion text; de_lat double precision; de_lng double precision;
  texto text;
  nid uuid;
begin
  -- Un chofer no inicia devoluciones, ni con route_plan. Sin rol, solo si puede_relevo() dice que sí.
  if (auth.uid() is not null and public.has_deliveries_access() and coalesce(r, '') <> 'driver'
      and (coalesce(public.puede_relevo(), false) or coalesce(r, '') in ('manager', 'accounting'))) is not true then
    raise exception 'DEVOLUCION_FORBIDDEN: only admin, logistics, office or a route planner can start a return' using errcode = '42501';
  end if;
  select p.full_name into yo from public.profiles p where p.id = auth.uid();

  select * into o from public.deliveries where id = p_orden for update;
  -- La misma visibilidad que la política de lectura «auth read deliveries» (430), en UNA condición positiva: lo que no es
  -- «sí» es «no», también cuando sale NULL (sin chofer, sin nombre, tiendas_visibles con un NULL dentro). No encontrada y no
  -- visible dan el MISMO error.
  if not found or (
       (vis is null or btrim(coalesce(o.store, '')) = '' or lower(btrim(coalesce(o.store, ''))) = any (vis)
        or lower(btrim(coalesce(o.pickup_name, ''))) = any (vis) or lower(btrim(coalesce(o.delivery_name, ''))) = any (vis)
        or o.created_by = auth.uid())
       and case when r = 'driver' then (o.created_by = auth.uid() or o.assigned_driver = yo) else true end
     ) is not true then
    raise exception 'DEVOLUCION_NO_ENCONTRADA: order not found' using errcode = 'P0002';
  end if;
  if coalesce(o.is_training, false) then raise exception 'DEVOLUCION_PRACTICA: not on a practice order'; end if;
  if o.stage is distinct from 'delivered' then raise exception 'DEVOLUCION_NO_ENTREGADA: the order is not delivered'; end if;
  if o.devolucion_num is not null then raise exception 'DEVOLUCION_DE_DEVOLUCION: this order is already a return'; end if;
  if o.relay_step is not null and exists (select 1 from public.deliveries h
       where h.order_no = o.order_no and h.is_training = o.is_training and h.relay_step > o.relay_step) then
    raise exception 'DEVOLUCION_PASO: only the last step of a relay can be returned';
  end if;
  if p_motivo is null or p_motivo not in ('wrong_product', 'damaged', 'customer_returned', 'wrong_quantity', 'other') then
    raise exception 'DEVOLUCION_MOTIVO: pick a reason';
  end if;
  if p_motivo = 'other' and nota is null then raise exception 'DEVOLUCION_NOTA: the other reason needs a note'; end if;
  if char_length(nota) > 500 then raise exception 'DEVOLUCION_NOTA: the note is too long'; end if;
  if (dia >= hoy and dia <= hoy + 365 and extract(dow from dia) <> 0) is not true then
    raise exception 'DEVOLUCION_FECHA: pick a day from today on, not a Sunday';
  end if;

  if not coalesce(p_otra, false) and exists (select 1 from public.deliveries d
       where d.devolucion_de = o.id and d.stage not in ('delivered', 'canceled', 'rejected')) then
    raise exception 'DEVOLUCION_YA_ABIERTA: this order already has an open return';
  end if;

  -- Los pallets: nunca más de lo entregado menos lo que ya se devolvió o se está devolviendo.
  entregados := coalesce(nullif(o.actual_pallets, 0), nullif(o.est_pallets, 0));
  if entregados is null then raise exception 'DEVOLUCION_SIN_PALLETS: the original order has no pallet count'; end if;
  -- Una devolución viva sin cuenta de pallets cuenta como si se lo llevara todo.
  select coalesce(sum(coalesce(nullif(d.actual_pallets, 0), d.est_pallets, entregados)), 0) into devueltos
    from public.deliveries d where d.devolucion_de = o.id and d.stage not in ('canceled', 'rejected');
  pallets := coalesce(p_pallets, entregados - devueltos);
  if (pallets > 0 and pallets <= 100 and pallets <= entregados - devueltos) is not true then
    raise exception 'DEVOLUCION_PALLETS: at most % pallet(s) can be returned', greatest(entregados - devueltos, 0);
  end if;

  if p_chofer is not null then
    select p.full_name into chofer from public.profiles p where p.id = p_chofer and p.role = 'driver';
    if chofer is null then raise exception 'DEVOLUCION_CHOFER: not a driver'; end if;
  end if;

  -- A dónde vuelve: una tienda de Ajustes.
  select s into destino from public.settings st, jsonb_array_elements(st.stores) s
   where st.id = 1 and lower(btrim(s ->> 'name')) = lower(btrim(coalesce(p_tienda, ''))) limit 1;
  if destino is null or btrim(coalesce(destino ->> 'address', '')) = '' then
    raise exception 'DEVOLUCION_TIENDA: pick a store from Settings that has an address';
  end if;

  -- De dónde se recoge: la tienda que la recibió, o la dirección del cliente (la de verdad, si el chofer entregó en otra).
  select st.order_type_rules -> o.order_type into regla from public.settings st where st.id = 1;
  select s into tienda_de from public.settings st, jsonb_array_elements(st.stores) s
   where st.id = 1 and btrim(coalesce(o.delivery_name, '')) <> '' and lower(btrim(s ->> 'name')) = lower(btrim(o.delivery_name))
     and (coalesce((regla ->> 'storeToStore')::boolean, false)
          or lower(btrim(coalesce(s ->> 'address', ''))) = lower(btrim(coalesce(o.delivery_address, '')))) limit 1;
  if tienda_de is not null then
    de_nombre := tienda_de ->> 'name';
    de_direccion := coalesce(nullif(btrim(tienda_de ->> 'address'), ''), o.delivery_address);
  else
    de_nombre := coalesce(nullif(btrim(o.delivery_name), ''), nullif(btrim(o.account), ''), nullif(btrim(o.contact), ''), 'Customer');
    de_direccion := coalesce(nullif(btrim(o.delivered_address), ''), nullif(btrim(o.delivery_address), ''));
    if nullif(btrim(o.delivered_address), '') is not null
       and lower(btrim(o.delivered_address)) <> lower(btrim(coalesce(o.delivery_address, ''))) then
      de_lat := o.pod_lat; de_lng := o.pod_lng;
    else
      de_lat := coalesce(o.delivery_lat, o.pod_lat); de_lng := case when o.delivery_lat is null then o.pod_lng else o.delivery_lng end;
    end if;
  end if;
  if btrim(coalesce(de_direccion, '')) = '' then
    raise exception 'DEVOLUCION_SIN_DIRECCION: the original order has no delivery address';
  end if;
  if (lower(btrim(de_nombre)) <> lower(btrim(destino ->> 'name')) and lower(btrim(de_direccion)) <> lower(btrim(destino ->> 'address'))) is not true then
    raise exception 'DEVOLUCION_MISMO_SITIO: pickup and destination are the same place';
  end if;

  -- El nombre: DE- + el número visible de la original. La letra de una carga partida se queda («DE-FZ487a»); la de un paso de
  -- relevo no: solo se devuelve el último, y la orden es una.
  visible := coalesce(nullif(btrim(o.order_code), ''), o.order_no::text) || case when o.relay_step is null then coalesce(o.order_suffix, '') else '' end;
  factura := coalesce(nullif(btrim(o.invoice_num), ''), nullif(btrim(coalesce(o.invoices_extra[1], '')), ''));
  if factura is not null and o.relay_step is null then factura := factura || coalesce(o.order_suffix, ''); end if;
  select coalesce(max(d.devolucion_num), 0) + 1 into n from public.deliveries d where d.devolucion_de = o.id;
  base := 'DE-' || visible;
  loop
    codigo := base || case when n > 1 then '-' || n else '' end;
    exit when not exists (select 1 from public.deliveries d where d.order_code = codigo and d.is_training = false);
    n := n + 1;
  end loop;

  texto := 'Return of #' || visible || coalesce(' (INV ' || factura || ')', '') || ': '
        || case p_motivo when 'wrong_product' then 'wrong product' when 'damaged' then 'damaged'
             when 'customer_returned' then 'returned by the customer' when 'wrong_quantity' then 'wrong quantity' else 'other' end
        || coalesce('. ' || nota, '')
        || case when tienda_de is null then coalesce('. Pick up from ' || nullif(concat_ws(', ', nullif(btrim(o.contact), ''), nullif(btrim(o.delivery_phone), '')), ''), '') else '' end;

  perform set_config('rtg.devolucion', o.id::text, true);
  perform set_config('rtg.traslado_regreso', o.id::text, true);
  insert into public.deliveries (order_type, stage, return_of, devolucion_de, devolucion_num, devolucion_factura, devolucion_motivo,
    devolucion_nota, store, account, contact, delivery_phone, customer_lang, pickup_name, pickup_address, pickup_point_lat, pickup_point_lng,
    delivery_name, delivery_address, delivery_lat, delivery_lng, delivery_pin_source, est_pallets, delivery_date, delivery_windows,
    assigned_driver, delivery_notes, estimate_num, order_code, input_date, input_time, created_by, approved_by, approved_at, is_training,
    notify_pref, priority, requirements)
  values ('Transfer',
    -- En una tienda, su almacén la prepara como cualquier Transfer; en casa del cliente no hay quien la marque lista.
    case when tienda_de is null then 'ready' else 'approved' end,
    o.id, o.id, n, factura, p_motivo, nota,
    case when tienda_de is null then destino ->> 'name' else tienda_de ->> 'name' end,
    destino ->> 'name',
    case when tienda_de is null then coalesce(o.contact, '') else '' end,
    case when tienda_de is null then o.delivery_phone end,
    case when tienda_de is null then o.customer_lang end,
    de_nombre, de_direccion, de_lat, de_lng,
    destino ->> 'name', destino ->> 'address', (destino ->> 'lat')::double precision, (destino ->> 'lng')::double precision,
    case when destino ->> 'lat' is not null then 'geocoded' end,
    pallets, dia, case when extract(dow from dia) = 6 then '0830-1530' else '0830-1730' end,
    chofer, texto, 'Return of ' || coalesce('INV ' || factura, '#' || visible),
    codigo, ahora::date, to_char(ahora, 'HH24MI'), auth.uid(), auth.uid(), now(), false, 'none', 'normal', coalesce(o.requirements, '{}'))
  returning id into nid;
  perform set_config('rtg.traslado_regreso', '', true);
  perform set_config('rtg.devolucion', '', true);

  insert into public.order_events (delivery_id, kind, note, created_by) values (nid, 'created', texto, auth.uid());
  insert into public.order_events (delivery_id, kind, note, created_by)
    values (o.id, 'note', 'Return started #' || codigo || ': ' || de_nombre || ' → ' || (destino ->> 'name') || ', ' || pallets || ' pallet(s)'
                          || coalesce(', ' || chofer, ', unassigned'), auth.uid());
  return nid;
end $$;
revoke all on function public.iniciar_devolucion(uuid, text, text, numeric, date, uuid, text, boolean) from public, anon;
grant execute on function public.iniciar_devolucion(uuid, text, text, numeric, date, uuid, text, boolean) to authenticated;

do $chk$
declare falta text;
begin
  select string_agg(c, ', ') into falta from unnest(array['devolucion_de','devolucion_num','devolucion_factura','devolucion_motivo','devolucion_nota']) c
   where not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'deliveries' and column_name = c);
  if falta is not null then raise exception '440: faltan columnas: %', falta; end if;
  -- El orden importa: el guard de etapas primero (usa return_of), el de la devolución después (lo vacía).
  if (select array_agg(t.tgname::text order by t.tgname) from pg_trigger t
       where t.tgrelid = 'public.deliveries'::regclass and t.tgname in ('deliveries_guard_stage', 'deliveries_guard_zz_devolucion') and t.tgenabled <> 'D')
     is distinct from array['deliveries_guard_stage', 'deliveries_guard_zz_devolucion'] then
    raise exception '440: los triggers del guard no quedaron en su orden';
  end if;
  if has_function_privilege('anon', 'public.iniciar_devolucion(uuid, text, text, numeric, date, uuid, text, boolean)', 'execute')
     or not has_function_privilege('authenticated', 'public.iniciar_devolucion(uuid, text, text, numeric, date, uuid, text, boolean)', 'execute') then
    raise exception '440: permisos de iniciar_devolucion';
  end if;
end $chk$;

notify pgrst, 'reload schema';
-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('440_iniciar_devolucion.sql', '84f452f644f31a8a8dbc1771d5cd3de89dd7f86d33f8c2440fe34765adec277f') on conflict (name) do nothing;
