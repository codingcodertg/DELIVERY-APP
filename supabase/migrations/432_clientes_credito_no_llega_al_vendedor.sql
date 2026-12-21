-- 432: Clientes — el crédito y los términos no le llegan al vendedor desde la base (D-NEXT, 2026-12-21).
--
-- ESCRITA Y ENSAYADA, SIN APLICAR: el dueño la quiere ver antes. Orden: PRIMERO se publica el cliente que lee por las
-- vistas (Clientes 0.70.0 y Leads 0.40.1, que sin esta migración leen como antes), se hace respaldo y DESPUÉS se aplica
-- esto, fuera de horario. Clientes y Leads NO se recargan solos (no montan AppUpdateBanner): una página abierta desde antes
-- de publicar falla con 42501 al leer Clientes o la tarjeta de cliente de Leads, sea cual sea el rol, hasta que se recargue
-- a mano (F5). Avisar al equipo.
--
-- EL HUECO. La pantalla esconde «Crédito y términos» al vendedor (D-728, PR #1247), pero la base se los mandaba: la RLS
-- filtra FILAS, no columnas, y todos entran con el mismo rol de Postgres (authenticated).
-- LOS CAMPOS (grupo «credito» de CAMPOS, src/lib/customers/reglas.ts): terms, credit_limit, euler_limit, account_no, tax_terms.
-- QUIÉN LOS VE (erp.ve_credito_de_clientes): admin del hub, admin de Clientes (customers_role, 241), gerente y oficina.
--
-- QUÉ HACE
--   1. erp.customers: authenticated deja de poder leer esas cinco columnas (las demás, igual). Escribir no cambia.
--   2. erp.customers_ficha: la vista por la que lee la app. Las FILAS las decide la RLS de erp.customers de quien mira
--      (security_invoker); las cinco columnas salen de erp.customers_credito, que solo da filas a quien puede verlas.
--   3. erp.customer_requests: payload, before y payload_original solo se leen por erp.customer_requests_ficha, que les quita
--      esas cinco claves al vendedor (el admin puede haberlas puesto al corregir su solicitud, 242).
--   4. erp.customer_history (before / after de cada cambio): política restrictiva; el vendedor no lo lee. La pantalla ya
--      no se lo enseñaba.
--   5. Una solicitud que manda alguien que no ve el crédito no puede traerlo: el disparador le quita las cinco claves. Así
--      aprobarla nunca borra ni pisa un valor que esa persona no veía.
--   6. customers_terminos_validos leía «terms» con los permisos de quien guarda: pasa a SECURITY DEFINER (mismo cuerpo, de la
--      definición VIVA del 2026-12-21) o el admin no podría guardar términos antiguos. Solo consulta la tabla para quien ve
--      el crédito: al resto le contesta siempre igual.
--
-- OJO, PARA SIEMPRE: el permiso de lectura de erp.customers y erp.customer_requests queda POR COLUMNA. Una columna nueva
-- necesita su «grant select (columna) ... to authenticated» y añadirse a la vista, o la app no la ve.
-- Las vistas corren con permisos del dueño a propósito (el avisador de Supabase las marcará): solo tienen SELECT, y al
-- salir de más de una tabla Postgres no deja escribir por ellas.
--
-- NO CUBRE: texto libre (notes, notas de una solicitud) donde alguien escriba el crédito a mano; los archivos del cliente;
-- erp.sales_invoices.terms (otro módulo, con su propia puerta).
--
-- PARA DESHACER (la app publicada sigue funcionando: lee por la tabla si no están las vistas):
--   grant select on erp.customers, erp.customer_requests to authenticated;
--   drop view erp.customers_ficha, erp.customers_credito, erp.customer_requests_ficha;
--   drop policy "customer history sin credito no" on erp.customer_history;
--   alter function erp.customers_terminos_validos() security invoker;
--   re-crear erp.customer_requests_valida_fila() como en la 429; drop function erp.sin_credito(jsonb), erp.ve_credito_de_clientes();
--   borrar la fila del registro.
-- Sin begin/commit propios. No toca roles de conexion ni la base.

set local lock_timeout = '5s';

-- ---- Quién ve el crédito ------------------------------------------------------------------------------------------

create or replace function erp.ve_credito_de_clientes()
  returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select erp.es_admin_de_clientes()
      or exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('manager', 'accounting'));
