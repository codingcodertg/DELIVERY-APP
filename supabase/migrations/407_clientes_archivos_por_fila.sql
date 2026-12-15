-- 407: auditoría de seguridad 2026-12-14, hallazgo MEDIO 30.
-- ESCRITA, SIN APLICAR. Preparada el 2026-12-15 partiendo de la definición VIVA en producción (consulta de sólo lectura),
-- no del repo. Ver C:/CLAUDE/auditorias/2026-12-14/lote-base-de-datos.md.

set local lock_timeout = '5s';

-- VIVO: el cubo privado 'customer-files' (lectura: has_customers_access; borrar: customers_can_write) y la tabla
-- erp.customer_files (insertar/borrar: customers_can_write) no miraban de QUÉ cliente era el archivo: cualquiera con
-- Clientes leía los archivos de todos y quien escribe borraba los de cualquier tienda.
-- Los archivos se guardan en '<id del cliente>/<sello>-<nombre>' (src/lib/customers/archivos.ts). Después: además, el
-- cliente tiene que ser visible para quien lee/borra. El EXISTS corre con la RLS de erp.customers de quien llama
-- (customers_ve_la_fila: su tienda, sus clientes). Hoy el cubo está vacío (0 objetos, 2026-12-15).

drop policy if exists "customer files bucket read" on storage.objects;
create policy "customer files bucket read" on storage.objects
  for select to authenticated
  using (bucket_id = 'customer-files'
         and (select public.has_customers_access())
         and exists (select 1 from erp.customers c where c.id::text = split_part(objects.name, '/', 1)));

drop policy if exists "customer files bucket delete" on storage.objects;
create policy "customer files bucket delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'customer-files'
         and (select public.has_customers_access())
         and (select erp.customers_can_write())
         and exists (select 1 from erp.customers c where c.id::text = split_part(objects.name, '/', 1)));

drop policy if exists "customer files insert (writers)" on erp.customer_files;
create policy "customer files insert (writers)" on erp.customer_files
  for insert to authenticated
  with check ((select erp.customers_can_write())
              and exists (select 1 from erp.customers c where c.id = customer_files.customer_id));

drop policy if exists "customer files delete (writers)" on erp.customer_files;
create policy "customer files delete (writers)" on erp.customer_files
  for delete to authenticated
  using ((select erp.customers_can_write())
         and exists (select 1 from erp.customers c where c.id = customer_files.customer_id));

-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('407_clientes_archivos_por_fila.sql', '8f3e4da04a4e94d06fd828824f8df02c0451e7a19abc07f48a516b737cee1d52') on conflict (name) do nothing;
