-- 427: Clientes — la oficina ve los clientes de SU tienda, y notas internas en la ficha (D-NEXT, 2026-12-17).
--
-- Ayuda de Robert (admin), app Clientes → lista de clientes: «Office needs access to their store customers for any
-- requests like sales has. But they also need a separate button for internal notes that have nothing to do with
-- requests, it's just so they can write down things like last time they called to charge their open balance».
-- El dueño aprobó armarlo.
--
-- 1) LECTURA DE LA OFICINA. La oficina es el rol `accounting` (se ve «Office / Oficina», D-279). La politica
--    "customers solo los suyos (vendedor)" (406) solo dejaba pasar admin, manager y sales, asi que la oficina, aun con el
--    modulo, veia 0 clientes. erp.customers_ve_la_fila() ya da la tienda entera a todo rol que no sea `sales` (igual que
--    al gerente), asi que basta con añadir 'accounting' a la lista de roles. La funcion NO cambia.
--    Efecto a proposito: customer_history, customer_files (leer) y customer_associations leen por EXISTS sobre
--    erp.customers, asi que la oficina tambien ve el historial, los archivos y las asociaciones de su tienda.
--    Pedir: erp.customers_can_request() (226) ya incluye a la oficina, y la politica de insertar solicitudes la usa para
--    altas Y ediciones: esto revierte el limite de la 226 («la oficina solo pide altas»), que es lo que pide la ayuda.
--    Escribir directo sigue siendo solo del admin de Clientes (406); archivos, solo customers_can_write (no la oficina).
--
-- 2) NOTAS INTERNAS: erp.customer_notes, por fila de cliente (como customer_files/customer_history). Solo agregar: no se
--    editan ni se borran. Autor y fecha los pone la base (disparador). Lee y escribe quien ve la fila (misma RLS de
--    erp.customers de quien mira) y tiene el modulo.
--
-- Sin begin/commit propios. Para deshacer: recrear la politica como en la 406 (sin 'accounting'); drop table
-- erp.customer_notes; drop function erp.customer_notes_antes(); recrear propone_asociaciones y
-- busca_clientes_para_asociar con customers_can_write(); borrar la fila del registro.

drop policy if exists "customers solo los suyos (vendedor)" on erp.customers;
create policy "customers solo los suyos (vendedor)" on erp.customers
  for select to authenticated
  using (erp.customers_ve_la_fila(rep_id, rep2_id, created_by, store)
         and exists (select 1 from public.profiles p
                     where p.id = (select auth.uid()) and p.role = any (array['admin','manager','sales','accounting'])));

-- ---------------------------------------------------------------------------
-- Notas internas
-- ---------------------------------------------------------------------------
create table if not exists erp.customer_notes (
  id          bigint generated always as identity primary key,
  customer_id bigint not null references erp.customers(id) on delete cascade,
  body        text not null,
  created_by  uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  constraint customer_notes_body check (length(btrim(body)) between 1 and 4000)
);
create index if not exists customer_notes_por_cliente on erp.customer_notes (customer_id, created_at desc);
create index if not exists customer_notes_por_autor on erp.customer_notes (created_by);

create or replace function erp.customer_notes_antes()
  returns trigger language plpgsql security definer set search_path = pg_catalog, erp, pg_temp as $$
begin
  if tg_op = 'UPDATE' then
    raise exception 'An internal note is not edited: add another one' using errcode = '42501';
  end if;
  NEW.body := btrim(NEW.body);
  NEW.created_by := auth.uid();
  NEW.created_at := now();
  return NEW;
end $$;
revoke execute on function erp.customer_notes_antes() from public, anon, authenticated;
drop trigger if exists customer_notes_antes on erp.customer_notes;
create trigger customer_notes_antes before insert or update on erp.customer_notes
  for each row execute function erp.customer_notes_antes();

revoke all on erp.customer_notes from public, anon, authenticated;
grant select, insert on erp.customer_notes to authenticated;
alter table erp.customer_notes enable row level security;

drop policy if exists "customer notes gate" on erp.customer_notes;
create policy "customer notes gate" on erp.customer_notes as restrictive for all to authenticated
  using ((select public.has_customers_access())) with check ((select public.has_customers_access()));
