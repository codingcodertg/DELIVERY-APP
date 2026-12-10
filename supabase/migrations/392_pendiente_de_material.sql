-- 392 — PENDING MATERIAL (PEND MAT): la Customer Sales Order ya no se queda en Borrador al guardarla.
-- El dueño (2026-12-10): «if you create a customer sales order and you save it will not stay in borrador or draft it would
-- create a new stage called Pending Material meaning is pending from that intertienda to be delivered PEND MAT and PEND APPR
-- this meaning pending approval so we dont confuse them and remember pending material it cant be schedule before the
-- material delivered has to follow the order».
--
-- QUE HACE:
--   1. guard_delivery_stage: re-creada desde la definicion VIVA (2026-12-10, la de la 389) + lineas marcadas «-- 392»:
--      · draft -> pending_material y pending_material -> canceled (quien crea ordenes, como un borrador);
--      · editar en pending_material (ventas, chofer, logistica; gerente y office ya editan todo);
--      · pending_material -> approved SOLO con la marca rtg.pend_mat = id (la pone avanza_factura_por_material).
--   2. guard_factura_obligatoria (146): re-creada desde la viva; pending_material no pide factura (como draft) y la salida
--      con la marca tampoco (el numero se pide al agendar, abajo).
--   3. guard_pendiente_material() + disparador (nuevo): una orden en pending_material NO recibe fecha, chofer ni puesto en la
--      ruta (plan_rank), ni entra en esa etapa con ellos. Y una factura con SO no recibe fecha sin Invoice # (D-1269, que
--      hasta hoy solo decia la app). Vale para todos, admin incluido, como la 377.
--   4. avanza_factura_por_material() + disparador AFTER UPDATE OF stage en la SO: cuando la ultima SO viva (del mismo
--      dueño) queda entregada (o anulada, con al menos una entregada), la factura sale sola de pending_material con la regla
--      de aprobacion de siempre: tienda que aprueba sola y cuenta sin aprobacion -> approved (Programmed, pestaña Arrived);
--      si no -> pending (PEND APPR).
--   5. Ligar una SO (sales_order_of): solo el dueño de la factura (o admin / logistica), con la factura en draft o
--      pending_material; despues solo admin / logistica la cambia. Entrar en pending_material exige ser el dueño (o gerente /
--      office) y tener al menos una SO; ventas y chofer editan y anulan en pending_material solo SU orden. Bloquea la fila de la factura antes de contar: dos SO entregadas a la vez no la dejan atras.
--   6. (SOP del dueño, 2026-12-10) columna nueva deliveries.tentative_date (date, nula): la «Fecha tentativa» de una
--      Customer Sales Order. Solo informa: ninguna regla de cupo, rutas ni programacion la lee; guard_pendiente_material
--      no la mira (sigue mirando delivery_date). Se edita con las mismas reglas que el resto de la fila.
-- QUE NO HACE: no toca filas (hoy no hay facturas con SO), ni politicas, ni el relevo / Intertienda Customer.
-- Si una SO entregada se deshace (delivered -> picked_up) despues de avanzar la factura, la factura sigue en approved; la 377
-- le impide la fecha mientras esa SO no vuelva a estar entregada.
-- Para deshacer: re-crear guard_delivery_stage y guard_factura_obligatoria desde la 389 / la 146 (o desde la viva sin las
-- lineas «-- 392»), y
--   drop trigger if exists deliveries_guard_pendiente_material on public.deliveries;
--   drop trigger if exists deliveries_zz_avanza_por_material on public.deliveries;
--   drop function if exists public.guard_pendiente_material();
--   drop function if exists public.avanza_factura_por_material();

-- 6. Fecha tentativa (solo informa).
alter table public.deliveries add column if not exists tentative_date date;
comment on column public.deliveries.tentative_date is 'Fecha tentativa de una Customer Sales Order (392, SOP 2026-12-10): solo informa; no programa ni cuenta para cupo/rutas.';

-- Base: la viva tiene que ser la que se copio (la de la 389). Si alguien la cambio despues, parar.
do $base$
declare codigo text := pg_get_functiondef('public.guard_delivery_stage()'::regprocedure);
begin
  if position('-- 392' in codigo) > 0 then raise exception '392: guard_delivery_stage ya lleva la 392'; end if;
  if position('public.tiene_rol_adjunto(''warehouse'') -- 389' in codigo) = 0
     or position('current_setting(''rtg.relevo'', true) = NEW.order_no::text then -- 346' in codigo) = 0
     or position('auto := true; -- 388' in codigo) = 0 then
    raise exception '392: guard_delivery_stage no es la de la 389; copiar de nuevo desde la viva';
  end if;
