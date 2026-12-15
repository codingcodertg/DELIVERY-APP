-- 400: auditoría de seguridad 2026-12-14, hallazgos ALTOS 2 y 3. ESCRITA, SIN APLICAR.
--
-- 2) erp.current_app_role() devolvía profiles.erp_role aunque el usuario ya no tuviera el módulo ERP.
--    Las funciones SECURITY DEFINER de costos (product_cost, store_product_cost, price_history_cost) y las
--    de escritura (064) solo miran current_app_role(), así que quitar el módulo no quitaba el poder.
--    Se parte de la definición VIVA en producción (consultada 2026-12-14, sólo lectura):
--      select erp_role from public.profiles where id = auth.uid()   -- sql, stable, security definer, search_path ''
--    y solo se añade la condición public.has_erp_access(). CREATE OR REPLACE conserva dueño y permisos.
--
-- 3) deliveries.pod_signature era texto libre y se pintaba en <img src="..."> del comprobante (XSS).
--    CHECK: null o data:image/(png|jpeg|webp);base64,... — la misma forma que firmaSegura() en src/lib/slip.ts.
--    En producción (2026-12-14) hay 3 firmas y las 3 cumplen la forma.

create or replace function erp.current_app_role()
 returns text
 language sql
 stable security definer
 set search_path to ''
as $function$
  select p.erp_role from public.profiles p
  where p.id = auth.uid() and public.has_erp_access()
$function$;

alter table public.deliveries
  drop constraint if exists deliveries_pod_signature_forma;
alter table public.deliveries
  add constraint deliveries_pod_signature_forma
  check (pod_signature is null or pod_signature ~ '^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$');

-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('400_auditoria_erp_rol_y_firma.sql', '29fd9f97f7c3979230c5ca97b8c1e1690f576aad04110d83a98749bc95717ef5') on conflict (name) do nothing;