-- Se leen y se escriben las notas de las filas que se pueden ver: la subconsulta corre con la RLS de erp.customers.
drop policy if exists "customer notes read visible rows" on erp.customer_notes;
create policy "customer notes read visible rows" on erp.customer_notes as permissive for select to authenticated
  using (exists (select 1 from erp.customers c where c.id = customer_notes.customer_id));
drop policy if exists "customer notes insert visible rows" on erp.customer_notes;
create policy "customer notes insert visible rows" on erp.customer_notes as permissive for insert to authenticated
  with check (exists (select 1 from erp.customers c where c.id = customer_notes.customer_id));

-- ---------------------------------------------------------------------------
-- 3) Pedir asociaciones, como ventas: las dos funciones que lo hacen exigian customers_can_write() (admin, gerente,
--    vendedor). Se recrean desde su definicion VIVA (pg_get_functiondef, 2026-12-17) cambiando SOLO esa llamada por
--    customers_can_request() (= customers_can_write() o la oficina con el modulo). El admin sigue aplicando directo; los
--    demas, incluida la oficina, crean solicitudes por aprobar. create or replace conserva los permisos (EXECUTE).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION erp.busca_clientes_para_asociar(p_q text)
 RETURNS TABLE(company_id uuid, account text, stores text[], crm_type text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'erp'
AS $function$
  with yo as (select erp.es_admin_de_clientes() as admin, erp.mis_tiendas_de_clientes() as tiendas),
  casan as (
    select distinct c.company_id
      from erp.customers c, yo
     where public.has_customers_access()
       and (yo.admin or erp.customers_ve_la_fila(c.rep_id, c.rep2_id, c.created_by, c.store))
       and erp.customers_can_request()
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
$function$;

CREATE OR REPLACE FUNCTION erp.propone_asociaciones(p_customer bigint, p_add uuid[] DEFAULT '{}'::uuid[], p_remove bigint[] DEFAULT '{}'::bigint[], p_nota text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'erp', 'pg_temp'
AS $function$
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
  if not (public.has_customers_access() and erp.customers_can_request()) then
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
end $function$;

-- ===========================================================================
-- Autocomprobacion (mira el catalogo)
-- ===========================================================================
do $chk$
begin
  if not exists (select 1 from pg_policies where schemaname = 'erp' and tablename = 'customers'
                   and policyname = 'customers solo los suyos (vendedor)' and cmd = 'SELECT' and qual ~ 'accounting') then
    raise exception '427: la politica de leer clientes no incluye accounting';
  end if;
  if position('''accounting''' in pg_get_functiondef('erp.customers_can_write()'::regprocedure)) > 0 then
    raise exception '427: customers_can_write no debe dar accounting (la oficina no edita directo)';
  end if;
  if position('''accounting''' in pg_get_functiondef('erp.customers_can_request()'::regprocedure)) = 0 then
    raise exception '427: customers_can_request ya no incluye accounting (226)';
  end if;
  if not (select relrowsecurity from pg_class where oid = 'erp.customer_notes'::regclass) then
    raise exception '427: customer_notes sin RLS';
  end if;
  if has_table_privilege('authenticated', 'erp.customer_notes', 'UPDATE') or has_table_privilege('authenticated', 'erp.customer_notes', 'DELETE') then
    raise exception '427: las notas no se editan ni se borran';
  end if;
  if position('customers_can_write' in pg_get_functiondef('erp.propone_asociaciones(bigint,uuid[],bigint[],text)'::regprocedure)) > 0
     or position('customers_can_write' in pg_get_functiondef('erp.busca_clientes_para_asociar(text)'::regprocedure)) > 0 then
    raise exception '427: las asociaciones aun exigen customers_can_write';
  end if;
  if (select count(*) from pg_policies where schemaname = 'erp' and tablename = 'customer_notes') <> 3 then
    raise exception '427: customer_notes debe tener 3 politicas';
  end if;
end $chk$;

-- @ledger-below
insert into public.schema_migrations (name, checksum)
  values ('427_clientes_oficina_y_notas_internas.sql', '80f16bcd9fc23b4dfd65aa127a53f2083ff4449e877fe9eb60dfb9afb92030a9') on conflict (name) do nothing;
