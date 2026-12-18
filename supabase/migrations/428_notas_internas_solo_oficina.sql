-- 428: Clientes — las notas internas solo para la oficina y los admins (D-NEXT, 2026-12-18).
--
-- Decisión del dueño (2026-12-18): las notas internas de la ficha (erp.customer_notes, 427) las ven y escriben SOLO la
-- oficina (rol `accounting`) y los admins (admin del hub o admin de Clientes = erp.es_admin_de_clientes()). Ni vendedor,
-- ni gerente, ni tienda, ni clientes. Con la 427 las leía todo el que veía la fila del cliente.
--
-- Se añade UNA política restrictiva (se suma a "customer notes gate" y a las dos permisivas de la 427, que no cambian).
-- La pantalla ya esconde el panel a los demás (veNotasInternas); esto es la puerta en la base.
-- Sin begin/commit propios. No toca roles de conexion ni la base.
-- Para deshacer: drop policy "customer notes solo oficina y admin" on erp.customer_notes; borrar la fila del registro.

drop policy if exists "customer notes solo oficina y admin" on erp.customer_notes;
create policy "customer notes solo oficina y admin" on erp.customer_notes as restrictive for all to authenticated
  using ((select erp.es_admin_de_clientes())
         or exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'accounting'))
  with check ((select erp.es_admin_de_clientes())
         or exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'accounting'));

do $chk$
begin
  if not exists (select 1 from pg_policies where schemaname = 'erp' and tablename = 'customer_notes'
                   and policyname = 'customer notes solo oficina y admin' and permissive = 'RESTRICTIVE') then
    raise exception '428: falta la politica restrictiva de notas internas';
  end if;
  if (select count(*) from pg_policies where schemaname = 'erp' and tablename = 'customer_notes') <> 4 then
    raise exception '428: customer_notes debe tener 4 politicas';
  end if;
end $chk$;

-- @ledger-below
insert into public.schema_migrations (name, checksum)
  values ('428_notas_internas_solo_oficina.sql', 'db102edc5c11dab50b0bdca74f2dfa3e53164f932fdc40c40d0af2d028a32958') on conflict (name) do nothing;
