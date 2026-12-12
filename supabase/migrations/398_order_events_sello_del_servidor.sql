-- ===========================================================================
-- 398 - order_events: la hora y el autor los pone el servidor; Recogido/Entregado solo si la orden ESTÁ en esa etapa
-- ===========================================================================
-- Por qué (D-NEXT, 2026-12-12): los KPI «Uso de la app» y «Precisión de la app» (lib/uso-de-la-app.ts) van a pagar
-- un bono a los choferes, y salen de order_events. Hoy el cliente inserta los eventos directamente (setStage,
-- marcarParada) y la política «order_events insert self» (100) solo obliga a created_by = auth.uid(). Quedaba abierto:
--   1. created_at lo podía mandar el cliente: un «Llegué» con hora inventada (antes del toque) daba «tiempo real».
--   2. un evento picked_up / delivered se podía insertar sin que la orden cambiara de etapa.
--
-- QUÉ HACE: un disparador BEFORE INSERT, solo para escrituras directas del cliente (current_user = 'authenticated'):
--   - created_at := now() y created_by := auth.uid(), siempre (el RLS ya exigía lo segundo; ahora no hay nada que mandar).
--   - kind = una ETAPA (draft, pending_material, pending, rejected, approved, fulfilling, ready, picked_up, delivered,
--     canceled): la orden debe estar YA en esa etapa (el cliente escribe la etapa y DESPUÉS el evento, también al
--     vaciar la cola sin señal), y el evento de etapa anterior de la orden NO puede ser del mismo kind (un evento de
--     etapa repetido no es un cambio de etapa). Si no, error. Así nadie puede inventar «ready» y luego «delivered» para
--     quedarse con una marca ajena (segunda revisión de seguridad, 2026-12-12).
--   - Lo que el cliente escribía con kind = etapa sin cambiarla («Agregar material») pasa a kind = 'note' en el mismo PR.
--     Un navegador con la versión anterior perdería esa nota (el material sí se guarda; la nota iba sin esperar).
-- Las funciones SECURITY DEFINER (157, 185, 188, 392…) corren como su dueño y NO pasan por estas comprobaciones:
-- se escriben como siempre.
--
-- QUÉ NO HACE (compromisos, a propósito):
--   - No obliga a pasar por una función de la base para cambiar de etapa: hoy no existe ese camino para el chofer
--     (setStage hace UPDATE de deliveries + INSERT del evento desde el cliente). Crearlo es otro cambio.
--   - Los «Llegué» (arrived_*) siguen pudiendo insertarse directo; con la hora del servidor, un «Llegué» solo prueba
--     cuándo se tocó. Un chofer que toca Llegué y Entregado juntos, tarde, sale «a tiempo» por el Llegué si no hay GPS:
--     por eso el GPS manda cuando existe.
--   - pod_delivered_at / pickup_gps_at (la hora del toque) siguen viniendo del teléfono; el KPI solo las cree si no
--     son posteriores al evento (que ahora tiene hora del servidor).
--   - Con la cola sin señal, created_at = cuando llegó la señal (antes podía ser igual): el KPI usa la hora del toque.
--
-- No toca roles ni la base (nada de ALTER ROLE / ALTER DATABASE). Solo-base: sube package.json, no APP_VERSIONS.
-- Sin begin/commit propios: quien aplica envuelve el fichero en una transacción.
-- ===========================================================================

create or replace function public.order_events_sello_del_servidor()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  etapa text;
  previo text;
begin
  if current_user <> 'authenticated' then
    return NEW;
  end if;
  NEW.created_at := now();
  NEW.created_by := auth.uid();
  if NEW.kind in ('draft', 'pending_material', 'pending', 'rejected', 'approved', 'fulfilling', 'ready', 'picked_up', 'delivered', 'canceled') then
    select d.stage into etapa from public.deliveries d where d.id = NEW.delivery_id;
    if etapa is distinct from NEW.kind then
      raise exception 'order_events: % sin que la orden esté en esa etapa (está en %)', NEW.kind, coalesce(etapa, 'ninguna')
        using errcode = 'check_violation';
    end if;
    select e.kind into previo from public.order_events e
     where e.delivery_id = NEW.delivery_id
       and e.kind in ('draft', 'pending_material', 'pending', 'rejected', 'approved', 'fulfilling', 'ready', 'picked_up', 'delivered', 'canceled')
     order by e.created_at desc, e.id desc limit 1;
    if previo = NEW.kind then
      raise exception 'order_events: % repetido (la orden ya entró en esa etapa)', NEW.kind using errcode = 'check_violation';
    end if;
  end if;
  return NEW;
end;
$$;

drop trigger if exists order_events_sello_del_servidor on public.order_events;
create trigger order_events_sello_del_servidor
  before insert on public.order_events
  for each row execute function public.order_events_sello_del_servidor();

-- Comprobación
do $$
begin
  if not exists (select 1 from pg_trigger where tgname = 'order_events_sello_del_servidor' and tgrelid = 'public.order_events'::regclass) then
    raise exception 'La 398 no creó el disparador';
  end if;
end $$;

-- Reversión:
--   drop trigger if exists order_events_sello_del_servidor on public.order_events;
--   drop function if exists public.order_events_sello_del_servidor();
--   delete from public.schema_migrations where name = '398_order_events_sello_del_servidor.sql';

-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('398_order_events_sello_del_servidor.sql', '32ba68a401dd87af4e2bbd707d8003ac8b5c588c578512d9bbb4560ea4c82d6a') on conflict (name) do nothing;
