-- 373 — JUNTAR ÓRDENES (merge orders). El dueño, 2026-12-02:
--   1. Se juntan órdenes del MISMO cliente (customer_id si las dos lo tienen; si no, la cuenta), la MISMA dirección de
--      entrega y la MISMA fecha de entrega (las dos con fecha).
--   2. Una queda como principal: recibe las facturas de las otras como facturas agregadas (invoices_extra, D-339), suma sus
--      pallets (el campo en uso: recuento si lo hay, si no estimación; duraciones recalculadas con los minutos por pallet de
--      Ajustes), une PO y SO sin repetir, añade sus notas de entrega con su número, y SUMA el delivery_fee (cada orden ya
--      cobraba su envío: sumar conserva lo cobrado; si se quiere un solo cargo, se edita a mano después). Las otras se
--      anulan con motivo «other» y nota «Merged into #<código>». Historial: 'edited' en la principal con lo que se juntó,
--      'canceled' en cada otra.
--   3. Solo admin y logística (y con el módulo de entregas).
--   4. Cualquier etapa. Se bloquea, con mensaje: anuladas, pasos de relevo, cargas partidas, tipos de tienda a tienda
--      (storeToStore en order_type_rules), otra tienda de recogida, práctica con real. Una ENTREGADA solo puede ser la
--      principal: la invariante de la 122 (una entregada no se anula) se conserva, también para el admin.
--
-- guard_delivery_stage se recrea DESDE LA DEFINICIÓN EN PRODUCCIÓN (2026-12-03, ya con los bloques de la 371) con un bloque nuevo,
-- marcado «373»: la marca rtg.juntar_ordenes = id de la fila deja pasar SOLO las columnas que juntar escribe. Hace falta
-- porque logística no edita órdenes recogidas/entregadas ni anula órdenes vivas.
--
-- Sin begin/commit propios. NO SE APLICA desde la rama.
-- Para deshacer: drop function if exists public.juntar_ordenes(uuid, uuid[]); recrear el guard de la 371;
--                delete from public.schema_migrations where name = '373_juntar_ordenes.sql';

CREATE OR REPLACE FUNCTION public.guard_delivery_stage()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
declare
  r text := coalesce(public.current_user_role(), 'sales');
  old_stage text := case when TG_OP = 'UPDATE' then OLD.stage else null end;
  new_stage text := NEW.stage;
  auto boolean := public.store_auto_approves(NEW.store)
                  and not public.account_requires_approval(NEW.account);
  -- Esta escritura mete la orden en 'canceled' ahora mismo (no estaba ya anulada).
  entrando boolean := new_stage = 'canceled'
                      and (TG_OP = 'INSERT' or old_stage is distinct from 'canceled');
  -- Scratch copy of NEW used to prove that a location-stamp patch changed
  -- nothing else.
  probe public.deliveries%rowtype;