$$;
revoke all on function erp.ve_credito_de_clientes() from public, anon;
grant execute on function erp.ve_credito_de_clientes() to authenticated, service_role;

create or replace function erp.sin_credito(p jsonb)
  returns jsonb language sql immutable set search_path = pg_catalog as $$
  select p - array['terms', 'credit_limit', 'euler_limit', 'account_no', 'tax_terms'];
$$;
revoke all on function erp.sin_credito(jsonb) from public, anon;
grant execute on function erp.sin_credito(jsonb) to authenticated, service_role;

-- ---- erp.customers ------------------------------------------------------------------------------------------------

-- Las cinco, solo de las filas que la regla de Clientes deja ver (la RLS no corre aquí: la vista es del dueño de la tabla).
create or replace view erp.customers_credito with (security_barrier = true) as
  select c.id, c.terms, c.credit_limit, c.euler_limit, c.account_no, c.tax_terms
    from (select erp.ve_credito_de_clientes() and public.has_customers_access() as si) q
    join erp.customers c on q.si and erp.customers_ve_la_fila(c.rep_id, c.rep2_id, c.created_by, c.store);

create or replace view erp.customers_ficha with (security_invoker = true) as
  select c.id, c.store, c.account, c.unified_account, c.house_no, c.added_batch, c.qb_status, c.activity_status,
         c.status_store, c.status_group, c.history_store, c.history_group, c.rep_history, c.rep_qb, c.rep_store,
         c.contact_name, c.contact_title, c.address, c.phone, c.email, c.notes, c.source, c.imported_at, c.created_at,
         c.created_by, c.updated_at, c.updated_by, c.archived_at, c.archived_reason, c.crm_type_store,
         c.crm_type_group, c.associated_with, c.company_id, c.contacts, c.website, c.socials, c.rep_id, c.rep2_id,
         c.rep2_store,
         k.terms, k.credit_limit, k.euler_limit, k.account_no, k.tax_terms
    from erp.customers c
    left join erp.customers_credito k on k.id = c.id;

-- Los permisos por defecto del esquema erp dan insert/update/delete a authenticated en lo que se crea: aquí, solo leer.
revoke all on erp.customers_credito, erp.customers_ficha from public, anon, authenticated, service_role;
grant select on erp.customers_credito, erp.customers_ficha to authenticated;

-- ---- erp.customer_requests ----------------------------------------------------------------------------------------

-- Misma regla que «customer requests gate» + «customer requests read own or admin».
create or replace view erp.customer_requests_ficha with (security_barrier = true) as
  select r.id, r.requested_by, r.stores, r.status, r.created_at, r.decided_by, r.decided_at, r.decision_note,
         r.created_ids, r.kind, r.customer_id, r.note, r.review_note, r.reviewed_by, r.reviewed_at, r.corrected_by,
         r.corrected_at, r.qb_entered_at, r.qb_entered_by,
         case when q.ve then r.payload else erp.sin_credito(r.payload) end as payload,
         case when q.ve then r.before else erp.sin_credito(r.before) end as before,
         case when q.ve then r.payload_original else erp.sin_credito(r.payload_original) end as payload_original
    from (select auth.uid() as yo, public.has_customers_access() as entra, erp.es_admin_de_clientes() as admin,
                 erp.ve_credito_de_clientes() as ve offset 0) q
    join erp.customer_requests r on q.entra and (q.admin or r.requested_by = q.yo);

revoke all on erp.customer_requests_ficha from public, anon, authenticated, service_role;
grant select on erp.customer_requests_ficha to authenticated;

-- ---- El permiso de lectura, por columna ---------------------------------------------------------------------------

do $permisos$
declare
  v_cols text;
