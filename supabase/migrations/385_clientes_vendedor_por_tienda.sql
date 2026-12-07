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

-- @ledger-below
insert into public.schema_migrations (name, checksum)
  values ('385_clientes_vendedor_por_tienda.sql', '8b0802c67fb5bc165cc29639c291ed8202c0b5953f9c466e5dbdc2020f5f3a99') on conflict (name) do nothing;