end $base$;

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

  -- 388: «Sus órdenes se aprueban solas» (permiso por persona, D-NEXT). Un vendedor con el permiso tiene SUS órdenes como
  -- de tienda que aprueba sola, aunque la tienda no lo haga (McAllen). Solo lo suyo: al crear (created_by lo pone la base
  -- abajo) o, al cambiar de etapa, una orden que creó él; así no aprueba las pendientes de otros. La cuenta marcada sigue
  -- mandando, igual que con la tienda.
  if not auto and public.aprueba_sus_ordenes()
     and not public.account_requires_approval(NEW.account)
     and (case when TG_OP = 'INSERT' then true else OLD.created_by is not distinct from auth.uid() end) then -- 388
    auto := true; -- 388
  end if; -- 388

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

  -- 392: PENDING MATERIAL. La factura de una Customer Sales Order sale de 'pending_material' a 'approved' SOLA, cuando
  -- llega a la tienda la ultima de sus SO: la escribe avanza_factura_por_material() con la marca rtg.pend_mat = su id,
  -- a nombre de quien entrego la SO (un chofer, almacen). Sin la marca no pasa (el admin, que se salta el guard
  -- mas arriba, si puede moverla a mano).
  if TG_OP = 'UPDATE' and old_stage = 'pending_material' and new_stage in ('approved','pending') -- 392
     and current_setting('rtg.pend_mat', true) = OLD.id::text then -- 392
    return NEW; -- 392
  end if; -- 392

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
    if r in ('sales','driver') and old_stage = 'pending_material' and (OLD.created_by = auth.uid() or OLD.assigned_sales_rep = auth.uid()) then return NEW; end if; -- 392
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
    -- 380: «📦 Editar pallets» (D-NEXT). El chofer, en SU orden (asignada a su nombre) y LISTA, corrige los pallets reales.
    -- Solo `actual_pallets`; nada mas de la orden. Antes la base se lo rechazaba (D-030: «siguen rechazados cambiar pallets»).
    if r = 'driver' and old_stage = 'ready'
       and OLD.assigned_driver = (select p.full_name from public.profiles p where p.id = auth.uid()) then -- 380
      probe := NEW; -- 380
      probe.actual_pallets := OLD.actual_pallets; -- 380
      probe.updated_at     := OLD.updated_at; -- 380
      if probe is not distinct from OLD then return NEW; end if; -- 380
    end if; -- 380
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
    if r = 'logistics'  and old_stage = 'pending_material' then return NEW; end if; -- 392
    raise exception 'You cannot edit an order in the % stage', old_stage;
  end if;

  -- 389: ROL ADJUNTO DE ALMACEN. Quien no es almacen pero lleva 'rol_adjunto:warehouse' en profiles.permissions (solo
  -- lo pone un admin: guard_profile_privileged_columns) da los pasos de almacen hacia delante, igual que la rama
  -- 'warehouse' de abajo: comenzar, listo, recoger, recibir (picked_up -> delivered) y devolver a tienda. Lo de su rol
  -- propio sigue igual: este bloque solo AGREGA saltos, no quita ninguno.
  if r <> 'warehouse' and public.tiene_rol_adjunto('warehouse') -- 389
     and ((old_stage = 'approved'   and new_stage = 'fulfilling') -- 389
       or (old_stage = 'fulfilling' and new_stage = 'ready') -- 389
       or (old_stage = 'ready'      and new_stage = 'picked_up') -- 389
       or (old_stage = 'picked_up'  and new_stage = 'delivered') -- 389
       or (old_stage = 'picked_up'  and new_stage = 'ready')) then -- 389
    return NEW; -- 389
  end if; -- 389

  if r in ('sales','driver','manager','accounting') then
    if (old_stage = 'draft'    and new_stage = 'pending')
    or (old_stage = 'pending'  and new_stage = 'draft')
    or (old_stage = 'rejected' and new_stage = 'pending')
    or (old_stage = 'draft'    and new_stage = 'canceled')
    or (old_stage = 'rejected' and new_stage = 'canceled')
    -- 392: al guardar una Customer Sales Order, la factura entra en Pending Material (espera sus SO); se anula como un borrador.
    or (old_stage = 'draft' and new_stage = 'pending_material' and (r in ('manager','accounting') or OLD.created_by = auth.uid() or OLD.assigned_sales_rep = auth.uid()) and exists (select 1 from public.deliveries s where s.sales_order_of = OLD.id)) -- 392
    or (r in ('manager','accounting') and old_stage = 'pending_material' and new_stage = 'canceled') -- 392
    or (r in ('sales','driver') and old_stage = 'pending_material' and new_stage = 'canceled' and (OLD.created_by = auth.uid() or OLD.assigned_sales_rep = auth.uid())) -- 392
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

