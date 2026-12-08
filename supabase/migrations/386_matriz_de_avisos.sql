-- 386 · La matriz de avisos del dueño (2026-12-07, notifications.xlsx): quién recibe qué y por dónde.
--
-- Decisiones del dueño (2026-12-07): toda celda «TBD» = campana + push; AP = todo `accounting`; «Nick» = el permiso por
-- persona `notif_customer_inventory` (dado a Nick Huerta); horas extra de más = más de 5 h extra en la semana; «estás
-- en X» se queda en pantalla; Logística se construye aunque hoy nadie tenga el rol.
--
-- Qué cambia (las funciones que ya existían se re-crean desde su definición EN VIVO del 2026-12-07):
--   1. notifications_pon_creador: `created_by` = auth.uid() SOLO si el insert lo hace un navegador (current_user =
--      'authenticated'). Si lo hace una función SECURITY DEFINER (un trigger de la base), queda NULL: el servidor
--      entonces empuja su propio texto. Antes un aviso de trigger llevaba el id del usuario que disparó el cambio, y
--      el push lo descartaba («quien lo creó no puede avisar»): p. ej. la solicitud de cliente nueva nunca sonaba.
--   2. tomar_orden_para_recoger (fila 11): solo a logística (quitados: admin y el chofer que la tenía).
--   3. help_message_after_insert: ya no avisa al admin de cada mensaje (`ayuda_mensaje`, quitado). La respuesta al
--      que pidió ayuda (`ayuda_respuesta`) sigue igual.
--   4. erp.avisa_solicitud_de_cliente (filas 23 y 25): copia con push a «Nick» y gerentes de la tienda de quien pide
--      (`cliente_solicitud_nueva_gerente`); y la respuesta a los gerentes (`solicitud_respondida_gerente`).
--   5. assign_requests_avisa (fila 25): la respuesta también a los gerentes de la tienda de quien pidió.
--   6. Nuevos triggers: merma ajustada → admins (fila 1); merma aprobada → supervisores de almacén de la tienda
--      (fila 3); cotización hecha → admins (fila 22); lead en Cita o más allá → admins (fila 20); solicitud de
--      inventario nueva → «Nick» (fila 26) y actualizada → gerentes de la tienda de quien la pidió + AP (fila 27); empleado nuevo en
--      RR. HH. → admins + gerentes de su tienda (fila 28).
--   7. avisa_al_telefono: la lista de kinds que suenan = KINDS_CON_PUSH de src/lib/push-de-avisos.ts (la prueba
--      push-de-avisos.test.ts compara las dos). Salen: pending_deadline_sales y los cuatro cliente_solicitud_* (la hoja
--      los deja solo en la campana); entran los de la matriz.
--   8. El permiso «Nick» a Nick Huerta.
--   9. pg_cron 'avisos-diarios' cada hora (minuto 7): resumen de merma, orden sin fecha a la semana, vendedor sin
--      llamadas. La ruta decide por la hora de Texas y reclama cada trabajo una vez por día.
--
-- Vuelta atrás:
--   select cron.unschedule('avisos-diarios');
--   drop trigger if exists warehouse_reports_avisa_merma on public.warehouse_reports; drop function if exists public.avisa_merma();
--   drop trigger if exists estimator_quotes_avisa on public.estimator_quotes; drop function if exists public.avisa_cotizacion_hecha();
--   drop trigger if exists lead_events_avisa_cita on public.lead_events; drop function if exists public.avisa_lead_en_cita();
--   drop trigger if exists product_requests_avisa on erp.product_requests; drop function if exists erp.avisa_solicitud_de_inventario();
--   drop trigger if exists employee_files_avisa on recruiting.employee_files; drop function if exists recruiting.avisa_empleado_nuevo();
--   update public.profiles set permissions = array_remove(permissions, 'notif_customer_inventory');
--   y re-crear notifications_pon_creador, avisa_al_telefono (381), tomar_orden_para_recoger (213),
--   help_message_after_insert (258), erp.avisa_solicitud_de_cliente y assign_requests_avisa desde su versión anterior.
--   delete from public.schema_migrations where name = '386_matriz_de_avisos.sql';

-- 1 ------------------------------------------------------------------------------------------------------------------
create or replace function public.notifications_pon_creador()
  returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  -- INVOKER a propósito: current_user es el rol de quien inserta. Un navegador = 'authenticated'; un trigger o RPC
  -- SECURITY DEFINER = su dueño (postgres); el servidor = service_role. Solo el navegador deja su id.
  if current_user = 'authenticated' then
    new.created_by := auth.uid();
  else
    new.created_by := null;
  end if;
  return new;
