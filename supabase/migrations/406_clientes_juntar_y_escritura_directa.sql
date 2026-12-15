-- 406: auditoría de seguridad 2026-12-14, hallazgos MEDIOS 29, 32, 33 y 58.
-- ESCRITA, SIN APLICAR. Preparada el 2026-12-15 partiendo de la definición VIVA en producción (consulta de sólo lectura),
-- no del repo. Ver C:/CLAUDE/auditorias/2026-12-14/lote-base-de-datos.md.

set local lock_timeout = '5s';

-- 1) erp.junta_clientes (envoltura de junta_clientes_189, SECURITY DEFINER) no comprobaba nada: cualquier vendedor o
--    gerente con Clientes juntaba dos clientes cualesquiera, de cualquier tienda. Se copia la definición VIVA y sólo se
--    añade la comprobación del admin de Clientes. junta_clientes_189 no tiene EXECUTE para authenticated (vivo), así
--    que no hay otra puerta.
-- 2) "customers solo los suyos (vendedor)" era PERMISSIVE FOR ALL: además de limitar la lectura, abría UPDATE y DELETE
--    directos a ventas y gerentes sobre sus filas, saltándose la regla de la 241 (los cambios van como solicitud y los
--    aprueba el admin). Se recrea igual pero FOR SELECT. Escribir queda en "customers update (admin)" y
--    "customers delete (admin)".
-- 3) "customers insert (writers)" (customers_can_write) dejaba a ventas y gerentes CREAR clientes directo en cualquier
--    tienda. Pasa a erp.es_admin_de_clientes(), igual que update y delete. Los demás piden el alta por
--    erp.customer_requests. En 60 días (customer_history) todas las altas y ediciones directas las hicieron admins
--    o el servicio: nadie pierde algo que use hoy.

CREATE OR REPLACE FUNCTION erp.junta_clientes(p_a bigint, p_b bigint)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  destino uuid;
begin
  -- 406: juntar empresas es del admin de Clientes (241: los cambios directos a clientes son suyos; la pantalla
  -- /customers/juntar ya sólo se abre para él). Sin JWT (servicio) pasa como antes.
  if auth.uid() is not null and not erp.es_admin_de_clientes() then
    raise exception 'Not allowed: only a customers admin can merge customers' using errcode = '42501';
  end if;
  perform set_config('rtg.junta', coalesce(p_a::text, '?') || ',' || coalesce(p_b::text, '?'), true);
  destino := erp.junta_clientes_189(p_a, p_b);
  perform set_config('rtg.junta', '', true);
  return destino;
end $function$;

drop policy if exists "customers solo los suyos (vendedor)" on erp.customers;
create policy "customers solo los suyos (vendedor)" on erp.customers
  for select to authenticated
  using (erp.customers_ve_la_fila(rep_id, rep2_id, created_by, store)
         and exists (select 1 from public.profiles p
                     where p.id = (select auth.uid()) and p.role = any (array['admin','manager','sales'])));

drop policy if exists "customers insert (writers)" on erp.customers;
create policy "customers insert (admin)" on erp.customers
  for insert to authenticated
  with check ((select erp.es_admin_de_clientes()));

-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('406_clientes_juntar_y_escritura_directa.sql', '774b5b4e02a4978f2f9891f68cb46b8bb2824a4980ee718bb4d3d26cb0568b06') on conflict (name) do nothing;
