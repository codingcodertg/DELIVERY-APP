-- 438: Clientes — el vendedor que cambia de tienda conserva 30 días sus cuentas de la tienda anterior (D-NEXT, 2026-12-21).
--
-- ESCRITA Y ENSAYADA, SIN APLICAR. Funciona igual antes o después de la 432 (no cambia firmas ni columnas).
--
-- QUÉ PASABA. erp.customers_ve_la_fila deja ver al vendedor «los suyos» (rep_id, rep2_id o created_by) de CUALQUIER tienda y
-- para siempre: al cambiarlo de tienda solo perdía los sin vendedor de la anterior.
-- QUÉ PASA AHORA
--   1. Un disparador en profiles apunta el traslado (erp.customer_rep_relocations) cuando la tienda de un vendedor (sales)
--      pasa de una real a otra real. «Edinburg» y «RDZ Edinburg» son la misma. Sin tienda -> tienda no es un traslado.
--      Mission comparte los clientes de McAllen: pasar de McAllen a Mission no abre la cuenta, y salir de Mission la abre
--      para los de McAllen. Volver a la tienda de antes cancela su cuenta; si vuelve dentro de los 30 días es deshacer: tampoco abre la inversa.
--   2. Durante 30 días de Texas (el del cambio es el 1.º) sigue viendo sus filas de la tienda anterior. Después,
--      customers_ve_la_fila ya no cuenta «los suyos» de esa tienda. No se borra nada ni se le quita la asignación.
--   3. Dos excepciones, fila a fila (en las dos políticas de lectura de erp.customers): la que tiene una solicitud
--      abierta suya (pending o review) para añadirla a su tienda de ahora se ve hasta que se decida, y la que se le asignó o
--      creó DESPUÉS del traslado, siempre: es una asignación a propósito, no lo que se trajo.
--   4. erp.mis_clientes_del_traslado(): lo que la pantalla necesita para la cuenta atrás.
-- NO CAMBIA: admin, admin de Clientes, gerente, oficina; las tiendas donde el vendedor ve todo; los sin vendedor;
-- Mission -> McAllen; ni las cuentas que un vendedor lleva en otra tienda sin haberse mudado de ella. «Tiendas que ve»
-- (visible_stores) no cuenta aquí, como hasta hoy. Con la tabla vacía, nadie ve ni una fila más ni menos: no hay
-- traslados hacia atrás.
-- SE ACEPTA: las funciones definer que solo llaman a customers_ve_la_fila (cuentas del formulario de orden, cruce de Leads,
-- asociaciones) no conocen las dos excepciones: ahí la fila deja de salir el día 30. Tienda -> ninguna -> otra tienda, en dos
-- pasos, no cuenta como traslado.
--
-- PARA DESHACER: drop trigger profiles_zz_traslado_de_vendedor on public.profiles;
--   alter policy de las dos de lectura de erp.customers: quitar «id = any (…) or»;
--   re-crear las dos customers_ve_la_fila como en la 391; drop function erp.mis_clientes_del_traslado(),
--   erp.apunta_traslado_de_vendedor(), erp.customers_tienda_normalizada(text); drop table erp.customer_rep_relocations;
--   borrar la fila del registro.
-- Sin begin/commit propios. No toca roles de conexion ni la base.

set local lock_timeout = '5s';

-- La función viva tiene que ser la que se leyó al escribir esto (2026-12-21): otra migración pudo cambiarla entre medias.
do $viva$
declare
  h4 text := (select md5(replace(prosrc, E'\r', '')) from pg_proc where oid = 'erp.customers_ve_la_fila(uuid,uuid,uuid,text)'::regprocedure);
  h3 text := (select md5(replace(prosrc, E'\r', '')) from pg_proc where oid = 'erp.customers_ve_la_fila(uuid,uuid,text)'::regprocedure);
begin
  if to_regclass('erp.customer_rep_relocations') is null
     and (h4 <> '21b68526d1dac60c998145528e591465' or h3 <> '460dda41446301ebf4721a28e25d4c6b') then
    raise exception '438: customers_ve_la_fila cambio desde que se escribio esta migracion: rehacerla desde la viva';
  end if;