end $$;
revoke all on function public.notifications_pon_creador() from public, anon;

-- 2 ------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.tomar_orden_para_recoger(p_id uuid, p_motivo text, p_lang text DEFAULT 'es'::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  yo     uuid := auth.uid();
  r      text := public.current_user_role();
  limpio text := btrim(regexp_replace(coalesce(p_motivo, ''), '\s+', ' ', 'g'));
  hoy    date := (now() at time zone 'America/Chicago')::date;
  mio    text;
  o      record;
  filas  integer;
  etiqueta text;
  aviso  text;
begin
  if yo is null then
    raise exception 'TOMAR_SIN_SESION: sign in first' using errcode = '42501';
  end if;
  if not coalesce(r in ('driver','admin') and public.has_deliveries_access(), false) then
    raise exception 'TOMAR_NO_PERMITIDO: only drivers take an order to pick up' using errcode = '42501';
  end if;
  select p.full_name into mio from public.profiles p where p.id = yo;
  if coalesce(btrim(mio), '') = '' then
    raise exception 'TOMAR_SIN_NOMBRE: your profile has no name' using errcode = '22023';
  end if;

  select d.id, d.order_no, d.order_suffix, d.stage, d.assigned_driver, d.delivery_date, d.invoice_num, d.is_training
    into o
    from public.deliveries d
   where d.id = p_id
   for update;
  if not found then
    raise exception 'TOMAR_NO_EXISTE: order not found' using errcode = 'P0002';
  end if;
  if coalesce(o.is_training, false) or o.stage not in ('approved','fulfilling','ready') then
    raise exception 'TOMAR_ETAPA: only an approved, preparing or ready order can be taken (this one is %)', o.stage
      using errcode = '42501';
  end if;
  if o.assigned_driver is not distinct from mio then
    raise exception 'TOMAR_YA_ES_TUYA: the order is already yours' using errcode = '22023';
  end if;
  -- 213: el motivo solo cuando se le quita a OTRO chofer. Sin chofer no es una excepcion: es agregarla a su ruta.
  if o.assigned_driver is not null and char_length(limpio) < 3 then
    raise exception 'TOMAR_SIN_MOTIVO: write why you are taking it (3 letters or more)' using errcode = '22023';
  end if;

  perform set_config('rtg.tomar_orden', p_id::text, true);
  update public.deliveries
     set assigned_driver = mio, route_seq = null, pickup_seq = null, load_no = null, delivery_date = hoy
   where id = p_id;
  get diagnostics filas = row_count;
  perform set_config('rtg.tomar_orden', '', true);
  if filas <> 1 then
    raise exception 'TOMAR_NO_GUARDADA: the order was not updated' using errcode = 'P0002';
  end if;

  insert into public.order_events (delivery_id, kind, note, created_by)
    values (p_id, 'edited',
            'Changed: Driver: ' || coalesce(o.assigned_driver, '—') || ' → ' || mio
            || case when o.delivery_date is distinct from hoy
                    then ', Delivery Date: ' || coalesce(o.delivery_date::text, '—') || ' → ' || hoy::text else '' end,
            yo);
  insert into public.order_events (delivery_id, kind, note, created_by)
    values (p_id, 'note',
            case when o.assigned_driver is null then
              -- 213: no tenia chofer, se la agrego a su ruta (el motivo, si lo escribio)
              case when p_lang = 'en'
                   then '🚚 ' || mio || ' added this order to their route (it had no driver)'
                   else '🚚 ' || mio || ' agregó esta orden a su ruta (no tenía chofer)' end
              || case when limpio <> '' then ': ' || limpio else '' end
            when p_lang = 'en'
                 then '⚠️ Exception: ' || mio || ' took this order to pick it up'
                      || ' (it was ' || o.assigned_driver || '''s)'
                      || ': ' || limpio
                 else '⚠️ Excepción: ' || mio || ' tomó esta orden para recogerla'
                      || ' (era de ' || o.assigned_driver || ')'
                      || ': ' || limpio end,
            yo);

  etiqueta := '#' || o.order_no::text || coalesce(o.order_suffix, '')
              || case when coalesce(btrim(o.invoice_num), '') <> '' then ' (INV ' || btrim(o.invoice_num) || ')' else '' end;
  aviso := case when o.assigned_driver is null
                then '🚚 ' || mio || ' agregó ' || etiqueta || ' a su ruta (no tenía chofer)'
                     || case when limpio <> '' then ': ' || limpio else '' end
                else '⚠️ ' || mio || ' tomó ' || etiqueta || ' para recogerla (era de ' || o.assigned_driver || '): ' || limpio end;
  insert into public.notifications (user_id, delivery_id, order_no, kind, message)
    select p.id, p_id, o.order_no, 'tomada_por_chofer', aviso
      from public.profiles p
     where p.id <> yo
       -- 386 (matriz del dueño 2026-12-07, fila 11): solo logística. Quitados: «Admin: a driver took an order» y
       -- «Driver: another driver took your order».
       and p.role = 'logistics'
       and (p.left_at is null or p.left_at > hoy);
end $function$;

-- 3 ------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.help_message_after_insert()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  s       public.help_requests%rowtype;
  destino uuid;
  asomo   text;
  donde   text;
begin
  if NEW.author_id is null then return NEW; end if;
  select * into s from public.help_requests r where r.id = NEW.request_id;
  if not found then return NEW; end if;

  -- Lo justo del mensaje para reconocerlo en la campana, en una linea.
  asomo := btrim(regexp_replace(NEW.body, '\s+', ' ', 'g'));
  if char_length(asomo) > 60 then asomo := rtrim(left(asomo, 59)) || '…'; end if;

  -- Desde donde se pidio la ayuda, entre parentesis y con tope: la campana es estrecha. El aviso al admin va en
  -- ingles, como hasta ahora, y por eso se lee `location_en`.
  donde := btrim(coalesce(s.location_en, ''));
  if char_length(donde) > 80 then donde := rtrim(left(donde, 79)) || '…'; end if;
  if donde <> '' then donde := ' (' || donde || ')'; end if;

  if NEW.author_id = s.user_id then
    -- Escribe quien la abrio. Contestar a una atendida la devuelve a pendiente; que escriba el admin
    -- no reabre nada, que por eso esta rama del `if` es la unica que toca el estado.
    if s.status = 'atendida' then
      update public.help_requests
         set status = 'pendiente', attended_by = null, attended_at = null
       where id = s.id;
    end if;

    -- 386 (matriz del dueño 2026-12-07): el aviso al admin de cada mensaje (`ayuda_mensaje`) está en la lista de
    -- QUITADOS. La conversación sigue en «Solicitudes de ayuda» (lee help_requests, no la campana).
  elsif s.user_id is not null then
    -- Escribe un admin: a quien la abrio, en el idioma en que escribio. El id del aviso ES el del mensaje.
    insert into public.notifications (id, user_id, kind, message)
    values (NEW.id, s.user_id, 'ayuda_respuesta',
      case when lower(btrim(coalesce(s.lang, ''))) like 'es%'
        then 'Respuesta a tu solicitud de ayuda: «' || asomo || '»'
        else 'Reply to your help request: “' || asomo || '”' end);
  end if;
  return NEW;
end $function$;

-- 4 ------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION erp.avisa_solicitud_de_cliente()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'erp', 'pg_temp'
AS $function$
declare
  cuenta text;
  tiendas text;
  quien text;
  nota text;
  enlace text;
  ficha bigint;
  clase text := coalesce(NEW.kind, 'alta');
  hoy date := (now() at time zone 'America/Chicago')::date;
begin
  -- El nombre del cliente: el pedido, o el de la fila en una edicion que no lo cambia.
  cuenta := nullif(btrim(coalesce(NEW.payload ->> 'account', '')), '');
  if cuenta is null and NEW.customer_id is not null then
    select nullif(btrim(c.account), '') into cuenta from erp.customers c where c.id = NEW.customer_id;
  end if;
  cuenta := coalesce(cuenta, '?');

  if TG_OP = 'INSERT' then
    tiendas := array_to_string(NEW.stores, ', ');
    if clase in ('edicion', 'asociacion') and NEW.customer_id is not null then
      select c.store into tiendas from erp.customers c where c.id = NEW.customer_id;
    end if;
    tiendas := case when coalesce(btrim(tiendas), '') = '' then '' else ' (' || btrim(tiendas) || ')' end;
    select coalesce(nullif(btrim(p.full_name), ''), '?') into quien from public.profiles p where p.id = NEW.requested_by;
    quien := coalesce(quien, '?');
    insert into public.notifications (user_id, kind, message, message_es, link)
    select p.id, 'cliente_solicitud_nueva',
      case when clase = 'asociacion' then '🤝 New association request: ' when clase = 'edicion' then '📝 New edit request: ' else '📝 New customer request: ' end || cuenta || tiendas || ' from ' || quien,
      case when clase = 'asociacion' then '🤝 Nueva solicitud de asociación: ' when clase = 'edicion' then '📝 Nueva solicitud de edición: ' else '📝 Solicitud de cliente nuevo: ' end || cuenta || tiendas || ' de ' || quien,
      '/customers?solicitud=' || NEW.id
      from public.profiles p
     where (p.role = 'admin' or (p.customers_role = 'admin' and 'customers' = any(coalesce(p.module_access, '{}'))))
       and p.id is distinct from NEW.requested_by
       and (p.left_at is null or p.left_at > hoy);
    -- 386 (matriz 2026-12-07, fila 23): además, quien tiene el permiso «Nick» (notif_customer_inventory) y los gerentes
    -- de la tienda de quien la pidió. Con su propio kind, que SÍ suena en el teléfono (la del admin es solo campana).
    insert into public.notifications (user_id, kind, message, message_es, link)
    select p.id, 'cliente_solicitud_nueva_gerente',
      case when clase = 'asociacion' then '🤝 New association request: ' when clase = 'edicion' then '📝 New edit request: ' else '📝 New customer request: ' end || cuenta || tiendas || ' from ' || quien,
      case when clase = 'asociacion' then '🤝 Nueva solicitud de asociación: ' when clase = 'edicion' then '📝 Nueva solicitud de edición: ' else '📝 Solicitud de cliente nuevo: ' end || cuenta || tiendas || ' de ' || quien,
      '/customers?solicitud=' || NEW.id
      from public.profiles p
     where p.role <> 'admin'
       and ('notif_customer_inventory' = any(coalesce(p.permissions, '{}'))
            or (p.role = 'manager' and p.store is not distinct from (select r.store from public.profiles r where r.id = NEW.requested_by)))
       and p.id is distinct from NEW.requested_by
       and (p.left_at is null or p.left_at > hoy);
    return NEW;
  end if;

  -- UPDATE: solo cuando cambia el estado, o la nota de una que sigue en «Revisar».
  if NEW.status is not distinct from OLD.status
     and not (NEW.status = 'review' and NEW.review_note is distinct from OLD.review_note) then
    return NEW;
  end if;
  -- Quien decide su propia solicitud no se avisa a si mismo.
  if NEW.requested_by is null or NEW.requested_by = auth.uid() then return NEW; end if;

  enlace := '/customers?solicitud=' || NEW.id;
  if NEW.status = 'approved' then
    ficha := coalesce(NEW.created_ids[1], NEW.customer_id);
    if ficha is not null then enlace := '/customers/' || ficha; end if;
    insert into public.notifications (user_id, kind, message, message_es, link)
    values (NEW.requested_by, 'cliente_solicitud_aprobada',
      case when clase = 'asociacion' then '✅ Association for ' || cuenta || ' approved' when clase = 'edicion' then '✅ Edit to ' || cuenta || ' approved' else '✅ Customer ' || cuenta || ' approved' end,
      case when clase = 'asociacion' then '✅ Asociación de ' || cuenta || ' aprobada' when clase = 'edicion' then '✅ Edición de ' || cuenta || ' aprobada' else '✅ Cliente ' || cuenta || ' aprobado' end,
      enlace);
  elsif NEW.status = 'rejected' then
    nota := nullif(btrim(coalesce(NEW.decision_note, '')), '');
    insert into public.notifications (user_id, kind, message, message_es, link)
    values (NEW.requested_by, 'cliente_solicitud_rechazada',
      '❌ Request for ' || cuenta || ' rejected' || coalesce(': ' || nota, ''),
      '❌ Solicitud de ' || cuenta || ' rechazada' || coalesce(': ' || nota, ''),
      enlace);
  elsif NEW.status = 'review' then
    nota := nullif(btrim(coalesce(NEW.review_note, '')), '');
    insert into public.notifications (user_id, kind, message, message_es, link)
    values (NEW.requested_by, 'cliente_solicitud_revisar',
      '⚠️ Request for ' || cuenta || ' needs a check' || coalesce(': ' || nota, ''),
      '⚠️ Solicitud de ' || cuenta || ' por revisar' || coalesce(': ' || nota, ''),
      enlace);
  end if;
  -- 386 (matriz 2026-12-07, fila 25): los gerentes de la tienda de quien la pidió también se enteran de la respuesta
  -- (campana + push). Nunca quien la decidió ni quien la pidió.
  if NEW.status in ('approved', 'rejected', 'review') then
    insert into public.notifications (user_id, kind, message, message_es, link)
    select p.id, 'solicitud_respondida_gerente',
      'Customer request for ' || cuenta || ' (' || coalesce((select q.full_name from public.profiles q where q.id = NEW.requested_by), '?') || '): '
        || case NEW.status when 'approved' then 'approved' when 'rejected' then 'rejected' else 'needs a check' end,
      'Solicitud de cliente ' || cuenta || ' (' || coalesce((select q.full_name from public.profiles q where q.id = NEW.requested_by), '?') || '): '
        || case NEW.status when 'approved' then 'aprobada' when 'rejected' then 'rechazada' else 'por revisar' end,
      enlace
      from public.profiles p
     where p.role = 'manager'
       and p.store is not distinct from (select r.store from public.profiles r where r.id = NEW.requested_by)
       and p.id is distinct from NEW.requested_by
       and p.id is distinct from auth.uid()
       and (p.left_at is null or p.left_at > hoy);
  end if;
  return NEW;
end $function$;

-- 5 ------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.assign_requests_avisa()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  o        record;
  etiqueta text;
  quien    text;
begin
  select d.order_no, d.order_code, d.order_suffix, d.invoice_num
    into o
    from public.deliveries d
   where d.id = NEW.delivery_id;
  etiqueta := coalesce(nullif(btrim(o.invoice_num), ''),
                       '#' || coalesce(o.order_code, o.order_no::text, '?') || coalesce(o.order_suffix, ''));

  if TG_OP = 'INSERT' then
    select p.full_name into quien from public.profiles p where p.id = NEW.requested_by;
    insert into public.notifications (user_id, delivery_id, order_no, kind, message)
    select p.id, NEW.delivery_id, o.order_no, 'assign_request',
           'Assign request: ' || etiqueta || ' -> ' || NEW.requested_date::text || ' (' || coalesce(quien, '?') || ')'
           || ' · Solicitud de asignación: ' || etiqueta || ' -> ' || NEW.requested_date::text
      from public.profiles p
     where p.role in ('logistics', 'admin')
       and p.id is distinct from NEW.requested_by;
  elsif NEW.status is distinct from OLD.status
        and NEW.status in ('approved', 'rejected')
        and NEW.requested_by is not null
        and NEW.requested_by is distinct from NEW.decided_by then
    insert into public.notifications (user_id, delivery_id, order_no, kind, message)
    values (NEW.requested_by, NEW.delivery_id, o.order_no,
            case when NEW.status = 'approved' then 'assign_request_approved' else 'assign_request_rejected' end,
            case when NEW.status = 'approved'
                 then 'Request approved: ' || etiqueta || ' -> ' || NEW.requested_date::text
                      || coalesce(' (' || NEW.assigned_driver || ')', '')
                      || ' · Solicitud aprobada: ' || etiqueta || ' -> ' || NEW.requested_date::text
                 else 'Request rejected: ' || etiqueta || ': ' || coalesce(NEW.decision_note, '')
                      || ' · Solicitud rechazada: ' || etiqueta
            end);
    -- 386 (matriz 2026-12-07, fila 25): y a los gerentes de la tienda de quien la pidió (campana + push).
    insert into public.notifications (user_id, delivery_id, order_no, kind, message, message_es)
    select p.id, NEW.delivery_id, o.order_no, 'solicitud_respondida_gerente',
           'Assignment request ' || etiqueta || ' (' || coalesce((select q.full_name from public.profiles q where q.id = NEW.requested_by), '?') || '): '
             || case when NEW.status = 'approved' then 'approved' else 'rejected' end,
           'Solicitud de asignación ' || etiqueta || ' (' || coalesce((select q.full_name from public.profiles q where q.id = NEW.requested_by), '?') || '): '
             || case when NEW.status = 'approved' then 'aprobada' else 'rechazada' end
      from public.profiles p
     where p.role = 'manager'
       and p.store is not distinct from (select r.store from public.profiles r where r.id = NEW.requested_by)
       and p.id is distinct from NEW.requested_by
       and p.id is distinct from NEW.decided_by
       and (p.left_at is null or p.left_at > (now() at time zone 'America/Chicago')::date);
  end if;
  return null;
end $function$;

-- 6a · Merma ajustada (admins) y aprobada (supervisores de almacén de esa tienda). Por SENTENCIA: la aprobación de un
-- grupo cambia muchas filas de golpe y debe dar un aviso por persona, no veinte.
create or replace function public.avisa_merma()
  returns trigger language plpgsql security definer set search_path = '' as $$
declare
  hoy date := (now() at time zone 'America/Chicago')::date;
begin
  -- Ajustada → cada admin activo (fila 1).
  insert into public.notifications (user_id, kind, message, message_es, link)
  select p.id, 'scrap_adjusted',
         case when a.n = 1 then 'Scrap adjusted: ' || coalesce(a.producto, '?') || ' (' || coalesce(a.store, '?') || ')'
              else a.n || ' scrap reports adjusted (' || a.tiendas || ')' end,
         case when a.n = 1 then 'Merma ajustada: ' || coalesce(a.producto, '?') || ' (' || coalesce(a.store, '?') || ')'
              else a.n || ' reportes de merma ajustados (' || a.tiendas || ')' end,
         '/operaciones'
    from (select count(*) n, min(nw.product_name) producto, min(nw.store) store,
                 string_agg(distinct coalesce(nw.store, '?'), ', ') tiendas
            from nuevas nw join viejas ol on ol.id = nw.id
           where nw.kind = 'scrap' and ol.adjusted_at is null and nw.adjusted_at is not null) a
    cross join public.profiles p
   where a.n > 0 and p.role = 'admin' and p.id is distinct from auth.uid()
     and (p.left_at is null or p.left_at > hoy);

  -- Aprobada → supervisores de almacén de la tienda del reporte (fila 3).
  insert into public.notifications (user_id, kind, message, message_es, link)
  select p.id, 'scrap_approved',
         case when a.n = 1 then 'Scrap approved: ' || coalesce(a.producto, '?') || ' (' || a.store || ')'
              else a.n || ' scrap reports approved (' || a.store || ')' end,
         case when a.n = 1 then 'Merma aprobada: ' || coalesce(a.producto, '?') || ' (' || a.store || ')'
              else a.n || ' reportes de merma aprobados (' || a.store || ')' end,
         '/operaciones'
    from (select nw.store, count(*) n, min(nw.product_name) producto
            from nuevas nw join viejas ol on ol.id = nw.id
           where nw.kind = 'scrap' and ol.approved_at is null and nw.approved_at is not null and nw.store is not null
           group by nw.store) a
    join public.profiles p
      on p.role = 'warehouse' and 'warehouse_ops_supervisor' = any(coalesce(p.permissions, '{}'))
     and (p.store = a.store or a.store = any(coalesce(p.visible_stores, '{}')))
   where p.id is distinct from auth.uid()
     and (p.left_at is null or p.left_at > hoy);
  return null;
exception when others then
  -- Un aviso nunca impide guardar la merma.
  raise warning 'avisa_merma: %', sqlerrm;
  return null;
end $$;
revoke all on function public.avisa_merma() from public, anon, authenticated;
drop trigger if exists warehouse_reports_avisa_merma on public.warehouse_reports;
create trigger warehouse_reports_avisa_merma
  after update on public.warehouse_reports
  referencing old table as viejas new table as nuevas
  for each statement execute function public.avisa_merma();

-- 6b · Cotización hecha → admins (fila 22).
create or replace function public.avisa_cotizacion_hecha()
  returns trigger language plpgsql security definer set search_path = '' as $$
declare
  quien text;
begin
  select coalesce(nullif(btrim(p.full_name), ''), '?') into quien from public.profiles p where p.id = coalesce(NEW.prepared_by, NEW.owner_id);
  insert into public.notifications (user_id, kind, message, message_es, link)
  select p.id, 'quote_created',
         'Quote ' || coalesce(NEW.estimate_num, '') || ' made by ' || coalesce(quien, '?') || coalesce(' (' || NEW.store || ')', '')
           || coalesce(': ' || nullif(btrim(NEW.customer ->> 'name'), ''), ''),
         'Cotización ' || coalesce(NEW.estimate_num, '') || ' hecha por ' || coalesce(quien, '?') || coalesce(' (' || NEW.store || ')', '')
           || coalesce(': ' || nullif(btrim(NEW.customer ->> 'name'), ''), ''),
         '/estimator'
    from public.profiles p
   where p.role = 'admin'
     and p.id is distinct from auth.uid()
     and (p.left_at is null or p.left_at > (now() at time zone 'America/Chicago')::date);
  return null;
exception when others then
  raise warning 'avisa_cotizacion_hecha: %', sqlerrm;
  return null;
end $$;
revoke all on function public.avisa_cotizacion_hecha() from public, anon, authenticated;
drop trigger if exists estimator_quotes_avisa on public.estimator_quotes;
create trigger estimator_quotes_avisa
  after insert on public.estimator_quotes
  for each row execute function public.avisa_cotizacion_hecha();

-- 6c · Lead en Cita o más allá (appointment, quote, negotiation, closed) → admins (fila 20). Solo la PRIMERA vez que
-- el lead cruza esa línea.
create or replace function public.avisa_lead_en_cita()
  returns trigger language plpgsql security definer set search_path = '' as $$
declare
  obra text;
begin
  if NEW.action is null or NEW.action not in ('appointment', 'quote', 'negotiation', 'closed') then return null; end if;
  if exists (select 1 from public.lead_events e
              where e.lead_id = NEW.lead_id and e.id <> NEW.id
                and e.action in ('appointment', 'quote', 'negotiation', 'closed')) then
    return null;
  end if;
  select coalesce(nullif(btrim(l.project_name), ''), nullif(btrim(l.facility_name), ''), nullif(btrim(l.owner_name), ''), '?')
    into obra from public.leads l where l.id = NEW.lead_id;
  insert into public.notifications (user_id, kind, message, message_es, link)
  select p.id, 'lead_appointment',
         'Lead reached ' || initcap(NEW.action) || ': ' || coalesce(obra, '?') || coalesce(' (' || NEW.actor_name || ')', ''),
         'Lead llegó a ' || case NEW.action when 'appointment' then 'Cita' when 'quote' then 'Cotización' when 'negotiation' then 'Negociación' else 'Cerrado' end
           || ': ' || coalesce(obra, '?') || coalesce(' (' || NEW.actor_name || ')', ''),
         '/leads'
    from public.profiles p
   where p.role = 'admin'
     and p.id is distinct from NEW.actor
     and (p.left_at is null or p.left_at > (now() at time zone 'America/Chicago')::date);
  return null;
exception when others then
  raise warning 'avisa_lead_en_cita: %', sqlerrm;
  return null;
end $$;
revoke all on function public.avisa_lead_en_cita() from public, anon, authenticated;
drop trigger if exists lead_events_avisa_cita on public.lead_events;
create trigger lead_events_avisa_cita
  after insert on public.lead_events
  for each row execute function public.avisa_lead_en_cita();

-- 6d · Solicitudes de inventario (erp.product_requests): nueva → «Nick» (fila 26); actualizada (estado o nota de la
-- decisión) → gerentes de la tienda de quien la pidió + AP (todo accounting) (fila 27).
create or replace function erp.avisa_solicitud_de_inventario()
  returns trigger language plpgsql security definer set search_path = '' as $$
declare
  hoy date := (now() at time zone 'America/Chicago')::date;
  quien text;
  que text;
begin
  select coalesce(nullif(btrim(p.full_name), ''), '?') into quien from public.profiles p where p.id = NEW.requester;
  que := coalesce(nullif(btrim(NEW.payload ->> 'name'), ''), nullif(btrim(NEW.payload ->> 'sku'), ''), NEW.type, '?');
  if TG_OP = 'INSERT' then
    insert into public.notifications (user_id, kind, message, message_es, link)
    select p.id, 'inventory_request_new',
           'New inventory request: ' || que || ' from ' || coalesce(quien, '?') || coalesce(' (' || NEW.requester_store || ')', ''),
           'Nueva solicitud de inventario: ' || que || ' de ' || coalesce(quien, '?') || coalesce(' (' || NEW.requester_store || ')', ''),
           '/erp/requests'
      from public.profiles p
     where 'notif_customer_inventory' = any(coalesce(p.permissions, '{}'))
       and p.id is distinct from NEW.requester
       and (p.left_at is null or p.left_at > hoy);
    return null;
  end if;
  if NEW.status is not distinct from OLD.status and NEW.decision_note is not distinct from OLD.decision_note then
    return null;
  end if;
  insert into public.notifications (user_id, kind, message, message_es, link)
  select p.id, 'inventory_request_updated',
         'Inventory request updated: ' || que || ' (' || coalesce(quien, '?') || ') → ' || NEW.status::text
           || coalesce(': ' || nullif(btrim(NEW.decision_note), ''), ''),
         'Solicitud de inventario actualizada: ' || que || ' (' || coalesce(quien, '?') || ') → ' || NEW.status::text
           || coalesce(': ' || nullif(btrim(NEW.decision_note), ''), ''),
         '/erp/requests'
    from public.profiles p
   -- requester_store es el código de erp.stores («PHR»); profiles.store es el nombre del hub («RDZ Pharr»): se compara
   -- con la tienda del perfil de quien la pidió, como en las solicitudes de cliente.
   where (p.role = 'accounting'
          or (p.role = 'manager' and p.store is not distinct from (select r.store from public.profiles r where r.id = NEW.requester)))
     and p.id is distinct from auth.uid()
     and (p.left_at is null or p.left_at > hoy);
  return null;
exception when others then
  raise warning 'avisa_solicitud_de_inventario: %', sqlerrm;
  return null;
end $$;
revoke all on function erp.avisa_solicitud_de_inventario() from public, anon, authenticated;
drop trigger if exists product_requests_avisa on erp.product_requests;
create trigger product_requests_avisa
  after insert or update of status, decision_note on erp.product_requests
  for each row execute function erp.avisa_solicitud_de_inventario();

-- 6e · Empleado nuevo en RR. HH. (recruiting.employee_files) → admins + gerentes de su tienda (fila 28). Atrapa la
-- contratación, el alta de un clic y el alta a mano.
create or replace function recruiting.avisa_empleado_nuevo()
  returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.notifications (user_id, kind, message, message_es, link)
  select p.id, 'employee_added',
         'New employee added: ' || coalesce(nullif(btrim(NEW.full_name), ''), '?') || coalesce(' (' || NEW.store || ')', ''),
         'Empleado nuevo: ' || coalesce(nullif(btrim(NEW.full_name), ''), '?') || coalesce(' (' || NEW.store || ')', ''),
         '/recruiting/employees'
    from public.profiles p
   where (p.role = 'admin' or (p.role = 'manager' and NEW.store is not null and p.store = NEW.store))
     and p.id is distinct from auth.uid()
     and p.id is distinct from NEW.profile_id
     and (p.left_at is null or p.left_at > (now() at time zone 'America/Chicago')::date);
  return null;
exception when others then
  raise warning 'avisa_empleado_nuevo: %', sqlerrm;
  return null;
end $$;
revoke all on function recruiting.avisa_empleado_nuevo() from public, anon, authenticated;
drop trigger if exists employee_files_avisa on recruiting.employee_files;
create trigger employee_files_avisa
  after insert on recruiting.employee_files
  for each row execute function recruiting.avisa_empleado_nuevo();

-- 7 · Lo que suena en el teléfono (= KINDS_CON_PUSH de src/lib/push-de-avisos.ts). Se re-crea desde la de la 381.
create or replace function public.avisa_al_telefono()
  returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (
    select 1 from nuevas
     where kind = any (array['canceled', 'rejected', 'customer_rejected', 'rescheduled', 'pallets_corrected', 'pending', 'pending_deadline_manager', 'assigned', 'route_published', 'ayuda_respuesta', 'scrap_adjusted', 'scrap_approved', 'scrap_daily_summary', 'fee_below_discount', 'delivery_scheduled', 'picked_up_not_ready_sup', 'no_delivery_date_7d', 'ready', 'picked_up', 'delivered', 'lead_appointment', 'no_calls_24h', 'no_calls_24h_manager', 'quote_created', 'cliente_solicitud_nueva_gerente', 'solicitud_respondida_gerente', 'inventory_request_new', 'inventory_request_updated', 'employee_added'])
  ) then
    begin
      perform public.llama_cron('/api/cron/avisos-al-telefono');
    exception when others then
      null;  -- el aviso de la campana es lo que importa; el push lo recoge pg_cron al minuto
    end;
  end if;
  return null;
end $$;
revoke all on function public.avisa_al_telefono() from public, anon, authenticated;

-- 8 · El permiso «Nick» (recibe solicitudes de clientes e inventario) a Nick Huerta. Se puede dar a otros en Usuarios.
update public.profiles
   set permissions = array_append(coalesce(permissions, '{}'), 'notif_customer_inventory')
 where id = '4e7ce2cc-9f55-4ff2-b3a7-e5dd763162e5'
   and not ('notif_customer_inventory' = any(coalesce(permissions, '{}')));

-- 9 · Los avisos diarios, cada hora (la ruta decide por la hora de Texas).
select cron.schedule('avisos-diarios', '7 * * * *', $cron$select public.llama_cron('/api/cron/avisos-diarios')$cron$);
-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('386_matriz_de_avisos.sql', '135b1047851bd2c709ef9085304f6fcd912ecb0f27d51aedb6a7bb7bed84ad50') on conflict (name) do nothing;