begin
  if auth.uid() is null then return NEW; end if;

  -- ---- Invariantes de la anulacion (122) ----
  -- Van antes de la salida de admin A PROPOSITO: no son permisos de un rol, son cosas que no pasan.
  -- El admin se salta los permisos; no se salta que una entrega hecha salga del computo.
  if TG_OP = 'UPDATE' and old_stage = 'delivered' and new_stage = 'canceled' then
    raise exception 'A delivered order is not canceled: log a re-delivery or a note instead';
  end if;

  if entrando then
    if coalesce(btrim(NEW.canceled_reason), '') = '' then
      raise exception 'A canceled order needs a reason';
    end if;
    -- La unica clave que la base conoce por su nombre: la sembrada para «otro», que la pantalla de
    -- Datos no deja borrar. Cualquier otra clave la decide el admin y aqui da igual cual sea.
    if NEW.canceled_reason = 'other' and coalesce(btrim(NEW.canceled_reason_note), '') = '' then
      raise exception 'The other cancellation reason needs its free text';
    end if;
    -- Quien y cuando los pone la base, no el cliente.
    NEW.canceled_by := auth.uid();
    NEW.canceled_at := now();
  end if;

  -- 371: return_of (el enlace del Transfer de seguimiento) solo lo pone crear_traslado_de_regreso (marca rtg.traslado_regreso
  -- = la orden de origen, local a su transaccion) o el admin; nunca se reescribe despues. return_dropped_store: al crear,
  -- nulo (salvo admin); al editar, solo logistica, gerente/office y el chofer al marcar el dejado (sus ramas, abajo).
  if TG_OP = 'INSERT' then -- 371
    if r <> 'admin' and coalesce(current_setting('rtg.traslado_regreso', true), '') is distinct from coalesce(NEW.return_of::text, '-') then -- 371
      NEW.return_of := null; -- 371
    end if; -- 371
    if r <> 'admin' then NEW.return_dropped_store := null; end if; -- 371
  elsif r <> 'admin' then -- 371
    NEW.return_of := OLD.return_of; -- 371
    if r not in ('logistics','manager','accounting','driver') then -- 371
      NEW.return_dropped_store := OLD.return_dropped_store; -- 371
    elsif r = 'driver' and not (OLD.has_return and OLD.stage in ('picked_up','delivered')
         and OLD.assigned_driver = (select p.full_name from public.profiles p where p.id = auth.uid())) then -- 371
      NEW.return_dropped_store := OLD.return_dropped_store; -- 371
    end if; -- 371
  end if; -- 371

  -- 367: quién y cuándo dejó el material devuelto lo pone la BASE, no el cliente (como canceled_by/canceled_at). Solo el
  -- chofer asignado, en su orden con regreso, lo marca (ahora, a su nombre) o lo desmarca (los dos a nulo); cualquier otra
  -- escritura, de cualquier rol (también admin), deja lo que había; al crear, nulo.
  if TG_OP = 'INSERT' then -- 367
    NEW.return_dropped_at := null; -- 367
    NEW.return_dropped_by := null; -- 367
  elsif r = 'driver' and OLD.has_return
     and OLD.assigned_driver = (select p.full_name from public.profiles p where p.id = auth.uid()) then -- 367
    if NEW.return_dropped_at is not null and OLD.return_dropped_at is null then -- 367
      NEW.return_dropped_at := now(); -- 367
      NEW.return_dropped_by := auth.uid(); -- 367
    elsif NEW.return_dropped_at is null and OLD.return_dropped_at is not null then -- 367
      NEW.return_dropped_by := null; -- 367
    else -- 367
      NEW.return_dropped_at := OLD.return_dropped_at; -- 367
      NEW.return_dropped_by := OLD.return_dropped_by; -- 367
    end if; -- 367
  else -- 367
    NEW.return_dropped_at := OLD.return_dropped_at; -- 367
    NEW.return_dropped_by := OLD.return_dropped_by; -- 367
  end if; -- 367

  -- El motivo es historia: escrito una vez, no se reescribe. Se exceptua `entrando`, que es una
  -- anulacion nueva de una orden que un admin habia revivido; esa deja su motivo nuevo, y las dos
  -- vueltas quedan en order_events.
  if TG_OP = 'UPDATE' and not entrando and OLD.canceled_reason is not null
     and (NEW.canceled_reason      is distinct from OLD.canceled_reason
       or NEW.canceled_reason_note is distinct from OLD.canceled_reason_note
       or NEW.canceled_by          is distinct from OLD.canceled_by
       or NEW.canceled_at          is distinct from OLD.canceled_at) then
    raise exception 'A cancellation reason is history: it cannot be rewritten';
  end if;

  -- 321: el paso a de un relevo de una orden YA RECOGIDA (activar_relevo, con la marca rtg.relevo = el número de la orden).
  -- Solo pasa ESE cambio exacto: de picked_up a delivered, relay_step de nulo a 1, y las columnas que activar_relevo escribe;
  -- todo lo demás de la fila tiene que ser igual que OLD. Va después de las invariantes (122) y antes de la salida de
  -- admin, para que ningún rol la salte, y la inserción del paso b NO pasa por aquí (va por la rama de INSERT de abajo).
  if TG_OP = 'UPDATE' and OLD.stage = 'picked_up' and NEW.stage = 'delivered'
     and OLD.relay_step is null and NEW.relay_step = 1
     and current_setting('rtg.relevo', true) = NEW.order_no::text
     and (to_jsonb(NEW) - array['order_suffix', 'relay_step', 'delivery_name', 'delivery_address', 'delivery_lat', 'delivery_lng',
                                'delivery_pin_source', 'route_miles', 'route_duration', 'route_provider', 'route_traffic',
                                'stage', 'pod_delivered_at', 'delivered_address', 'updated_at'])
         = (to_jsonb(OLD) - array['order_suffix', 'relay_step', 'delivery_name', 'delivery_address', 'delivery_lat', 'delivery_lng',
                                  'delivery_pin_source', 'route_miles', 'route_duration', 'route_provider', 'route_traffic',
                                  'stage', 'pod_delivered_at', 'delivered_address', 'updated_at']) then
    return NEW;
  end if;

  -- 322: DESHACER EL RELEVO (deshacer_relevo). El paso a vuelve a ser la orden entera: relay_step de 1 a nulo, con la marca
  -- rtg.relevo = el numero de la orden, y solo las columnas que deshacer_relevo escribe. La etapa, igual, o entregado -> listo
  -- (el paso a entregado en la tienda de relevo). Todo lo demas de la fila, igual que OLD. Va antes de la salida de admin para
  -- que ningun rol la salte, pero solo la marca de deshacer_relevo (que comprueba puede_relevo) la abre.
  if TG_OP = 'UPDATE' and OLD.relay_step = 1 and NEW.relay_step is null
     and current_setting('rtg.relevo', true) = NEW.order_no::text
     and OLD.stage in ('approved','fulfilling','ready','picked_up','delivered')
     and (NEW.stage = OLD.stage or (OLD.stage = 'delivered' and NEW.stage = 'ready'))
     and (to_jsonb(NEW) - array['order_suffix', 'relay_step', 'delivery_name', 'delivery_address', 'delivery_lat', 'delivery_lng', 'delivery_pin_source', 'route_miles', 'route_duration', 'route_provider', 'route_traffic', 'stage', 'pickup_name', 'pickup_address', 'pickup_point_lat', 'pickup_point_lng', 'assigned_driver', 'pickup_gps_at', 'pickup_lat', 'pickup_lng', 'departed_at', 'arrived_at', 'pod_delivered_at', 'delivered_address', 'updated_at']) = (to_jsonb(OLD) - array['order_suffix', 'relay_step', 'delivery_name', 'delivery_address', 'delivery_lat', 'delivery_lng', 'delivery_pin_source', 'route_miles', 'route_duration', 'route_provider', 'route_traffic', 'stage', 'pickup_name', 'pickup_address', 'pickup_point_lat', 'pickup_point_lng', 'assigned_driver', 'pickup_gps_at', 'pickup_lat', 'pickup_lng', 'departed_at', 'arrived_at', 'pod_delivered_at', 'delivered_address', 'updated_at']) then
    return NEW;
  end if;

  -- 373: JUNTAR ORDENES. juntar_ordenes (de la misma migracion) comprueba quien (admin o logistica), que sean del mismo
  -- cliente, direccion y fecha, y marca CADA fila en `rtg.juntar_ordenes` (set_config local) justo antes de su UPDATE.
  -- Aqui solo pasa esa escritura si lo UNICO que cambia son las columnas que juntar escribe: en la principal, facturas
  -- agregadas, pallets, duraciones, cargo, PO/SO y notas; en las otras, la anulacion (etapa, motivo, quien y cuando).
  -- Va antes de la salida de admin y despues de las invariantes de la anulacion: una entregada sigue sin anularse.
  if TG_OP = 'UPDATE' and current_setting('rtg.juntar_ordenes', true) = OLD.id::text then -- 373
    probe := NEW; -- 373
    probe.invoices_extra       := OLD.invoices_extra; -- 373
    probe.est_pallets          := OLD.est_pallets; -- 373
    probe.actual_pallets       := OLD.actual_pallets; -- 373
    probe.pickup_duration      := OLD.pickup_duration; -- 373
    probe.delivery_duration    := OLD.delivery_duration; -- 373
    probe.delivery_fee         := OLD.delivery_fee; -- 373
    probe.po2                  := OLD.po2; -- 373
    probe.so_num               := OLD.so_num; -- 373
    probe.delivery_notes       := OLD.delivery_notes; -- 373
    probe.canceled_reason      := OLD.canceled_reason; -- 373
    probe.canceled_reason_note := OLD.canceled_reason_note; -- 373
    probe.canceled_by          := OLD.canceled_by; -- 373
    probe.canceled_at          := OLD.canceled_at; -- 373
    probe.updated_at           := OLD.updated_at; -- 373
    if NEW.stage = 'canceled' then probe.stage := OLD.stage; end if; -- 373
    if probe is not distinct from OLD then return NEW; end if; -- 373
  end if; -- 373

  if r = 'admin' then return NEW; end if;

  -- ---- El puesto de una entrega ya recogida se mueve (187, D-625) ----
  -- La orden va en el camion y su ENTREGA sigue pendiente: logistica (y oficina) la bajan o suben en la ruta como a
  -- cualquier pendiente. Solo cambian el puesto (`route_seq`, `pickup_seq`, `load_no`); nada mas de la orden.
  if TG_OP = 'UPDATE' and old_stage = 'picked_up' and new_stage = 'picked_up'
     and public.has_deliveries_access() then
    probe := NEW;
    probe.route_seq  := OLD.route_seq;
    probe.pickup_seq := OLD.pickup_seq;
    probe.load_no    := OLD.load_no;
    probe.updated_at := OLD.updated_at;
    if probe is not distinct from OLD then return NEW; end if;
  end if;

  -- ---- La letra de una carga es un nombre, no historia (185, D-625) ----
  -- Ponerle (o cambiarle) SOLO `order_suffix` a una orden —aunque este entregada— lo puede hacer cualquiera con el
  -- modulo: lo necesita la reentrega como carga (`reentrega_como_carga`): la madre entregada pasa a 'a' y la nueva es 'b'.
  if TG_OP = 'UPDATE' and NEW.order_suffix is distinct from OLD.order_suffix then
    probe := NEW;
    probe.order_suffix := OLD.order_suffix;
    probe.updated_at   := OLD.updated_at;
    if probe is not distinct from OLD then return NEW; end if;
  end if;

  -- 142: quien creo la orden es historia. En INSERT lo pone la base (como canceled_by en la 122);
  -- en UPDATE no se reescribe. Sin esto, "solo su propio borrador" en la politica de borrar seria
  -- decoracion: el tramo de misma etapa no mira columnas, asi que ventas podia ponerse como autor
  -- del borrador de otro y despues borrarlo. Va despues de la salida de admin: el admin corrige.
  if TG_OP = 'INSERT' then
    NEW.created_by := auth.uid();
  elsif NEW.created_by is distinct from OLD.created_by then
    raise exception 'Who created an order is history: it cannot be rewritten';
  end if;

  -- 371: el Transfer de seguimiento de un regreso dejado en otra tienda lo arma crear_traslado_de_regreso (que comprueba rol,
  -- orden y tiendas) y lo marca con rtg.traslado_regreso = la orden de origen. Solo ese INSERT pasa por aqui.
  if TG_OP = 'INSERT' and NEW.return_of is not null and NEW.order_type = 'Transfer' -- 371
     and current_setting('rtg.traslado_regreso', true) = NEW.return_of::text then -- 371
    return NEW; -- 371
  end if; -- 371

  -- 346: los dos pasos de una Intertienda Customer los escribe activar_intertienda_cliente, a nombre de CUALQUIER usuario de
  -- Entregas (no solo de quien planifica): el paso a es un UPDATE de la orden ya aprobada (que ventas y oficina no pueden
  -- editar en esa etapa) y el paso b un INSERT con letra (que ventas y oficina no pueden crear). Pasan solo con la marca
  -- rtg.relevo = el numero de la orden, la misma que deja pasar guard_relevo (256) y que solo ponen activar_relevo y
  -- activar_intertienda_cliente dentro de su transaccion: sin ella, nada de esto pasa. Va despues de fijar created_by.
  if TG_OP in ('INSERT', 'UPDATE') and NEW.relay_step is not null and current_setting('rtg.relevo', true) = NEW.order_no::text then -- 346
    return NEW; -- 346
  end if; -- 346

  if TG_OP = 'INSERT' then
    if NEW.order_suffix is not null then
      -- 157: una carga partida AL PLANIFICAR nace en la etapa de su madre, que puede ser 'pending' (el motor rutea
      -- pendientes). Hasta aqui solo nacian en ready/approved/fulfilling (la particion al recoger, 012).
      if r in ('warehouse','driver','logistics','manager','accounting') and new_stage in ('ready','approved','fulfilling','pending') then
        return NEW;
      end if;
      raise exception 'Not allowed to create this split load';
    end if;
    if NEW.redelivery_of is not null then
      if r in ('warehouse','manager','accounting','driver') and new_stage in ('approved','pending') then return NEW; end if;
      raise exception 'Not allowed to log this re-delivery';
    end if;
    if r in ('manager','accounting') then
      if new_stage in ('draft','pending','approved') then return NEW; end if;
      raise exception 'New orders start as draft, pending or approved';
    end if;
    if r in ('sales','driver') then
      if new_stage in ('draft','pending') then return NEW; end if;
      if new_stage = 'approved' and auto then return NEW; end if;  -- auto-approve store
      raise exception 'New orders start as draft or pending';
    end if;
    raise exception 'Only sales, office, managers or drivers can create orders';
  end if;

  if new_stage is not distinct from old_stage then
    if r in ('sales','driver') and old_stage in ('draft','pending','rejected') then return NEW; end if;
    -- 125: ventas pone la factura que FALTA en SU orden, y nada mas. La orden es suya (la creo o se
    -- le asigno), la factura estaba vacia y deja de estarlo, y es lo unico que cambia: una copia de
    -- NEW con la factura y el `updated_at` viejos tiene que ser identica a OLD. No sobrescribe una
    -- factura ya puesta ni toca una anulada. PO y estimacion no entran: los captura quien ya edita.
    if r = 'sales'
       and old_stage not in ('draft','rejected','canceled')
       and (OLD.created_by = auth.uid() or OLD.assigned_sales_rep = auth.uid())
       and coalesce(btrim(OLD.invoice_num), '') = ''
       and coalesce(btrim(NEW.invoice_num), '') <> '' then
      probe := NEW;
      probe.invoice_num := OLD.invoice_num;
      probe.updated_at  := OLD.updated_at;
      if probe is not distinct from OLD then return NEW; end if;
    end if;
    -- 138: ventas AGREGA material a SU orden ya hecha. Dos cosas y nada mas: facturas NUEVAS en
    -- `invoices_extra` y mas `est_pallets`. Mismo patron que el bloque de arriba (125): se prueba con
    -- una copia de NEW que lo unico que cambio es lo permitido.
    --
    -- Lo estructural se comprueba aqui; la normalizacion de los numeros de factura (espacios, '#',
    -- mayusculas) NO: eso vive en `facturaComparable` en el cliente, y meterla aqui seria una segunda
    -- definicion de "la misma factura" que acabaria discrepando de la primera.
    if r = 'sales'
       and old_stage in ('pending','approved','fulfilling')
       and (OLD.created_by = auth.uid() or OLD.assigned_sales_rep = auth.uid())
       -- La lista solo CRECE y lo que ya estaba sigue en su sitio: el prefijo es identico.
       and coalesce(array_length(NEW.invoices_extra, 1), 0) >= coalesce(array_length(OLD.invoices_extra, 1), 0)
       and (NEW.invoices_extra)[1:coalesce(array_length(OLD.invoices_extra, 1), 0)]
           is not distinct from coalesce(OLD.invoices_extra, '{}'::text[])
       -- Tope: una columna de texto libre en la tabla mas leida de la app es donde alguien pega un Excel.
       and coalesce(array_length(NEW.invoices_extra, 1), 0) <= 20
       and not exists (select 1 from unnest(coalesce(NEW.invoices_extra, '{}'::text[])) as x
                        where btrim(x) = '' or length(btrim(x)) > 40)
       -- Los pallets solo SUBEN.
       and coalesce(NEW.est_pallets, 0) >= coalesce(OLD.est_pallets, 0)
       -- Y algo tiene que cambiar: una escritura que no cambia nada no pasa por este permiso.
       and (NEW.invoices_extra is distinct from OLD.invoices_extra
         or NEW.est_pallets     is distinct from OLD.est_pallets) then
      probe := NEW;
      probe.invoices_extra    := OLD.invoices_extra;
      probe.est_pallets       := OLD.est_pallets;
      -- Las duraciones son `pallets x minutos-por-pallet` y se recalculan en la MISMA escritura: si no
      -- se dejaran cambiar, el plan de ruta se quedaria con los tiempos de antes.
      probe.pickup_duration   := OLD.pickup_duration;
      probe.delivery_duration := OLD.delivery_duration;
      probe.updated_at        := OLD.updated_at;
      if probe is not distinct from OLD then return NEW; end if;
    end if;
    -- 244 (D-NEXT): ventas AGREGA una nota (`role_notes`) a SU orden ya aprobada. Hasta aqui solo podia en
    -- draft/pending/rejected (arriba); desde 'approved' la base contestaba "You cannot edit an order in the % stage" y la
    -- nota no se guardaba (Melecio Rodriguez, 2026-11-05, ordenes 1433/1434 en 'fulfilling'). Mismo patron que 125/138:
    -- la orden es suya, la lista solo CRECE (lo que ya estaba sigue identico y en su sitio), cada nota nueva va firmada
    -- por quien escribe y no esta vacia, y una copia de NEW con las notas viejas tiene que ser identica a OLD.
    if r = 'sales'
       and old_stage in ('approved','fulfilling','ready','picked_up')
       and (OLD.created_by = auth.uid() or OLD.assigned_sales_rep = auth.uid())
       and jsonb_typeof(NEW.role_notes) = 'array'
       and jsonb_array_length(NEW.role_notes) > jsonb_array_length(coalesce(OLD.role_notes, '[]'::jsonb))
       and jsonb_array_length(NEW.role_notes) <= 50
       and (select coalesce(jsonb_agg(t.e order by t.i), '[]'::jsonb)
              from jsonb_array_elements(NEW.role_notes) with ordinality as t(e, i)
             where t.i <= jsonb_array_length(coalesce(OLD.role_notes, '[]'::jsonb)))
           = coalesce(OLD.role_notes, '[]'::jsonb)
       and not exists (select 1 from jsonb_array_elements(NEW.role_notes) with ordinality as t(e, i)
                        where t.i > jsonb_array_length(coalesce(OLD.role_notes, '[]'::jsonb))
                          and (t.e ->> 'by' is distinct from auth.uid()::text
                            or btrim(coalesce(t.e ->> 'text', '')) = ''
                            or length(t.e ->> 'text') > 2000)) then
      probe := NEW;
      probe.role_notes := OLD.role_notes;
      probe.updated_at := OLD.updated_at;
      if probe is not distinct from OLD then return NEW; end if;
    end if;
    -- A late GPS fix on the driver's own closed stop: allowed only when the
    -- location stamps are the ONLY difference between the two rows.
    if r = 'driver' and old_stage in ('picked_up','delivered') then
      probe := NEW;
      probe.pickup_lat    := OLD.pickup_lat;
      probe.pickup_lng    := OLD.pickup_lng;
      probe.pickup_gps_at := OLD.pickup_gps_at;
      probe.pod_lat       := OLD.pod_lat;
      probe.pod_lng       := OLD.pod_lng;
      probe.pod_accuracy  := OLD.pod_accuracy;
      probe.updated_at    := OLD.updated_at;
      if probe is not distinct from OLD then return NEW; end if;
    end if;
    -- 169: el chofer, en SU orden (asignada a su nombre) desde que esta aprobada, guarda las fotos del material
    -- (`photos` + `photo_meta`, quien tomo cada una) y las marcas de salida y llegada (`departed_at`, `arrived_at`),
    -- sin tocar nada mas y sin cambiar de etapa. Antes la base le contestaba "You cannot edit an order in the % stage".
    -- `assigned_driver` es el NOMBRE del chofer (texto), como en la clausula 168 de abajo.
    if r = 'driver' and old_stage in ('approved','fulfilling','ready','picked_up','delivered')
       and OLD.assigned_driver = (select p.full_name from public.profiles p where p.id = auth.uid()) then
      probe := NEW;
      probe.photos      := OLD.photos;
      probe.photo_meta  := OLD.photo_meta;
      probe.departed_at := OLD.departed_at;
      probe.arrived_at  := OLD.arrived_at;
      probe.updated_at  := OLD.updated_at;
      if probe is not distinct from OLD then return NEW; end if;
    end if;
    -- 173: «📅 Reprogramar» por la funcion `reprogramar_orden` (de la misma migracion). La funcion comprueba quien y en
    -- que etapa, y marca ESTA orden en `rtg.reprogramar_orden` (set_config local a la transaccion) justo antes de su
    -- UPDATE. Aqui solo pasa esa escritura si lo UNICO que cambia es `delivery_date` (mismo patron que 125/138/169).
    -- Asi ventas mueve la fecha de SU orden aprobada o lista, con nota, sin poder tocar nada mas.
    if current_setting('rtg.reprogramar_orden', true) = OLD.id::text then
      probe := NEW;
      probe.delivery_date := OLD.delivery_date;
      probe.updated_at    := OLD.updated_at;
      if probe is not distinct from OLD then return NEW; end if;
    end if;
    -- 188: el chofer TOMA una orden que no es suya para recogerla (excepcion), por la funcion `tomar_orden_para_recoger`
    -- (de la misma migracion), que comprueba quien, en que etapa y con motivo, y marca ESTA orden en `rtg.tomar_orden`
    -- (set_config local) justo antes de su UPDATE. Aqui solo pasa esa escritura si lo UNICO que cambia es el chofer, su
    -- puesto en la ruta (`route_seq`, `pickup_seq`, `load_no`) y la fecha de entrega (pasa a hoy: la recoge ahora).
    if current_setting('rtg.tomar_orden', true) = OLD.id::text then
      probe := NEW;
      probe.assigned_driver := OLD.assigned_driver;
      probe.route_seq       := OLD.route_seq;
      probe.pickup_seq      := OLD.pickup_seq;
      probe.load_no         := OLD.load_no;
      probe.delivery_date   := OLD.delivery_date;
      probe.updated_at      := OLD.updated_at;
      if probe is not distinct from OLD then return NEW; end if;
    end if;
    -- 367: CAMBIO CON REGRESO. Ventas (en SU orden) y logistica marcan que la orden es un cambio: el chofer entrega, recoge
    -- el material del cliente y lo vuelve a dejar en la tienda. Solo las columnas del regreso; nada mas de la orden.
    if r in ('sales','logistics')
       and old_stage in ('draft','pending','approved','fulfilling','ready','picked_up')
       and (r = 'logistics' or OLD.created_by = auth.uid() or OLD.assigned_sales_rep = auth.uid()) then -- 367
      probe := NEW; -- 367
      probe.has_return    := OLD.has_return; -- 367
      probe.return_pallets := OLD.return_pallets; -- 367
      probe.return_store  := OLD.return_store; -- 367
      probe.return_note   := OLD.return_note; -- 367
      probe.updated_at    := OLD.updated_at; -- 367
      if probe is not distinct from OLD then return NEW; end if; -- 367
    end if; -- 367
    -- 367: el chofer, en SU orden con regreso, marca que dejo el material devuelto en la tienda (o lo desmarca). Solo eso.
    if r = 'driver' and old_stage in ('picked_up','delivered') and OLD.has_return
       and OLD.assigned_driver = (select p.full_name from public.profiles p where p.id = auth.uid()) then -- 367
      probe := NEW; -- 367
      probe.return_dropped_at := OLD.return_dropped_at; -- 367
      probe.return_dropped_by := OLD.return_dropped_by; -- 367
      probe.return_dropped_store := OLD.return_dropped_store; -- 371
      probe.updated_at        := OLD.updated_at; -- 367
      if probe is not distinct from OLD then return NEW; end if; -- 367
    end if; -- 367
    -- 371: logistica dice en QUE tienda se dejo de verdad lo devuelto (otra que la planeada), aunque la orden ya este
    -- entregada. Solo esa columna; nada mas de la orden.
    if r = 'logistics' and OLD.has_return and old_stage not in ('canceled','rejected') then -- 371
      probe := NEW; -- 371
      probe.return_dropped_store := OLD.return_dropped_store; -- 371
      probe.updated_at           := OLD.updated_at; -- 371
      if probe is not distinct from OLD then return NEW; end if; -- 371
    end if; -- 371
    if r in ('manager','accounting') then return NEW; end if;
    if r = 'warehouse'  and old_stage in ('approved','fulfilling','ready','picked_up','delivered') then return NEW; end if;
    -- Logistics can dispatch (same-stage edits) any order it can see in Routes
    -- Manager, including ones not yet approved/prepared (draft/pending).
    if r = 'logistics'  and old_stage in ('draft','pending','approved','fulfilling','ready') then return NEW; end if;
    raise exception 'You cannot edit an order in the % stage', old_stage;
  end if;

  if r in ('sales','driver','manager','accounting') then
    if (old_stage = 'draft'    and new_stage = 'pending')
    or (old_stage = 'pending'  and new_stage = 'draft')
    or (old_stage = 'rejected' and new_stage = 'pending')
    or (old_stage = 'draft'    and new_stage = 'canceled')
    or (old_stage = 'rejected' and new_stage = 'canceled')
    -- 122: gerente y office anulan una orden viva; el motivo lo exige el bloque de arriba.
    or (r in ('manager','accounting') and new_stage = 'canceled' and old_stage in ('pending','approved','fulfilling','ready'))
    -- 191 (D-656) y 192 (D-663): ventas anula SU orden hasta «Listo»: la creo o es su vendedor, la misma duenez que la
    -- factura de la 125. Desde 'picked_up' no: la mercancia ya va en el camion. El motivo, quien y cuando los pone el
    -- bloque de arriba, igual que a cualquiera.
    or (r = 'sales' and new_stage = 'canceled' and old_stage in ('pending','approved','fulfilling','ready') and (OLD.created_by = auth.uid() or OLD.assigned_sales_rep = auth.uid()))
    -- 196 (D-676): el chofer anula SU orden ya recogida (la que lleva asignada: `assigned_driver` es su NOMBRE, como en la
    -- 168). El motivo, quien y cuando los pone el bloque de arriba, igual que a cualquiera.
    or (r = 'driver' and new_stage = 'canceled' and old_stage = 'picked_up' and OLD.assigned_driver = (select p.full_name from public.profiles p where p.id = auth.uid()))
    or (r in ('sales','driver') and new_stage = 'approved' and old_stage in ('draft','pending','rejected') and auto)  -- auto-approve store (127: tambien al reenviar una rechazada)
    or (r = 'driver' and old_stage = 'ready'     and new_stage = 'picked_up')
    or (r = 'driver' and old_stage = 'picked_up' and new_stage = 'delivered')
    -- 168: el chofer recoge SU orden aunque el almacen no la haya marcado lista (approved/fulfilling), con una nota que
    -- deja la app en el evento. `assigned_driver` es el NOMBRE del chofer (texto), no su id: se compara con el
    -- full_name de quien escribe, igual que la politica de lectura (011, 083, 131).
    or (r = 'driver' and old_stage in ('approved','fulfilling') and new_stage = 'picked_up'
        and OLD.assigned_driver = (select p.full_name from public.profiles p where p.id = auth.uid()))
    or (r = 'driver' and old_stage = 'picked_up' and new_stage = 'ready') then
      return NEW;
    end if;
    if r in ('manager','accounting') then
      if (old_stage = 'pending'  and new_stage = 'approved')
      -- 127: quien aprueba puede enviar SU borrador (o reenviar una rechazada) ya aprobado, igual que ya puede CREARLA aprobada.
      or (old_stage in ('draft','rejected') and new_stage = 'approved')
      or (old_stage = 'pending'  and new_stage = 'rejected')
      or (old_stage = 'approved' and new_stage = 'pending') then return NEW; end if;
      -- 139: office y gerente entregan de inmediato y deshacen un paso. El motivo va en la nota del
      -- evento (order_events), no en una columna: aqui no hay nada que comprobar salvo el salto.
      -- ENTREGAR YA: el cliente se llevo el material, o el chofer entrego y no lo marco. Desde
      -- 'approved' tambien, porque una orden que nunca paso por almacen es justo el caso del
      -- mostrador. No hay firma ni GPS: el historial dice quien lo hizo.
      if new_stage = 'delivered' and old_stage in ('approved','fulfilling','ready','picked_up') then return NEW; end if;
      -- DESHACER UN PASO, y solo uno: asi el historial dice por donde volvio. 'approved' -> 'pending'
      -- ya estaba arriba. Una anulada no vuelve por aqui (la 122 manda) y una entregada vuelve a
      -- 'picked_up', que es de donde salio; lo que se firmo NO se borra.
      if (old_stage = 'delivered'  and new_stage = 'picked_up')
      or (old_stage = 'picked_up'  and new_stage = 'ready')
      or (old_stage = 'ready'      and new_stage = 'fulfilling')
      or (old_stage = 'fulfilling' and new_stage = 'approved') then return NEW; end if;
      -- 145: EL GERENTE HACE EL PROCESO DE BODEGA, paso a paso y hacia delante, como almacen y en
      -- cualquier tienda que vea (el entregar ya de arriba tampoco mira la tienda). Solo el gerente:
      -- el dueno lo pidio para el Office Manager. picked_up -> delivered ya lo tiene arriba.
      if r = 'manager'
         and ((old_stage = 'approved'   and new_stage = 'fulfilling')
           or (old_stage = 'fulfilling' and new_stage = 'ready')
           or (old_stage = 'ready'      and new_stage = 'picked_up')) then return NEW; end if;
    end if;
    raise exception '% cannot move an order from % to %', r, old_stage, new_stage;
  elsif r = 'warehouse' then
    -- Hacia delante, en cualquier tienda: identico a la 139.
    -- picked_up -> ready se queda aqui, tambien sin tienda: es la vuelta del chofer y "Dejar en
    -- tienda" (D-224), que almacen hace como chofer y que cambia la tienda en la misma escritura.
    if (old_stage = 'approved'   and new_stage = 'fulfilling')
    or (old_stage = 'fulfilling' and new_stage = 'ready')
    or (old_stage = 'ready'      and new_stage = 'picked_up')
    or (old_stage = 'picked_up'  and new_stage = 'delivered')
    or (old_stage = 'picked_up'  and new_stage = 'ready') then return NEW; end if;
    -- 142: DESHACER UN PASO, y solo en ordenes de sus tiendas (la suya y su grupo, D-293).
    -- delivered->picked_up y ready->fulfilling ya los tenia (138/139) en cualquier tienda; se
    -- acotan. fulfilling->approved es nuevo. approved->pending NO: es de quien aprueba. Se mira la
    -- orden como ESTABA (OLD): la tienda que ponga la misma escritura no cuenta.
    if ((old_stage = 'delivered'  and new_stage = 'picked_up')
     or (old_stage = 'ready'      and new_stage = 'fulfilling')
     or (old_stage = 'fulfilling' and new_stage = 'approved')) then
      if public.orden_de_mis_tiendas(OLD.store, OLD.pickup_name, OLD.delivery_name, OLD.pickup_address) then
        return NEW;
      end if;
      raise exception 'Warehouse can only undo a step on orders of its own store';
    end if;
    raise exception 'Warehouse cannot move an order from % to %', old_stage, new_stage;
  end if;

  raise exception 'Not allowed';