end $viva$;

-- ---- El registro de traslados -------------------------------------------------------------------------------------

create table if not exists erp.customer_rep_relocations (
  id bigint generated always as identity primary key,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  from_store text not null references erp.stores(id),
  to_store text not null references erp.stores(id),
  moved_at timestamptz not null default now(),
  -- El día de Texas del cambio. El primero sin verlas es moved_on + 30.
  moved_on date not null default ((now() at time zone 'America/Chicago')::date),
  moved_by uuid,
  cancelled_at timestamptz,
  constraint customer_rep_relocations_distintas check (from_store <> to_store)
);
create unique index if not exists customer_rep_relocations_abierto
  on erp.customer_rep_relocations (profile_id, from_store) where cancelled_at is null;

-- Lo escribe solo el disparador. Lo leen el propio vendedor y el admin de Clientes.
alter table erp.customer_rep_relocations enable row level security;
revoke all on erp.customer_rep_relocations from public, anon, authenticated, service_role;
grant select on erp.customer_rep_relocations to authenticated, service_role;
drop policy if exists "relocations read own or admin" on erp.customer_rep_relocations;
create policy "relocations read own or admin" on erp.customer_rep_relocations for select to authenticated
  using (profile_id = (select auth.uid()) or (select erp.es_admin_de_clientes()));

-- El perfil guarda el nombre («RDZ Pharr», y alguna vez «Pharr»); el cliente, el código (PHR). null = no es una tienda.
create or replace function erp.customers_tienda_normalizada(p text)
  returns text language sql stable security definer set search_path = erp, public, pg_temp as $$
  select coalesce(erp.customers_codigo_de_tienda(p), erp.customers_codigo_de_tienda('rdz ' || btrim(p)),
                  (select s.id from erp.stores s where s.id = upper(btrim(p))));
$$;
revoke all on function erp.customers_tienda_normalizada(text) from public, anon, authenticated;

create or replace function erp.apunta_traslado_de_vendedor()
  returns trigger language plpgsql security definer set search_path = public, erp, pg_temp as $$
declare
  v_de text := erp.customers_tienda_normalizada(OLD.store);
  v_a text := erp.customers_tienda_normalizada(NEW.store);
  v_hoy date := (now() at time zone 'America/Chicago')::date;
  v_deshace boolean := false;
  -- Las tiendas cuyos clientes comparte cada una (391: Mission -> McAllen; Mission no tiene clientes propios).
  v_con_de text[] := coalesce((select s.reps_see_unassigned_from from erp.stores s where s.id = v_de), '{}');
  v_con_a text[] := coalesce((select s.reps_see_unassigned_from from erp.stores s where s.id = v_a), '{}');
begin
  if v_a is null or v_a is not distinct from v_de then return null; end if;
  -- Vuelve a una tienda de la que se había ido: esa cuenta se cancela, sea cual sea su rol de hoy.
  update erp.customer_rep_relocations set cancelled_at = now()
   where profile_id = NEW.id and from_store = v_a and cancelled_at is null
  returning v_hoy < moved_on + 30 into v_deshace;
  -- Entrar a una tienda que comparte los clientes de otra es como volver a esa otra.
  update erp.customer_rep_relocations set cancelled_at = now()
   where profile_id = NEW.id and from_store = any (v_con_a) and cancelled_at is null;
  if v_de is null or NEW.role is distinct from 'sales' or coalesce(v_deshace, false) then return null; end if;
  insert into erp.customer_rep_relocations (profile_id, from_store, to_store, moved_by)
    select NEW.id, x.de, v_a, auth.uid()
      from (select distinct unnest(array[v_de] || v_con_de) as de) x
     where x.de <> v_a and x.de <> all (v_con_a)
    on conflict (profile_id, from_store) where cancelled_at is null do nothing;
  return null;
end $$;
revoke all on function erp.apunta_traslado_de_vendedor() from public, anon, authenticated;

drop trigger if exists profiles_zz_traslado_de_vendedor on public.profiles;
create trigger profiles_zz_traslado_de_vendedor after update of store on public.profiles
  for each row when (OLD.store is distinct from NEW.store) execute function erp.apunta_traslado_de_vendedor();

