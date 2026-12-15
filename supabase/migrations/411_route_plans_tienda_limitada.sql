-- 411: auditoría de seguridad 2026-12-14, hallazgo MEDIO 27. OJO: quita una pantalla a 4 personas, ver resumen.
-- ESCRITA, SIN APLICAR. Preparada el 2026-12-15 partiendo de la definición VIVA en producción (consulta de sólo lectura),
-- no del repo. Ver C:/CLAUDE/auditorias/2026-12-14/lote-base-de-datos.md.

set local lock_timeout = '5s';

-- route_plans/route_plan_stops ignoraban el límite de tiendas por persona de la 131 (profiles.visible_stores): un gerente
-- u office limitado a su tienda leía los planes de ruta de toda la empresa (órdenes, direcciones, choferes).
-- Después: los roles de oficina leen planes sólo si NO tienen tiendas limitadas (tiendas_visibles() is null), igual que
-- la rama «sin límite» de la lectura de deliveries. Almacén, igual que hoy (sólo publicados). Las paradas siguen
-- colgando de que el plan sea visible.

drop policy if exists "route_plans select" on public.route_plans;
create policy "route_plans select" on public.route_plans
  for select to authenticated
  using ((select public.has_deliveries_access())
         and ((((select public.current_user_role()) = any (array['admin','logistics','manager','accounting']))
               and (select public.tiendas_visibles()) is null)
              or (((select public.current_user_role()) = 'warehouse') and (status = 'published'))));

-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('411_route_plans_tienda_limitada.sql', 'e0850063720b9e6911507b1f4dcc585890ed4702d86da080a8e6c7cc00e1286f') on conflict (name) do nothing;
