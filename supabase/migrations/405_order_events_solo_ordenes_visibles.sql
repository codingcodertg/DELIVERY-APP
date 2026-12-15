-- 405: auditoría de seguridad 2026-12-14, hallazgos MEDIOS 24 y 56.
-- ESCRITA, SIN APLICAR. Preparada el 2026-12-15 partiendo de la definición VIVA en producción (consulta de sólo lectura),
-- no del repo. Ver C:/CLAUDE/auditorias/2026-12-14/lote-base-de-datos.md.

set local lock_timeout = '5s';

-- VIVO: "order_events select" = has_deliveries_access() y "order_events insert self" = has_deliveries_access() and
-- created_by = auth.uid(). Nada ataba el evento a una orden que la persona pueda ver: cualquiera de Entregas leía el
-- historial y las notas de TODAS las órdenes (otras tiendas, otros choferes) y podía escribir notas en ellas.
-- Después: además, la orden tiene que ser visible para quien lee/escribe. El EXISTS corre con la RLS de quien llama
-- sobre public.deliveries ("auth read deliveries": tienda, chofer por nombre, almacén por etapa), así que la regla es
-- exactamente «ves el evento si ves la orden». Admin y quien no tiene tienda limitada no pierden nada.
-- Lo que NO hace esta migración: esconder las notas (kind='note') dentro de una orden visible; eso pide decidir quién
-- debe leerlas y queda fuera del lote.

drop policy if exists "order_events select" on public.order_events;
create policy "order_events select" on public.order_events
  for select to authenticated
  using (public.has_deliveries_access()
         and exists (select 1 from public.deliveries d where d.id = order_events.delivery_id));

drop policy if exists "order_events insert self" on public.order_events;
create policy "order_events insert self" on public.order_events
  for insert to authenticated
  with check (public.has_deliveries_access()
              and created_by = (select auth.uid())
              and exists (select 1 from public.deliveries d where d.id = order_events.delivery_id));

-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('405_order_events_solo_ordenes_visibles.sql', '77da3c0faefd7248a1b8211885b2f91c837eb7fa36d18ea87f7a433569bceac4') on conflict (name) do nothing;