begin
  select string_agg(quote_ident(attname), ', ' order by attnum) into v_cols from pg_attribute
   where attrelid = 'erp.customers'::regclass and attnum > 0 and not attisdropped
     and attname <> all (array['terms', 'credit_limit', 'euler_limit', 'account_no', 'tax_terms']);
  execute 'revoke select on erp.customers from authenticated';
  execute format('grant select (%s) on erp.customers to authenticated', v_cols);

  select string_agg(quote_ident(attname), ', ' order by attnum) into v_cols from pg_attribute
   where attrelid = 'erp.customer_requests'::regclass and attnum > 0 and not attisdropped
     and attname <> all (array['payload', 'before', 'payload_original']);
  execute 'revoke select on erp.customer_requests from authenticated';
  execute format('grant select (%s) on erp.customer_requests to authenticated', v_cols);
end $permisos$;

-- ---- erp.customer_history -----------------------------------------------------------------------------------------

drop policy if exists "customer history sin credito no" on erp.customer_history;
create policy "customer history sin credito no" on erp.customer_history as restrictive for select to authenticated
  using ((select erp.ve_credito_de_clientes()));

-- ---- Los dos disparadores (desde la definición viva) --------------------------------------------------------------

create or replace function erp.customers_terminos_validos()
  returns trigger language plpgsql security definer set search_path = public, erp, pg_temp as $function$
begin
  if NEW.terms is not null and btrim(NEW.terms) = '' then NEW.terms := null; end if;
  if NEW.terms is null or NEW.terms in ('Due on receipt', 'Net 15', 'Net 30') then return NEW; end if;
  if tg_op = 'UPDATE' and NEW.terms is not distinct from OLD.terms then return NEW; end if;
  if auth.uid() is null then return NEW; end if;
  -- 432: corre antes que la RLS y como SECURITY DEFINER: a quien no ve el crédito no se le mira la tabla, o el error le diría
  -- si algún cliente tiene esos términos. Para él, siempre el mismo rechazo.
  if erp.ve_credito_de_clientes()
     and exists (select 1 from erp.customers x where x.terms = NEW.terms and x.id is distinct from NEW.id) then return NEW; end if;
  raise exception using
    errcode = 'check_violation',
    message = format('Terms «%s» is not one of: Due on receipt, Net 15, Net 30', NEW.terms);
end $function$;

create or replace function erp.customer_requests_valida_fila()
  returns trigger language plpgsql security invoker set search_path = public, erp, pg_temp as $function$
declare
  v_store text;
begin
  -- 432: quien no ve el crédito no puede pedirlo ni mandar un «antes» que no vio (sin sesión, un script, pasa como siempre).
  if NEW.kind in ('alta', 'edicion') and auth.uid() is not null and not erp.ve_credito_de_clientes() then
    NEW.payload := erp.sin_credito(NEW.payload);
    NEW.before := erp.sin_credito(NEW.before);
    if NEW.kind = 'edicion' and NEW.payload = '{}'::jsonb then
      raise exception 'el credito y los terminos los cambia la oficina' using errcode = '42501';
    end if;
  end if;
  if NEW.kind not in ('tienda', 'edicion') then return NEW; end if;
  select c.store into v_store from erp.customers c where c.id = NEW.customer_id;
  if not found then
    raise exception 'la fila % no existe o no la puedes ver', NEW.customer_id using errcode = '42501';
  end if;
  if NEW.kind = 'tienda' then
    if cardinality(NEW.stores) <> 1 or not exists (select 1 from erp.stores st where st.id = upper(btrim(NEW.stores[1]))) then
      raise exception 'tienda pedida desconocida' using errcode = '22023';
    end if;
    if upper(btrim(NEW.stores[1])) = upper(btrim(v_store)) then
      raise exception 'el cliente ya es de esa tienda' using errcode = '22023';
    end if;
    NEW.stores := array[upper(btrim(NEW.stores[1]))];
    NEW.payload := jsonb_build_object('modo', NEW.payload ->> 'modo');
  end if;
  return NEW;
end $function$;

-- ---- Comprobación: la forma, y qué ve cada rol de verdad (solo lectura) -------------------------------------------

do $chk$
declare
  cinco text[] := array['terms', 'credit_limit', 'euler_limit', 'account_no', 'tax_terms'];
  k text;
  v text;
  caso record;
  v_ids bigint[];
  n_tabla bigint;
  n_vista bigint;
  n_credito bigint;
  n_espera bigint;
  n_hist bigint;
  n_ped bigint;
  n_ped_vista bigint;
  n_ped_credito bigint;
