-- 430: Entregas — quien creó la orden o es su vendedor la sigue viendo aunque la mueva a una tienda que no ve (ayuda de Angel Cabrera, 2026-12-19).
--
-- Qué pasaba (medido en producción con ROLLBACK): Angel (visible_stores = {RDZ McAllen}) creó y es vendedor de la orden
-- M-57618 (store = RDZ Mission, pickup = RDZ McAllen). La veía solo por el pickup. Al cambiar «Pickup Warehouse» a
-- RDZ Mission la fila nueva ya no pasaba «auth read deliveries» (131) y la base rechazaba el UPDATE con 42501
-- («new row violates row-level security policy»): 6 PATCH 403 entre 16:49 y 16:50 UTC.
--
-- Cambio: a la condición de tiendas de «auth read deliveries» se suma «created_by = yo o assigned_sales_rep = yo».
-- Lo demás de la política (acceso, chofer, almacén, entrenamiento) queda igual que en producción.
-- PENDIENTE DE DECISIÓN DEL DUEÑO antes de aplicar: quien tiene tiendas marcadas vería también sus órdenes de otras tiendas.
-- Sin begin/commit propios. No toca roles de conexion ni la base.
-- Para deshacer: alter policy con la condición anterior (sin las dos últimas líneas de la USING).

alter policy "auth read deliveries" on public.deliveries using (
(( SELECT has_deliveries_access() AS has_deliveries_access) AND (is_training OR
CASE ( SELECT p.role FROM profiles p WHERE (p.id = ( SELECT auth.uid() AS uid)))
    WHEN 'driver'::text THEN ((created_by = ( SELECT auth.uid() AS uid)) OR (assigned_driver = ( SELECT p.full_name FROM profiles p WHERE (p.id = ( SELECT auth.uid() AS uid)))))
    WHEN 'warehouse'::text THEN (stage = ANY (ARRAY['approved'::text, 'fulfilling'::text, 'ready'::text, 'picked_up'::text, 'delivered'::text]))
    ELSE true
END) AND (is_training OR (( SELECT tiendas_visibles() AS tiendas_visibles) IS NULL) OR (btrim(COALESCE(store, ''::text)) = ''::text) OR (lower(btrim(COALESCE(store, ''::text))) = ANY (( SELECT tiendas_visibles() AS tiendas_visibles)::text[])) OR (lower(btrim(COALESCE(pickup_name, ''::text))) = ANY (( SELECT tiendas_visibles() AS tiendas_visibles)::text[])) OR (lower(btrim(COALESCE(delivery_name, ''::text))) = ANY (( SELECT tiendas_visibles() AS tiendas_visibles)::text[]))
     -- 430: quien la creó o es su vendedor la sigue viendo aunque cambie las tiendas.
     OR (created_by = ( SELECT auth.uid() AS uid)) OR (assigned_sales_rep = ( SELECT auth.uid() AS uid))))
);

do $chk$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'deliveries'
                   and policyname = 'auth read deliveries' and qual like '%assigned_sales_rep%') then
    raise exception '430: la politica de lectura no incluye al vendedor';
  end if;
end $chk$;

-- @ledger-below
insert into public.schema_migrations (name, checksum)
  values ('430_entregas_ve_las_suyas_fuera_de_su_tienda.sql', '77fbce878550bd358290d34808e1eff03a428d33c4f45e616c5806b44e7b5c6f') on conflict (name) do nothing;