-- ---- La regla de la fila (desde la definición VIVA del 2026-12-21; lo nuevo, marcado 438) --------------------------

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
        or (
          p.role = 'sales' and (p_rep = auth.uid() or p_rep2 = auth.uid() or p_creador = auth.uid())
          -- 438: los suyos de la tienda de la que se fue, solo durante 30 dias de Texas.
          and not exists (
            select 1 from erp.customer_rep_relocations t
             where t.profile_id = auth.uid() and t.cancelled_at is null
               and t.from_store = upper(btrim(coalesce(p_store, '')))
               and (now() at time zone 'America/Chicago')::date >= t.moved_on + 30
          )
        )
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

-- La de tres argumentos decía lo mismo sin el segundo vendedor: ahora llama a la de cuatro, para que no haya dos reglas.
CREATE OR REPLACE FUNCTION erp.customers_ve_la_fila(p_rep uuid, p_creador uuid, p_store text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select erp.customers_ve_la_fila(p_rep, null::uuid, p_creador, p_store);
$function$;

-- ---- Mis filas de las tiendas de las que me fui -------------------------------------------------------------------

-- Una por fila mía que aún puedo ver: cuántos días quedan (30 el primero, 1 el último, 0 = solo la sostiene la solicitud).
create or replace function erp.mis_clientes_del_traslado()
  returns table (customer_id bigint, from_store text, to_store text, add_to_store text, moved_on date, last_day date, days_left integer,
                 requested boolean, in_new_store boolean, assigned_after boolean)
  language sql stable security definer set search_path = public, erp, pg_temp as $$
  select * from (
    select c.id, t.from_store, y.tienda, y.donde, t.moved_on, t.moved_on + 29,
           greatest(t.moved_on + 30 - (now() at time zone 'America/Chicago')::date, 0),
           exists (select 1 from erp.customer_requests r
                    where r.customer_id = c.id and r.requested_by = y.id and r.kind = 'tienda'
                      and r.status in ('pending', 'review') and r.stores && array[y.tienda, y.donde]),
           exists (select 1 from erp.customers n
                    where n.company_id = c.company_id and n.store in (y.tienda, y.donde) and n.archived_at is null
                      and erp.customers_ve_la_fila(n.rep_id, n.rep2_id, n.created_by, n.store)),
           (c.created_by = y.id and c.created_at > t.moved_at)
           -- Solo un cambio REAL de la fila que le puso a él: los tipos que escribe el disparador de erp.customers
           -- (customers_historial), con el vendedor distinto antes. 'review' y 'corrected' son de solicitudes (lo que
           -- alguien pidió, no lo que pasó) y no cuentan. customer_history no la escribe nadie con sesión.
           or exists (select 1 from erp.customer_history h
                       where h.customer_id = c.id and h.at > t.moved_at
                         and h.kind in ('create', 'edit', 'rep', 'approved', 'merge', 'restore')
                         and ((h.after ->> 'rep_id' = y.id::text and h.before ->> 'rep_id' is distinct from y.id::text)
                           or (h.after ->> 'rep2_id' = y.id::text and h.before ->> 'rep2_id' is distinct from y.id::text)))
      -- «donde»: la tienda a la que se pide añadirla. Es la suya, salvo que no tenga clientes propios (Mission): la que comparte.
      from (select q.id, q.tienda,
                   case when exists (select 1 from erp.customers k where k.store = q.tienda) then q.tienda
                        else coalesce((select s.reps_see_unassigned_from[1] from erp.stores s where s.id = q.tienda), q.tienda) end as donde
              from (select p.id, erp.customers_tienda_normalizada(p.store) as tienda
                      from public.profiles p
                     where p.id = auth.uid() and p.role = 'sales'
                       and public.has_customers_access() and not erp.es_admin_de_clientes()
                       and exists (select 1 from erp.customer_rep_relocations o where o.profile_id = p.id and o.cancelled_at is null)) q) y
      join erp.customer_rep_relocations t on t.profile_id = y.id and t.cancelled_at is null
      join erp.customers c on c.store = t.from_store and y.id in (c.rep_id, c.rep2_id, c.created_by)
  ) f (customer_id, from_store, to_store, add_to_store, moved_on, last_day, days_left, requested, in_new_store, assigned_after)
  where f.days_left > 0 or f.requested or f.assigned_after;
$$;
revoke all on function erp.mis_clientes_del_traslado() from public, anon;
grant execute on function erp.mis_clientes_del_traslado() to authenticated, service_role;

-- Las dos políticas de lectura, desde las VIVAS del 2026-12-21, con la misma condición en las dos: la regla de la fila, o
-- estar en lo que se conserva. array(select …) no mira la fila: se calcula UNA vez por consulta. Y tiene que ser IGUAL en
-- las dos: así Postgres saca la condición común y llama a la regla una vez por fila (con una política aparte, dos: medido,
-- la lista tardaba el doble).
do $pol$
declare
  v_ficha text := (select qual from pg_policies where schemaname = 'erp' and tablename = 'customers' and policyname = 'customers solo los suyos (vendedor)');
  v_otras text := (select qual from pg_policies where schemaname = 'erp' and tablename = 'customers' and policyname = 'customers read (estimador y leads)');
begin
  if position('mis_clientes_del_traslado' in coalesce(v_ficha, '')) = 0
     and (md5(regexp_replace(coalesce(v_ficha, ''), '\s', '', 'g')) <> '721d2534fbaf5d0bef516729128c41a6' or md5(regexp_replace(coalesce(v_otras, ''), '\s', '', 'g')) <> 'd234d6110650552fcfafd8061ee13bdf') then
    raise exception '438: las politicas de lectura de erp.customers cambiaron desde que se escribio esta migracion';
  end if;
end $pol$;

alter policy "customers solo los suyos (vendedor)" on erp.customers using (
  (id = any (array(select m.customer_id from erp.mis_clientes_del_traslado() m)) or erp.customers_ve_la_fila(rep_id, rep2_id, created_by, store))
  and exists (select 1 from public.profiles p
               where p.id = (select auth.uid()) and p.role = any (array['admin', 'manager', 'sales', 'accounting']))
);
alter policy "customers read (estimador y leads)" on erp.customers using (
  (id = any (array(select m.customer_id from erp.mis_clientes_del_traslado() m)) or erp.customers_ve_la_fila(rep_id, rep2_id, created_by, store))
  and (public.has_estimator_access() or public.has_leads_access())
);

-- ---- Comprobación de la forma -------------------------------------------------------------------------------------

do $chk$
begin
  if not exists (select 1 from pg_trigger where tgname = 'profiles_zz_traslado_de_vendedor' and tgrelid = 'public.profiles'::regclass and tgenabled <> 'D') then
    raise exception '438: falta el disparador del traslado';
  end if;
  if position('438' in pg_get_functiondef('erp.customers_ve_la_fila(uuid,uuid,uuid,text)'::regprocedure)) = 0 then
    raise exception '438: customers_ve_la_fila sin los 30 dias';
  end if;
  if not (select relrowsecurity from pg_class where oid = 'erp.customer_rep_relocations'::regclass)
     or has_table_privilege('authenticated', 'erp.customer_rep_relocations', 'insert, update, delete')
     or has_table_privilege('anon', 'erp.customer_rep_relocations', 'select') then
    raise exception '438: permisos mal en customer_rep_relocations';
  end if;
  if has_function_privilege('anon', 'erp.mis_clientes_del_traslado()', 'execute')
     or not has_function_privilege('authenticated', 'erp.mis_clientes_del_traslado()', 'execute')
     or not has_function_privilege('authenticated', 'erp.customers_ve_la_fila(uuid,uuid,uuid,text)', 'execute') then
    raise exception '438: permisos mal en las funciones';
  end if;
end $chk$;

notify pgrst, 'reload schema';

-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('438_clientes_treinta_dias_tras_traslado.sql', 'bfff39f297c3c9cc71d430e9fb36c04e7f674fd4873a38b152cdae63e907783c') on conflict (name) do nothing;
