-- 382 · Un cliente puede tener DOS vendedores de comisión (D-NEXT). El dueño, 2026-12-05, sobre la lista de Roberto
-- (CUST (3).xlsx, hoja ASSIGN), donde EL CHAMIZAL sale con FR y MR-PRE y RICH HERITAGE con EP y FR: «al mismo cliente
-- asígnale ambos».
--
-- Lo menos invasivo: dos columnas en la misma fila, no una tabla aparte. Toda la seguridad de Clientes mira la FILA
-- (`erp.customers_ve_la_fila(rep_id, created_by, store)`), y «Pre-existing» sale de las iniciales de cada vendedor.
--   rep2_id     uuid  → el segundo vendedor de comisión (perfil del hub). null = solo uno, como hasta hoy.
--   rep2_store  text  → sus iniciales (p. ej. «MR-PRE» para marcarlo «· Pre-existing»), como rep_store para rep_id.
--
-- La regla de quién ve la fila: una sobrecarga NUEVA de 4 argumentos de erp.customers_ve_la_fila (copiada de la
-- definición EN VIVO, leída 2026-12-06 con pg_get_functiondef, con «or p_rep2 = auth.uid()» añadido). La de 3
-- argumentos NO se toca (sin DEFAULT en la nueva, para que las llamadas de 3 sigan sin ambigüedad). Las dos políticas
-- de erp.customers y las tres funciones que la llaman se re-crean desde su texto en vivo cambiando SOLO esa llamada.
-- aprueba_solicitud_de_cliente / aprueba_edicion_de_cliente no se tocan: el segundo vendedor lo pone solo el admin,
-- no viaja en solicitudes.
--
-- Aviso (no se arregla aquí): public.cuentas_de_clientes() en vivo llama a customers_ve_la_fila con DOS argumentos,
-- que ya no existe; hoy falla con 42883 para cualquiera que la llame.

alter table erp.customers
  add column if not exists rep2_id uuid references public.profiles(id) on delete set null,
  add column if not exists rep2_store text;

create index if not exists customers_rep2_id_idx on erp.customers (rep2_id) where rep2_id is not null;

alter table erp.customers drop constraint if exists customers_rep2_distinto;
alter table erp.customers add constraint customers_rep2_distinto check (rep2_id is null or rep2_id is distinct from rep_id);

CREATE FUNCTION erp.customers_ve_la_fila(p_rep uuid, p_rep2 uuid, p_creador uuid, p_store text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $$
  select coalesce((
    select case
      when p.role = 'admin' or (p.customers_role = 'admin' and 'customers' = any(coalesce(p.module_access, '{}'))) then true
      else (
        upper(btrim(coalesce(p_store, ''))) = erp.customers_codigo_de_tienda(p.store)
        or (p.role = 'sales' and (p_rep = auth.uid() or p_rep2 = auth.uid() or p_creador = auth.uid()))
      )
    end
    from public.profiles p where p.id = auth.uid()
  ), false);
$$;

revoke all on function erp.customers_ve_la_fila(uuid, uuid, uuid, text) from public, anon;
grant execute on function erp.customers_ve_la_fila(uuid, uuid, uuid, text) to authenticated, service_role;

-- Las dos políticas, iguales a las de hoy (PERMISSIVE, to authenticated) salvo la llamada.
drop policy if exists "customers read (estimador y leads)" on erp.customers;
create policy "customers read (estimador y leads)" on erp.customers for select to authenticated
  using ((has_estimator_access() or has_leads_access()) and erp.customers_ve_la_fila(rep_id, rep2_id, created_by, store));

drop policy if exists "customers solo los suyos (vendedor)" on erp.customers;
create policy "customers solo los suyos (vendedor)" on erp.customers for all to authenticated
  using (erp.customers_ve_la_fila(rep_id, rep2_id, created_by, store)
         and exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = any (array['admin', 'manager', 'sales'])))
  with check (erp.customers_ve_la_fila(rep_id, rep2_id, created_by, store)
         and exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = any (array['admin', 'manager', 'sales'])));

