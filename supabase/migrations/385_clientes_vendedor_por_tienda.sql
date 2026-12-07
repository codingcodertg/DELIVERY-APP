-- 385: Clientes — qué ve el vendedor depende de su tienda (D-NEXT, 2026-12-07).
--
-- Solicitud de ayuda 4013a8e6 (Roberto Rodriguez Jr, Admin, Customers · Customer list): «wes, bro = each rep can see all
-- customers of their store. mis, mca, phr, edg = see theirs and unassigned of their store. unassigned customers = can be
-- opened by reps».
--
-- Qué cambia respecto a la 217 / 382 (definición VIVA de produccion, 2026-12-07, con el admin de Clientes de la 241):
--   - Nueva columna erp.stores.reps_see_all_customers (por tienda, no a fuego). WES y BRO = true; el resto false.
--   - erp.customers_ve_la_fila (las dos firmas): SOLO cambia el vendedor (role = 'sales'). En su tienda ve:
--       * todo, si su tienda tiene reps_see_all_customers = true;
--       * si no, solo las filas sin vendedor (rep_id is null). Sus propias filas (rep_id / rep2_id / created_by) las sigue
--         viendo, esten en la tienda que esten.
--     Admin y admin de Clientes: todo. Gerente, oficina y demas roles: su tienda entera, como antes.
--   - erp.tiendas_de_clientes(): lee las tiendas con el ajuste (quien tiene Clientes; erp.stores tiene la puerta de ERP).
--   - erp.fija_reps_ven_todos_los_clientes(text, boolean): lo cambia el admin (o admin de Clientes). Sin politica UPDATE
--     sobre erp.stores: solo por aqui.
-- Las tablas hijas (customer_history, customer_associations) heredan por EXISTS sobre erp.customers: no se tocan.
-- Sin begin/commit propios.
--
-- Para deshacer:
--   recrear las dos erp.customers_ve_la_fila como estaban (el bloque «else (upper(...) = ... or (p.role = 'sales' and
--   (...)))» sin el «and (p.role is distinct from 'sales' ...)»), y
--   drop function erp.fija_reps_ven_todos_los_clientes(text, boolean); drop function erp.tiendas_de_clientes();
--   alter table erp.stores drop column reps_see_all_customers;
--   y recrear cuentas_de_clientes, busca_clientes_para_asociar, empresa_en_mis_tiendas, leads_cruce_en_mi_tienda,
--   asociados_de_la_empresa y asociaciones_pendientes sin la
--   condicion erp.customers_ve_la_fila(...) añadida al final (cuentas_de_clientes llamaba a una firma de 2 argumentos que
--   no existe: se dejo con la de 4).

alter table erp.stores add column if not exists reps_see_all_customers boolean not null default false;
update erp.stores set reps_see_all_customers = true where id in ('WES', 'BRO') and not reps_see_all_customers;

create or replace function erp.customers_ve_la_fila(p_rep uuid, p_creador uuid, p_store text)
  returns boolean language sql stable security definer set search_path = public as $fn$
  select coalesce((
    select case
      when p.role = 'admin' or (p.customers_role = 'admin' and 'customers' = any(coalesce(p.module_access, '{}'))) then true
      else (
        (
          upper(btrim(coalesce(p_store, ''))) = erp.customers_codigo_de_tienda(p.store)
          and (
            p.role is distinct from 'sales'
            or p_rep is null
            or coalesce((select s.reps_see_all_customers from erp.stores s where s.id = erp.customers_codigo_de_tienda(p.store)), false)
          )
        )
        or (p.role = 'sales' and (p_rep = auth.uid() or p_creador = auth.uid()))
      )
    end
    from public.profiles p where p.id = auth.uid()
  ), false);
$fn$;

