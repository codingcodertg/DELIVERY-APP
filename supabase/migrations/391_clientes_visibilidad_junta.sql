-- 389: Clientes — visibilidad del vendedor tras la junta del dueño con Roberto (D-NEXT, 2026-12-08). ESCRITA, SIN APLICAR.
--
-- Roberto, junta 2026-12-08 [00:26:39]: «Weslaco and Brownsville see every customer and I change it. They see all the
-- unassigned and theirs, but not other people's. Mission store, current rep is Magali. She can also see McAllen's
-- unassigned … because they're a shared store».
--
-- Las tres reglas y donde viven:
--   1) Weslaco y 2) Brownsville: los suyos + los sin vendedor de su tienda. Es la regla que la 385 ya aplica cuando
--      erp.stores.reps_see_all_customers = false: NO hace falta funcion. Se apaga con el script
--      scripts/clientes/visibilidad-junta-2026-12-08.mjs (dato, con respaldo; no se corre aqui).
--   3) Mission ve ademas los sin vendedor de McAllen: columna nueva erp.stores.reps_see_unassigned_from text[] (por tienda,
--      no por persona). Se descarto profiles.visible_stores: para ventas tambien corta las ORDENES (tiendas_visibles(),
--      131) — a Magaly le quitaria las ordenes de las otras tiendas — y ensancharia a quien ya la tiene (Everto: PHR+MCA).
--      El valor MIS -> {MCA} lo pone el mismo script.
--
-- erp.customers_ve_la_fila (las dos firmas): copiadas de la definicion VIVA de produccion (pg_get_functiondef,
-- 2026-12-08, = 385). Solo se añade el bloque «-- 389». Admin, admin de Clientes, gerente y oficina: sin cambio.
-- erp.tiendas_de_clientes(): devuelve tambien reps_see_unassigned_from (cambia la forma: drop + create + grants).
-- Sin begin/commit propios.
--
-- Para deshacer:
--   recrear las dos erp.customers_ve_la_fila sin el bloque «-- 389» (texto de la 385);
--   drop function erp.tiendas_de_clientes(); recrearla como en la 385 (con sus grants);
--   alter table erp.stores drop column reps_see_unassigned_from;

alter table erp.stores add column if not exists reps_see_unassigned_from text[] not null default '{}';

CREATE OR REPLACE FUNCTION erp.customers_ve_la_fila(p_rep uuid, p_creador uuid, p_store text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
        -- 389: Mission (y la tienda que se marque) ve tambien los SIN vendedor de otras tiendas (reps_see_unassigned_from).
        or (
          p.role = 'sales'
          and p_rep is null
          and upper(btrim(coalesce(p_store, ''))) = any(coalesce((select s.reps_see_unassigned_from from erp.stores s where s.id = erp.customers_codigo_de_tienda(p.store)), '{}'))
        )
      )
    end
    from public.profiles p where p.id = auth.uid()
  ), false);
$function$;

CREATE OR REPLACE FUNCTION erp.customers_ve_la_fila(p_rep uuid, p_rep2 uuid, p_creador uuid, p_store text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
        -- 389: Mission (y la tienda que se marque) ve tambien los SIN vendedor de otras tiendas (reps_see_unassigned_from).
        or (
          p.role = 'sales'
          and p_rep is null
          and upper(btrim(coalesce(p_store, ''))) = any(coalesce((select s.reps_see_unassigned_from from erp.stores s where s.id = erp.customers_codigo_de_tienda(p.store)), '{}'))
        )
      )
    end
    from public.profiles p where p.id = auth.uid()
  ), false);
$function$;

drop function if exists erp.tiendas_de_clientes();
create function erp.tiendas_de_clientes()
  returns table (id text, name text, reps_see_all_customers boolean, reps_see_unassigned_from text[])
  language sql stable security definer set search_path = '' as $fn$
  select s.id, s.name, s.reps_see_all_customers, s.reps_see_unassigned_from
  from erp.stores s
  where public.has_customers_access()
  order by s.id;
$fn$;
revoke all on function erp.tiendas_de_clientes() from public, anon;
grant execute on function erp.tiendas_de_clientes() to authenticated;

-- ===========================================================================
-- Autocomprobacion (mira el catalogo)
-- ===========================================================================
do $chk$
declare def text; sig text;
begin
  foreach sig in array array['erp.customers_ve_la_fila(uuid,uuid,text)', 'erp.customers_ve_la_fila(uuid,uuid,uuid,text)'] loop
    def := pg_get_functiondef(sig::regprocedure);
    if position('reps_see_unassigned_from' in def) = 0 then raise exception '389: % no mira las otras tiendas', sig; end if;
    if position('reps_see_all_customers' in def) = 0 then raise exception '389: % perdio el ajuste de la 385', sig; end if;
    if position('p.customers_role = ''admin''' in def) = 0 then raise exception '389: % perdio el admin de Clientes (241)', sig; end if;
    if position('when p.role = ''admin''' in def) = 0 then raise exception '389: % perdio el admin', sig; end if;
  end loop;
  if position('p_rep2 = auth.uid()' in pg_get_functiondef('erp.customers_ve_la_fila(uuid,uuid,uuid,text)'::regprocedure)) = 0 then
    raise exception '389: la de 4 argumentos perdio el segundo vendedor (382)';
  end if;
  if not has_function_privilege('authenticated', 'erp.tiendas_de_clientes()', 'execute') then
    raise exception '389: tiendas_de_clientes sin grant';
  end if;
end $chk$;
-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('389_clientes_visibilidad_junta.sql', 'c7bd6a93725af710cec3a98acb5ebd95d061162566def3dde87fbbb93ec7bdaa') on conflict (name) do nothing;