-- Las tres funciones que preguntan «¿veo alguna fila de esta empresa?», desde su definición en vivo.
CREATE OR REPLACE FUNCTION erp.propone_asociaciones(p_customer bigint, p_add uuid[] DEFAULT '{}'::uuid[], p_remove bigint[] DEFAULT '{}'::bigint[], p_nota text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'erp', 'pg_temp'
AS $$
declare
  fila erp.customers%rowtype;
  admin boolean := erp.es_admin_de_clientes();
  otra uuid;
  par erp.customer_associations%rowtype;
  nombre text;
  aplicadas int := 0;
  pedidas bigint[] := '{}';
  nuevo bigint;
  par_id bigint;
  nota text := nullif(btrim(coalesce(p_nota, '')), '');
begin
  if not (public.has_customers_access() and erp.customers_can_write()) then
    raise exception 'You can''t change associations' using errcode = '42501';
  end if;
  select * into fila from erp.customers where id = p_customer;
  if not found or not erp.customers_ve_la_fila(fila.rep_id, fila.rep2_id, fila.created_by, fila.store) then
    raise exception 'Customer not found' using errcode = 'P0002';
  end if;
  if fila.company_id is null then raise exception 'Customer has no company' using errcode = '22023'; end if;

  foreach otra in array coalesce(p_add, '{}') loop
    if otra is null or otra = fila.company_id then raise exception 'A customer can''t be associated with itself' using errcode = '22023'; end if;
    if not exists (select 1 from erp.customers c where c.company_id = otra) then raise exception 'Customer not found' using errcode = 'P0002'; end if;
    if not admin and not erp.empresa_en_mis_tiendas(otra) then
      raise exception 'You can only associate customers of your store(s)' using errcode = '42501';
    end if;
    if exists (select 1 from erp.customer_associations x
                where least(x.company_a, x.company_b) = least(fila.company_id, otra)
                  and greatest(x.company_a, x.company_b) = greatest(fila.company_id, otra)) then
      raise exception 'They are already associated' using errcode = '23505';
    end if;
    if exists (select 1 from erp.customer_requests r
                where r.kind = 'asociacion' and r.status in ('pending', 'review') and r.payload->>'op' = 'add'
                  and least((r.payload->>'company')::uuid, (r.payload->>'other')::uuid) = least(fila.company_id, otra)
                  and greatest((r.payload->>'company')::uuid, (r.payload->>'other')::uuid) = greatest(fila.company_id, otra)) then
      raise exception 'That association is already waiting for approval' using errcode = '23505';
    end if;
    if admin then
      insert into erp.customer_associations (company_a, company_b) values (fila.company_id, otra);
      aplicadas := aplicadas + 1;
    else
      select c.account into nombre from erp.customers c where c.company_id = otra order by (c.archived_at is not null), c.id limit 1;
      insert into erp.customer_requests (requested_by, stores, kind, customer_id, payload, note)
        values (auth.uid(), array[coalesce(fila.store, '?')], 'asociacion', fila.id,
                jsonb_build_object('op', 'add', 'company', fila.company_id, 'other', otra, 'account', fila.account, 'associated_customer', nombre),
                nota)
        returning id into nuevo;
      pedidas := pedidas || nuevo;
    end if;
  end loop;

  foreach par_id in array coalesce(p_remove, '{}') loop
    select * into par from erp.customer_associations where id = par_id;
    if not found or fila.company_id not in (par.company_a, par.company_b) then
      raise exception 'Association not found' using errcode = 'P0002';
    end if;
    otra := case when par.company_a = fila.company_id then par.company_b else par.company_a end;
    if admin then
      delete from erp.customer_associations where id = par.id;
      aplicadas := aplicadas + 1;
    else
      if exists (select 1 from erp.customer_requests r
                  where r.kind = 'asociacion' and r.status in ('pending', 'review') and r.payload->>'op' = 'remove'
                    and least((r.payload->>'company')::uuid, (r.payload->>'other')::uuid) = least(fila.company_id, otra)
                    and greatest((r.payload->>'company')::uuid, (r.payload->>'other')::uuid) = greatest(fila.company_id, otra)) then
        raise exception 'That removal is already waiting for approval' using errcode = '23505';
      end if;
      select c.account into nombre from erp.customers c where c.company_id = otra order by (c.archived_at is not null), c.id limit 1;
      insert into erp.customer_requests (requested_by, stores, kind, customer_id, payload, note)
        values (auth.uid(), array[coalesce(fila.store, '?')], 'asociacion', fila.id,
                jsonb_build_object('op', 'remove', 'company', fila.company_id, 'other', otra, 'account', fila.account, 'associated_customer', nombre),
                nota)
        returning id into nuevo;
      pedidas := pedidas || nuevo;
    end if;
  end loop;

  return jsonb_build_object('applied', aplicadas, 'requests', to_jsonb(pedidas));
end $$;

CREATE OR REPLACE FUNCTION erp.asociaciones_pendientes(p_company uuid)
 RETURNS TABLE(id bigint, op text, company_id uuid, account text, status text, requested_by uuid, created_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'erp', 'pg_temp'
AS $$
  select r.id, r.payload->>'op',
         case when (r.payload->>'company')::uuid = p_company then (r.payload->>'other')::uuid else (r.payload->>'company')::uuid end,
         case when (r.payload->>'company')::uuid = p_company then r.payload->>'associated_customer' else r.payload->>'account' end,
         r.status, r.requested_by, r.created_at
    from erp.customer_requests r
   where public.has_customers_access()
     and exists (select 1 from erp.customers c
                  where c.company_id = p_company and erp.customers_ve_la_fila(c.rep_id, c.rep2_id, c.created_by, c.store))
     and r.kind = 'asociacion' and r.status in ('pending', 'review')
     and p_company in ((r.payload->>'company')::uuid, (r.payload->>'other')::uuid)
   order by r.created_at, r.id;
$$;

CREATE OR REPLACE FUNCTION erp.asociados_de_la_empresa(p_company uuid)
 RETURNS TABLE(id bigint, company_id uuid, account text, stores text[], crm_type text, all_archived boolean, created_by uuid, created_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'erp', 'pg_temp'
AS $$
  with puede as (
    select public.has_customers_access()
       and exists (select 1 from erp.customers c
                    where c.company_id = p_company
                      and erp.customers_ve_la_fila(c.rep_id, c.rep2_id, c.created_by, c.store)) as si
  ), pares as (
    select x.id, case when x.company_a = p_company then x.company_b else x.company_a end as otra, x.created_by, x.created_at
      from erp.customer_associations x, puede
     where puede.si and p_company in (x.company_a, x.company_b)
  )
  select p.id, p.otra,
         (array_agg(c.account order by (c.archived_at is not null), c.id))[1],
         array_agg(distinct c.store) filter (where c.store is not null and c.archived_at is null),
         (array_agg(coalesce(nullif(btrim(c.crm_type_group), ''), nullif(btrim(c.crm_type_store), '')) order by (c.archived_at is not null), c.id)
            filter (where coalesce(nullif(btrim(c.crm_type_group), ''), nullif(btrim(c.crm_type_store), '')) is not null))[1],
         bool_and(c.archived_at is not null),
         p.created_by, p.created_at
    from pares p join erp.customers c on c.company_id = p.otra
   group by p.id, p.otra, p.created_by, p.created_at
   order by 3, p.id;
$$;


-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('382_dos_vendedores_de_comision.sql', 'c4c6e50a03354dcf937a9d4e251325bed759799432a541abfa6d9d3b1b904c73') on conflict (name) do nothing;