create or replace function erp.customers_ve_la_fila(p_rep uuid, p_rep2 uuid, p_creador uuid, p_store text)
  returns boolean language sql stable security definer set search_path = public as $fn$
  select coalesce((
    select case
      when p.role = 'admin' or (p.customers_role = 'admin' and 'customers' = any(coalesce(p.module_access, '{}'))) then true
      else (
        (
          upper(btrim(coalesce(p_store, ''))) = erp.customers_codigo_de_tienda(p.store)
          and (
            p.role is distinct from 'sales'
            or p_rep is null
            or coalesce((select s.reps_see_all_customers from erp.stores s where s.id = erp.customers_codigo_de_tienda(p.store)), false)
          )
        )
        or (p.role = 'sales' and (p_rep = auth.uid() or p_rep2 = auth.uid() or p_creador = auth.uid()))
      )
    end
    from public.profiles p where p.id = auth.uid()
  ), false);
$fn$;

create or replace function erp.tiendas_de_clientes()
  returns table (id text, name text, reps_see_all_customers boolean)
  language sql stable security definer set search_path = '' as $fn$
  select s.id, s.name, s.reps_see_all_customers
  from erp.stores s
  where public.has_customers_access()
  order by s.id;
$fn$;
revoke all on function erp.tiendas_de_clientes() from public, anon;
grant execute on function erp.tiendas_de_clientes() to authenticated;

create or replace function erp.fija_reps_ven_todos_los_clientes(p_store text, p_valor boolean)
  returns void language plpgsql security definer set search_path = '' as $fn$
begin
  if not erp.es_admin_de_clientes() then
    raise exception 'only an admin can change this' using errcode = '42501';
  end if;
  if p_valor is null then
    raise exception 'value required' using errcode = '22023';
  end if;
  update erp.stores set reps_see_all_customers = p_valor where id = upper(btrim(coalesce(p_store, '')));
  if not found then
    raise exception 'store % not found', p_store using errcode = 'P0002';
  end if;
end;
$fn$;
revoke all on function erp.fija_reps_ven_todos_los_clientes(text, boolean) from public, anon;
grant execute on function erp.fija_reps_ven_todos_los_clientes(text, boolean) to authenticated;

-- ===========================================================================
-- Autocomprobacion (mira el catalogo)
-- ===========================================================================
do $chk$
declare def text; sig text;
begin
  foreach sig in array array['erp.customers_ve_la_fila(uuid,uuid,text)', 'erp.customers_ve_la_fila(uuid,uuid,uuid,text)'] loop
    def := pg_get_functiondef(sig::regprocedure);
    if position('reps_see_all_customers' in def) = 0 then raise exception '385: % no mira el ajuste de la tienda', sig; end if;
    if position('p_rep is null' in def) = 0 then raise exception '385: % no deja ver los sin vendedor', sig; end if;
    if position('p.customers_role = ''admin''' in def) = 0 then raise exception '385: % perdio el admin de Clientes (241)', sig; end if;
    if position('when p.role = ''admin''' in def) = 0 then raise exception '385: % perdio el admin', sig; end if;
  end loop;
  if (select count(*) from erp.stores where reps_see_all_customers and id in ('WES', 'BRO')) <> 2 then
    raise exception '385: WES y BRO deben ver todo';
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'erp' and tablename = 'customers' and policyname = 'customers solo los suyos (vendedor)') then
    raise exception '385: falta la politica de la 210';
  end if;
end $chk$;