end $$;

create or replace function public.juntar_ordenes(p_principal uuid, p_otras uuid[])
  returns jsonb language plpgsql security definer set search_path = public as $$
declare
  rol       text := public.current_user_role();
  ids       uuid[];
  m         public.deliveries;
  f         public.deliveries;
  reglas    jsonb;
  cfg       record;
  etiqueta  text;
  etiq_otra text;
  comparable_m text;
  facturas  text[];
  inv       text;
  po        text;
  so        text;
  notas     text;
  suma      numeric := 0;
  total     numeric;
  cargo     numeric;
  hay_cargo boolean;
  lista     text := '';
  nuevas    text[] := '{}';
  n         integer;
  norm_dir  text;
  vis       text[];
begin
  if auth.uid() is null or rol not in ('admin', 'logistics') or not public.has_deliveries_access() then
    raise exception 'JUNTAR_FORBIDDEN: only admin or logistics merge orders' using errcode = '42501';
  end if;
  p_otras := coalesce(p_otras, '{}');
  if p_principal is null or coalesce(array_length(p_otras, 1), 0) < 1 then
    raise exception 'JUNTAR_POCAS: pick the main order and at least one more';
  end if;
  if array_length(p_otras, 1) > 20 then raise exception 'JUNTAR_POCAS: at most 20 orders at once'; end if;
  ids := array_prepend(p_principal, p_otras);
  if (select count(distinct x) from unnest(ids) x) <> array_length(ids, 1) then
    raise exception 'JUNTAR_REPETIDA: an order is listed twice';
  end if;

  -- Bloqueo en orden de id: dos llamadas cruzadas no se esperan una a la otra.
  perform 1 from public.deliveries d where d.id = any (ids) order by d.id for update;
  select * into m from public.deliveries d where d.id = p_principal;
  -- Solo órdenes que quien llama puede VER: el mismo filtro de tiendas que la política «auth read deliveries»
  -- (tiendas_visibles(); null = todas). Una oculta da el mismo error que una que no existe.
  vis := public.tiendas_visibles();
  if m.id is null or (select count(*) from public.deliveries d where d.id = any (ids)
        and (d.is_training or vis is null or btrim(coalesce(d.store, '')) = ''
             or lower(btrim(coalesce(d.store, ''))) = any (vis)
             or lower(btrim(coalesce(d.pickup_name, ''))) = any (vis)
             or lower(btrim(coalesce(d.delivery_name, ''))) = any (vis))) <> array_length(ids, 1) then
    raise exception 'JUNTAR_NO_EXISTE: an order was not found';
  end if;

  select s.order_type_rules, s.pickup_min_per_pallet, s.delivery_min_per_pallet into cfg from public.settings s where s.id = 1;
  reglas := coalesce(cfg.order_type_rules, '{}'::jsonb);
  norm_dir := lower(regexp_replace(btrim(coalesce(m.delivery_address, '')), '\s+', ' ', 'g'));
  etiqueta := coalesce(m.order_code, m.order_no::text) || coalesce(m.order_suffix, '');

  for f in select * from public.deliveries d where d.id = any (ids) order by d.id loop
    etiq_otra := coalesce(f.order_code, f.order_no::text) || coalesce(f.order_suffix, '');
    if f.stage = 'canceled' then
      raise exception 'JUNTAR_ANULADA: #% is canceled and cannot be merged', etiq_otra;
    end if;
    if f.relay_step is not null then
      raise exception 'JUNTAR_RELEVO: #% is a relay transfer step and cannot be merged', etiq_otra;
    end if;
    if f.order_suffix is not null then
      raise exception 'JUNTAR_CARGA: #% is a split load; join its loads first', etiq_otra;
    end if;
    if coalesce(reglas -> btrim(coalesce(f.order_type, '')) ->> 'storeToStore', 'false') = 'true' then
      raise exception 'JUNTAR_TRASLADO: #% is a store-to-store order (%) and cannot be merged', etiq_otra, f.order_type;
    end if;
    if f.is_training is distinct from m.is_training then
      raise exception 'JUNTAR_PRACTICA: practice and real orders are not merged';
    end if;
    if f.delivery_date is null or f.delivery_date is distinct from m.delivery_date then
      raise exception 'JUNTAR_FECHA: #% has a different (or no) delivery date', etiq_otra;
    end if;
    if norm_dir = '' or lower(regexp_replace(btrim(coalesce(f.delivery_address, '')), '\s+', ' ', 'g')) <> norm_dir then
      raise exception 'JUNTAR_DIRECCION: #% goes to a different delivery address', etiq_otra;
    end if;
    if f.customer_id is not null and m.customer_id is not null then
      if f.customer_id <> m.customer_id then raise exception 'JUNTAR_CLIENTE: #% is for a different customer', etiq_otra; end if;
    elsif lower(btrim(coalesce(f.account, ''))) = '' or lower(btrim(coalesce(f.account, ''))) <> lower(btrim(coalesce(m.account, ''))) then
      raise exception 'JUNTAR_CLIENTE: #% is for a different customer', etiq_otra;
    end if;
    if lower(btrim(coalesce(f.store, ''))) <> lower(btrim(coalesce(m.store, ''))) then
      raise exception 'JUNTAR_TIENDA: #% is picked up at a different store', etiq_otra;
    end if;
    if f.id <> m.id and f.stage = 'delivered' then
      raise exception 'JUNTAR_ENTREGADA: #% is delivered: a delivered order can only be the main one', etiq_otra;
    end if;
  end loop;

  -- Lo que se suma a la principal.
  comparable_m := lower(regexp_replace(coalesce(m.invoice_num, ''), '[\s#]', '', 'g'));
  facturas := coalesce(m.invoices_extra, '{}');
  po := m.po2; so := m.so_num; notas := m.delivery_notes;
  cargo := coalesce(m.delivery_fee, 0); hay_cargo := m.delivery_fee is not null;
  for f in select * from public.deliveries d where d.id = any (p_otras) order by d.order_no loop
    etiq_otra := coalesce(f.order_code, f.order_no::text);
    foreach inv in array array_prepend(f.invoice_num, coalesce(f.invoices_extra, '{}')) loop
      continue when coalesce(btrim(inv), '') = '';
      continue when lower(regexp_replace(inv, '[\s#]', '', 'g')) = comparable_m;
      continue when exists (select 1 from unnest(facturas) x where lower(regexp_replace(x, '[\s#]', '', 'g')) = lower(regexp_replace(inv, '[\s#]', '', 'g')));
      facturas := facturas || btrim(inv);
      nuevas := nuevas || btrim(inv);
    end loop;
    if coalesce(btrim(f.po2), '') <> '' and not exists (select 1 from unnest(string_to_array(coalesce(po, ''), ',')) x where lower(btrim(x)) = lower(btrim(f.po2))) then
      po := case when coalesce(btrim(po), '') = '' then btrim(f.po2) else po || ', ' || btrim(f.po2) end;
    end if;
    if coalesce(btrim(f.so_num), '') <> '' and not exists (select 1 from unnest(string_to_array(coalesce(so, ''), ',')) x where lower(btrim(x)) = lower(btrim(f.so_num))) then
      so := case when coalesce(btrim(so), '') = '' then btrim(f.so_num) else so || ', ' || btrim(f.so_num) end;
    end if;
    if coalesce(btrim(f.delivery_notes), '') <> '' and btrim(f.delivery_notes) is distinct from btrim(coalesce(m.delivery_notes, '')) then
      notas := case when coalesce(btrim(notas), '') = '' then '' else notas || E'\n' end || '#' || etiq_otra || ': ' || btrim(f.delivery_notes);
    end if;
    suma := suma + coalesce(public.pallets_de_la_carga(f), 0);
    if f.delivery_fee is not null then cargo := cargo + f.delivery_fee; hay_cargo := true; end if;
    lista := lista || case when lista = '' then '' else ', ' end || '#' || etiq_otra;
  end loop;
  total := coalesce(public.pallets_de_la_carga(m), 0) + suma;

  perform set_config('rtg.juntar_ordenes', m.id::text, true);
  update public.deliveries
     set invoices_extra    = case when cardinality(facturas) = 0 then invoices_extra else facturas end,
         est_pallets       = case when actual_pallets is null and suma > 0 then total else est_pallets end,
         actual_pallets    = case when actual_pallets is not null and suma > 0 then total else actual_pallets end,
         pickup_duration   = case when suma > 0 and coalesce(cfg.pickup_min_per_pallet, 0) > 0 then round(total * cfg.pickup_min_per_pallet)::text || ' min' else pickup_duration end,
         delivery_duration = case when suma > 0 and coalesce(cfg.delivery_min_per_pallet, 0) > 0 then round(total * cfg.delivery_min_per_pallet)::text || ' min' else delivery_duration end,
         delivery_fee      = case when hay_cargo then cargo else delivery_fee end,
         po2 = po, so_num = so, delivery_notes = notas
   where id = m.id;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'JUNTAR_SIN_ESCRIBIR: #% could not be written', etiqueta; end if;
  insert into public.order_events (delivery_id, kind, note, created_by) values (m.id, 'edited',
    format('Merged %s into this order: invoices %s; pallets %s → %s%s', lista,
      coalesce(nullif(array_to_string(nuevas, ', '), ''), 'none new'),
      coalesce(public.pallets_de_la_carga(m), 0), total,
      case when hay_cargo then format('; delivery fee %s → %s (summed)', coalesce(m.delivery_fee, 0), cargo) else '' end),
    auth.uid());

  for f in select * from public.deliveries d where d.id = any (p_otras) order by d.order_no loop
    perform set_config('rtg.juntar_ordenes', f.id::text, true);
    update public.deliveries
       set stage = 'canceled', canceled_reason = 'other', canceled_reason_note = 'Merged into #' || etiqueta
     where id = f.id;
    get diagnostics n = row_count;
    if n <> 1 then raise exception 'JUNTAR_SIN_ESCRIBIR: #% could not be canceled', coalesce(f.order_code, f.order_no::text); end if;
    insert into public.order_events (delivery_id, kind, note, created_by) values (f.id, 'canceled',
      format('Merged into #%s (invoice %s, %s pallets moved)', etiqueta, coalesce(nullif(btrim(f.invoice_num), ''), '—'), coalesce(public.pallets_de_la_carga(f), 0)),
      auth.uid());
  end loop;
  perform set_config('rtg.juntar_ordenes', '', true);

  return jsonb_build_object('principal', m.id, 'codigo', etiqueta, 'juntadas', cardinality(p_otras),
    'facturas', to_jsonb(facturas), 'pallets', total, 'cargo', case when hay_cargo then cargo end);
end $$;
revoke all on function public.juntar_ordenes(uuid, uuid[]) from public, anon;
grant execute on function public.juntar_ordenes(uuid, uuid[]) to authenticated;

do $chk$ begin
  if not exists (select 1 from pg_proc where proname = 'guard_delivery_stage' and prosrc like '%rtg.juntar_ordenes%') then
    raise exception '373: guard_delivery_stage no quedó con la marca de juntar';
  end if;
  if has_function_privilege('anon', 'public.juntar_ordenes(uuid, uuid[])', 'execute') then
    raise exception '373: anon puede ejecutar juntar_ordenes';
  end if;
end $chk$;
-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('373_juntar_ordenes.sql', 'ebec8aa9c93ee54765fe8b57a6e90f839cd85b2a3822e0e1d3f9656d89cb7354') on conflict (name) do nothing;