CREATE OR REPLACE FUNCTION public.guard_factura_obligatoria()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  regla jsonb;
  doc   text;
begin
  if auth.uid() is null then return NEW; end if;

  -- Borrador, rechazada y anulada todavia no necesitan la factura, o ya da igual.
  if coalesce(NEW.stage, 'draft') in ('draft','rejected','canceled') then return NEW; end if;
  if NEW.stage = 'pending_material' then return NEW; end if; -- 392
  -- 392: la factura que sale sola de Pending Material (avanza_factura_por_material) aun no tiene numero: se pide al agendarla.
  if current_setting('rtg.pend_mat', true) = NEW.id::text then return NEW; end if; -- 392

  -- Con factura, nada que mirar.
  if coalesce(btrim(NEW.invoice_num), '') <> '' then return NEW; end if;

  -- Una orden que YA estaba sin factura y a la que esta escritura no le cambia etapa ni tipo: pasa.
  if TG_OP = 'UPDATE'
     and NEW.stage is not distinct from OLD.stage
     and coalesce(btrim(NEW.order_type), '') = coalesce(btrim(OLD.order_type), '')
     and coalesce(btrim(OLD.invoice_num), '') = '' then
    return NEW;
  end if;

  -- Solo aqui se lee la regla del tipo.
  select s.order_type_rules -> btrim(NEW.order_type) into regla from public.settings s where s.id = 1;
  if regla is null or jsonb_typeof(regla) <> 'object' then return NEW; end if;
  doc := coalesce(regla ->> 'docRef', 'invoice');
  if doc = 'invoice' then
    raise exception 'INVOICE_REQUIRED: a % order needs its Invoice # outside draft', btrim(NEW.order_type);
  end if;
  return NEW;
end $function$;

create or replace function public.guard_pendiente_material()
  returns trigger language plpgsql security definer set search_path = public as $$
declare
  r text := coalesce(public.current_user_role(), 'sales');
  madre public.deliveries%rowtype;
begin
  -- Quien liga una SO a una factura: el dueño de la factura (o admin / logistica), solo con la factura en borrador o
  -- Pending Material; una vez ligada, solo admin / logistica la cambia o la suelta.
  if auth.uid() is not null and r not in ('admin', 'logistics') then
    if TG_OP = 'UPDATE' and OLD.sales_order_of is not null and NEW.sales_order_of is distinct from OLD.sales_order_of then
      raise exception 'SO_LINK: only admin or logistics can change the invoice a sales order belongs to';
    end if;
    if NEW.sales_order_of is not null and (TG_OP = 'INSERT' or NEW.sales_order_of is distinct from OLD.sales_order_of) then
      select * into madre from public.deliveries where id = NEW.sales_order_of;
      if not found or madre.stage not in ('draft', 'pending_material')
         or not (madre.created_by = auth.uid() or madre.assigned_sales_rep = auth.uid()) then
        raise exception 'SO_LINK: a sales order can only be linked to your own customer invoice while it is a draft or in Pending Material';
      end if;
    end if;
  end if;
  if NEW.stage = 'pending_material' then
    if NEW.delivery_date is not null
       and (TG_OP = 'INSERT' or OLD.stage is distinct from 'pending_material' or NEW.delivery_date is distinct from OLD.delivery_date) then
      raise exception 'PEND_MAT: an order in Pending Material cannot be scheduled until its material (the linked Intertienda) is delivered';
    end if;
    if coalesce(btrim(NEW.assigned_driver), '') <> ''
       and (TG_OP = 'INSERT' or OLD.stage is distinct from 'pending_material' or NEW.assigned_driver is distinct from OLD.assigned_driver) then
      raise exception 'PEND_MAT: an order in Pending Material gets no driver until its material (the linked Intertienda) is delivered';
    end if;
    if NEW.plan_rank is not null
       and (TG_OP = 'INSERT' or OLD.stage is distinct from 'pending_material' or NEW.plan_rank is distinct from OLD.plan_rank) then
      raise exception 'PEND_MAT: an order in Pending Material does not go on a route until its material (the linked Intertienda) is delivered';
    end if;
  end if;
  -- D-1269 en la base: la factura de una Customer Sales Order no se agenda sin su Invoice #.
  if TG_OP = 'UPDATE' and NEW.delivery_date is not null and NEW.delivery_date is distinct from OLD.delivery_date
     and NEW.stage not in ('delivered', 'canceled')
     and coalesce(btrim(NEW.invoice_num), '') = ''
     and exists (select 1 from public.deliveries s where s.sales_order_of = NEW.id) then
    raise exception 'SO_INVOICE: the invoice # is required to schedule this customer delivery';
  end if;
  return NEW;