-- ===========================================================================
-- Lectores security definer de erp.customers (revision de seguridad): ademas de la tienda, la misma regla de la fila.
-- Desde la definicion VIVA (2026-12-07). Solo se añade la condicion; nada mas cambia.
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.cuentas_de_clientes()
 RETURNS TABLE(account text, store text, contact text, phone text, address text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'erp'
AS $fn$
  select c.account::text,
         c.store::text,
         coalesce(nullif(btrim(c.contacts -> 0 ->> 'name'), ''), nullif(btrim(c.contact_name), ''))::text,
         coalesce(nullif(btrim(c.contacts -> 0 -> 'phones' ->> 0), ''), nullif(btrim(c.phone), ''))::text,
         nullif(btrim(c.address), '')::text
  from erp.customers c
  where public.has_deliveries_access()
    and c.archived_at is null
    and nullif(btrim(c.account), '') is not null
    and erp.customers_ve_la_fila(c.rep_id, c.rep2_id, c.created_by, c.store)
    and coalesce((
      select p.role = 'admin'
          or (coalesce(cardinality(p.visible_stores), 0) = 0 and nullif(btrim(p.store), '') is null)
          or (case upper(btrim(c.store))
                when 'BRO' then 'RDZ Brownsville' when 'EDG' then 'RDZ Edinburg' when 'MCA' then 'RDZ McAllen'
                when 'PHR' then 'RDZ Pharr' when 'WES' then 'RDZ Weslaco' when 'MIS' then 'RDZ Mission'
                else btrim(c.store) end)
             = any(case when coalesce(cardinality(p.visible_stores), 0) > 0 then p.visible_stores else array[btrim(p.store)] end)
      from public.profiles p where p.id = auth.uid()
    ), false)
  order by c.account, c.store;
$fn$;

CREATE OR REPLACE FUNCTION erp.busca_clientes_para_asociar(p_q text)
 RETURNS TABLE(company_id uuid, account text, stores text[], crm_type text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'erp'
AS $fn$
  with yo as (select erp.es_admin_de_clientes() as admin, erp.mis_tiendas_de_clientes() as tiendas),
  casan as (
    select distinct c.company_id
      from erp.customers c, yo
     where public.has_customers_access()
       and (yo.admin or erp.customers_ve_la_fila(c.rep_id, c.rep2_id, c.created_by, c.store))
       and erp.customers_can_write()
       and length(btrim(coalesce(p_q, ''))) >= 2
       and c.company_id is not null
       and c.archived_at is null
       and (c.account ilike '%' || btrim(p_q) || '%'
            or coalesce(c.unified_account, '') ilike '%' || btrim(p_q) || '%'
            or coalesce(c.contact_name, '') ilike '%' || btrim(p_q) || '%'
            or coalesce(c.phone, '') ilike '%' || btrim(p_q) || '%')
       and (yo.admin or exists (select 1 from erp.customers m
                                 where m.company_id = c.company_id
                                   and upper(btrim(coalesce(m.store, ''))) = any (yo.tiendas)
                                   and erp.customers_ve_la_fila(m.rep_id, m.rep2_id, m.created_by, m.store)))
  )
  select k.company_id,
         (array_agg(c.account order by c.id))[1],
         array_agg(distinct c.store) filter (where c.store is not null),
         (array_agg(coalesce(nullif(btrim(c.crm_type_group), ''), nullif(btrim(c.crm_type_store), '')) order by c.id)
            filter (where coalesce(nullif(btrim(c.crm_type_group), ''), nullif(btrim(c.crm_type_store), '')) is not null))[1]
    from casan k join erp.customers c on c.company_id = k.company_id and c.archived_at is null
         and (erp.es_admin_de_clientes() or erp.customers_ve_la_fila(c.rep_id, c.rep2_id, c.created_by, c.store))
   group by k.company_id
   order by 2
   limit 30;
$fn$;

CREATE OR REPLACE FUNCTION erp.empresa_en_mis_tiendas(p_company uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'erp'
AS $fn$
  select erp.es_admin_de_clientes()
      or exists (select 1 from erp.customers c
                  where c.company_id = p_company
                    and upper(btrim(coalesce(c.store, ''))) = any (erp.mis_tiendas_de_clientes())
                    and erp.customers_ve_la_fila(c.rep_id, c.rep2_id, c.created_by, c.store));
$fn$;

CREATE OR REPLACE FUNCTION public.leads_cruce_en_mi_tienda(p_customer bigint)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $fn$
  select p_customer is not null and exists (
    select 1 from erp.customers c
     where c.id = p_customer
       and upper(btrim(coalesce(c.store, ''))) <> ''
       and upper(btrim(coalesce(c.store, ''))) = erp.customers_codigo_de_tienda(public.leads_my_store())
       and erp.customers_ve_la_fila(c.rep_id, c.rep2_id, c.created_by, c.store)
  );
$fn$;

CREATE OR REPLACE FUNCTION erp.asociados_de_la_empresa(p_company uuid)
 RETURNS TABLE(id bigint, company_id uuid, account text, stores text[], crm_type text, all_archived boolean, created_by uuid, created_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'erp', 'pg_temp'
AS $fn$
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
     and (erp.es_admin_de_clientes() or erp.customers_ve_la_fila(c.rep_id, c.rep2_id, c.created_by, c.store))
   group by p.id, p.otra, p.created_by, p.created_at
   order by 3, p.id;
$fn$;

CREATE OR REPLACE FUNCTION erp.asociaciones_pendientes(p_company uuid)
 RETURNS TABLE(id bigint, op text, company_id uuid, account text, status text, requested_by uuid, created_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'erp', 'pg_temp'
AS $fn$
  select r.id, r.payload->>'op',
         case when (r.payload->>'company')::uuid = p_company then (r.payload->>'other')::uuid else (r.payload->>'company')::uuid end,
         case when erp.es_admin_de_clientes() or exists (
           select 1 from erp.customers o
            where o.company_id = case when (r.payload->>'company')::uuid = p_company then (r.payload->>'other')::uuid else (r.payload->>'company')::uuid end
              and erp.customers_ve_la_fila(o.rep_id, o.rep2_id, o.created_by, o.store))
         then case when (r.payload->>'company')::uuid = p_company then r.payload->>'associated_customer' else r.payload->>'account' end
         else null end,
         r.status, r.requested_by, r.created_at
    from erp.customer_requests r
   where public.has_customers_access()
     and exists (select 1 from erp.customers c
                  where c.company_id = p_company and erp.customers_ve_la_fila(c.rep_id, c.rep2_id, c.created_by, c.store))
     and r.kind = 'asociacion' and r.status in ('pending', 'review')
     and p_company in ((r.payload->>'company')::uuid, (r.payload->>'other')::uuid)
   order by r.created_at, r.id;
$fn$;

-- Autocomprobacion: en cada lector, CADA alias de erp.customers lleva la regla de la fila con ese alias.
do $chk2$
declare def text; sig text; al text; n int; parts text[]; i int;
begin
  foreach sig in array array['public.cuentas_de_clientes()', 'erp.busca_clientes_para_asociar(text)', 'erp.empresa_en_mis_tiendas(uuid)', 'public.leads_cruce_en_mi_tienda(bigint)', 'erp.asociados_de_la_empresa(uuid)', 'erp.asociaciones_pendientes(uuid)'] loop
    def := pg_get_functiondef(sig::regprocedure);
    parts := regexp_split_to_array(def, 'erp\.customers\s+');
    n := 0;
    for i in 2 .. coalesce(array_length(parts, 1), 0) loop
      al := substring(parts[i] from '^([a-z_][a-z0-9_]*)');
      if al is null or al in ('where', 'on', 'join', 'group', 'order', 'limit') then continue; end if;
      n := n + 1;
      -- la regla con ESE alias, en el mismo tramo (antes de la siguiente lectura de erp.customers)
      if position(format('erp.customers_ve_la_fila(%1$s.rep_id, %1$s.rep2_id, %1$s.created_by, %1$s.store)', al) in parts[i]) = 0 then
        raise exception '385: % lee erp.customers % (lectura %) sin la regla de la fila', sig, al, n;
      end if;
    end loop;
    if n = 0 then raise exception '385: % no lee erp.customers con alias', sig; end if;
  end loop;
end $chk2$;

-- @ledger-below
insert into public.schema_migrations (name, checksum)
  values ('385_clientes_vendedor_por_tienda.sql', 'd78555d3848be2aa5474d6b43517c0e0840fee277de5cec75db253bb98e2d07e') on conflict (name) do nothing;