begin
  foreach k in array cinco loop
    if has_column_privilege('authenticated', 'erp.customers', k, 'select') then raise exception '432: authenticated aun lee customers.%', k; end if;
    if not has_column_privilege('authenticated', 'erp.customers', k, 'update') then raise exception '432: el admin ya no puede escribir customers.%', k; end if;
  end loop;
  foreach k in array array['payload', 'before', 'payload_original'] loop
    if has_column_privilege('authenticated', 'erp.customer_requests', k, 'select') then raise exception '432: authenticated aun lee customer_requests.%', k; end if;
  end loop;
  foreach v in array array['erp.customers_credito', 'erp.customers_ficha', 'erp.customer_requests_ficha'] loop
    if not has_table_privilege('authenticated', v, 'select') or has_table_privilege('authenticated', v, 'insert, update, delete')
       or has_table_privilege('anon', v, 'select') then raise exception '432: permisos mal en %', v; end if;
  end loop;

  -- Una persona de cada clase (la que más solicitudes tiene), con su sesión simulada.
  for caso in
    select distinct on (clase) clase, id from (
      select case when p.role <> 'admin' and p.customers_role = 'admin' then 'admin de Clientes' else p.role end as clase, p.id,
             (select count(*) from erp.customer_requests r where r.requested_by = p.id) as pedidas
        from public.profiles p
       where p.role in ('admin', 'manager', 'accounting', 'sales') and (p.role = 'admin' or 'customers' = any(coalesce(p.module_access, '{}')))
    ) x order by clase, pedidas desc, id
  loop
    perform set_config('request.jwt.claims', jsonb_build_object('sub', caso.id, 'role', 'authenticated')::text, true);
    perform set_config('request.jwt.claim.sub', caso.id::text, true);
    execute 'set local role authenticated';
    execute 'select count(*) from erp.customers' into n_tabla;
    execute 'select count(*), count(*) filter (where num_nonnulls(terms, credit_limit, euler_limit, account_no, tax_terms) > 0), array_agg(id) from erp.customers_ficha' into n_vista, n_credito, v_ids;
    execute 'select count(*) from erp.customer_history' into n_hist;
    execute 'select count(*) from erp.customer_requests' into n_ped;
    execute 'select count(*), count(*) filter (where payload ?| $1 or before ?| $1 or payload_original ?| $1) from erp.customer_requests_ficha' into n_ped_vista, n_ped_credito using cinco;
    begin
      execute 'select count(terms) from erp.customers' into n_espera;
      raise exception '432: % lee terms de la tabla', caso.clase;
    exception when insufficient_privilege then null;
    end;
    execute 'reset role';
    perform set_config('request.jwt.claims', '', true);
    perform set_config('request.jwt.claim.sub', '', true);

    select count(*) into n_espera from erp.customers c
     where c.id = any(v_ids) and num_nonnulls(c.terms, c.credit_limit, c.euler_limit, c.account_no, c.tax_terms) > 0;
    if n_vista <> n_tabla or n_ped_vista <> n_ped then
      raise exception '432: % no ve las mismas filas por la vista (clientes % / %, solicitudes % / %)', caso.clase, n_vista, n_tabla, n_ped_vista, n_ped;
    end if;
    if caso.clase = 'sales' and (n_credito > 0 or n_hist > 0 or n_ped_credito > 0) then
      raise exception '432: al vendedor le llega credito (clientes %, historial %, solicitudes %)', n_credito, n_hist, n_ped_credito;
    end if;
    if caso.clase <> 'sales' and n_credito <> n_espera then
      raise exception '432: % ve credito en % filas y deberia en %', caso.clase, n_credito, n_espera;
    end if;
  end loop;
end $chk$;

notify pgrst, 'reload schema';

-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('432_clientes_credito_no_llega_al_vendedor.sql', 'a9e8e46bed2c8cc434df8d011ca35b00303909a59785a224385d859f643f31cd') on conflict (name) do nothing;