end $$;

drop trigger if exists deliveries_guard_pendiente_material on public.deliveries;
create trigger deliveries_guard_pendiente_material
  before insert or update of stage, delivery_date, assigned_driver, plan_rank, sales_order_of on public.deliveries
  for each row execute function public.guard_pendiente_material();

create or replace function public.avanza_factura_por_material()
  returns trigger language plpgsql security definer set search_path = public as $$
declare
  f public.deliveries%rowtype;
  vivas int;
  llegadas int;
  destino text;
begin
  -- Bloquear la factura ANTES de contar: dos SO entregadas a la vez se ven una a la otra.
  select * into f from public.deliveries where id = NEW.sales_order_of for update;
  if not found or f.stage is distinct from 'pending_material' then return null; end if;
  select count(*) filter (where s.stage not in ('delivered', 'canceled')),
         count(*) filter (where s.stage = 'delivered')
    into vivas, llegadas
    from public.deliveries s where s.sales_order_of = f.id
     and s.created_by is not distinct from f.created_by; -- solo las SO del mismo dueño que la factura
  if vivas > 0 or llegadas = 0 then return null; end if;
  -- La regla de aprobación de siempre: tienda que aprueba sola y cuenta sin aprobación -> Programmed; si no, PEND APPR.
  destino := case when public.store_auto_approves(f.store) and not public.account_requires_approval(f.account)
                  then 'approved' else 'pending' end;
  perform set_config('rtg.pend_mat', f.id::text, true);
  if destino = 'approved' then
    update public.deliveries set stage = 'approved', approved_at = now() where id = f.id;
  else
    update public.deliveries set stage = 'pending' where id = f.id;
  end if;
  perform set_config('rtg.pend_mat', '', true);
  insert into public.order_events (delivery_id, kind, note, created_by)
  values (f.id, destino, 'Material arrived: all sales orders delivered at the store (Pending Material -> ' || case when destino = 'approved' then 'Programmed' else 'Pending Approval' end || ')', auth.uid());
  return null;
end $$;

drop trigger if exists deliveries_zz_avanza_por_material on public.deliveries;
create trigger deliveries_zz_avanza_por_material
  after update of stage on public.deliveries
  for each row
  when (NEW.sales_order_of is not null and NEW.stage in ('delivered', 'canceled') and OLD.stage is distinct from NEW.stage)
  execute function public.avanza_factura_por_material();

-- ===========================================================================
-- Autocomprobacion
-- ===========================================================================
do $chk$
declare codigo text := pg_get_functiondef('public.guard_delivery_stage()'::regprocedure);
begin
  if position('current_setting(''rtg.pend_mat'', true) = OLD.id::text then -- 392' in codigo) = 0 then
    raise exception '392: falta la salida de pending_material en guard_delivery_stage';
  end if;
  if position('public.tiene_rol_adjunto(''warehouse'') -- 389' in codigo) = 0 then
    raise exception '392: guard_delivery_stage perdio la 389';
  end if;
  if position('if NEW.stage = ''pending_material'' then return NEW; end if; -- 392' in pg_get_functiondef('public.guard_factura_obligatoria()'::regprocedure)) = 0 then
    raise exception '392: guard_factura_obligatoria no exime pending_material';
  end if;
  if not exists (select 1 from pg_trigger where tgrelid = 'public.deliveries'::regclass and tgname = 'deliveries_guard_pendiente_material' and not tgisinternal) then
    raise exception '392: falta deliveries_guard_pendiente_material';
  end if;
  if not exists (select 1 from pg_trigger where tgrelid = 'public.deliveries'::regclass and tgname = 'deliveries_zz_avanza_por_material' and not tgisinternal) then
    raise exception '392: falta deliveries_zz_avanza_por_material';
  end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'deliveries' and column_name = 'tentative_date') then
    raise exception '392: falta deliveries.tentative_date';
  end if;
end $chk$;

-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('392_pendiente_de_material.sql', '3538c44b40f44836231a9ad93801779543636fee8e694406b38384d4dd117d42') on conflict (name) do nothing;
