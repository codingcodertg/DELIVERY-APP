-- 429: Clientes — «pedir tienda» como solicitud de cliente y la marca «capturado en QuickBooks» (D-NEXT, 2026-12-19).
--
-- Decision del dueño (2026-12-19, caso Everto Prado / Nick Huerta):
--  1) «Pedir otra tienda» (PedirTienda.tsx) ya no manda una solicitud de ayuda: crea una solicitud de cliente de clase
--     'tienda' (customer_id = la fila de origen, stores = la tienda pedida, payload = {modo}). La ve quien revisa
--     en «Solicitudes de cliente»; aprobarla (erp.aprueba_solicitud_de_cliente) copia la fila a esa tienda, misma empresa,
--     como hacia el admin a mano (6822-6829). Rechazar y «Revisar» siguen con sus funciones de siempre.
--  2) La marca «capturado en QuickBooks» por solicitud: qb_entered_at / qb_entered_by. La pone o la quita el admin de
--     Clientes o la oficina (rol accounting) con erp.marca_capturada_en_qb, solo en solicitudes aprobadas.
--
-- aprueba_solicitud_de_cliente se re-crea desde la definicion VIVA (leida de produccion el 2026-12-19); solo se agrega
-- la rama de 'tienda' tras la comprobacion de estado. Las altas y ediciones no cambian.
-- Sin begin/commit propios. No toca roles de conexion ni la base.
-- Para deshacer: drop trigger customer_requests_aa_valida_fila y drop function erp.customer_requests_valida_fila();
-- drop function erp.marca_capturada_en_qb(bigint, boolean); quitar la rama 'tienda' (re-crear con la
-- definicion anterior); volver los dos check a su forma de la 250; drop de las dos columnas; borrar la fila del registro.

alter table erp.customer_requests
  add column if not exists qb_entered_at timestamptz,
  add column if not exists qb_entered_by uuid references public.profiles(id) on delete set null;

alter table erp.customer_requests drop constraint if exists customer_requests_kind;
alter table erp.customer_requests add constraint customer_requests_kind
  check (kind = any (array['alta', 'edicion', 'asociacion', 'tienda']));

alter table erp.customer_requests drop constraint if exists customer_requests_payload;
alter table erp.customer_requests add constraint customer_requests_payload check (
  jsonb_typeof(payload) = 'object' and (
    (kind = 'alta' and length(btrim(coalesce(payload ->> 'account', ''))) > 0)
    or (kind = 'edicion' and customer_id is not null and payload <> '{}'::jsonb)
    or (kind = 'asociacion' and customer_id is not null and (payload ->> 'op') = any (array['add', 'remove']) and payload ? 'company' and payload ? 'other')
    or (kind = 'tienda' and customer_id is not null and (payload ->> 'modo') = any (array['agregar', 'cambiar']) and cardinality(stores) = 1)
  ));

-- La marca solo en aprobadas (una solicitud nueva entra 'pending', asi que un insert no puede traerla puesta).
alter table erp.customer_requests drop constraint if exists customer_requests_qb_solo_aprobadas;
alter table erp.customer_requests add constraint customer_requests_qb_solo_aprobadas
  check (qb_entered_at is null or status = 'approved');

CREATE OR REPLACE FUNCTION erp.aprueba_solicitud_de_cliente(p_id bigint)
 RETURNS bigint[]
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'erp'
AS $function$
declare
  s erp.customer_requests%rowtype;
  r erp.customers%rowtype;
  tienda text;
  nuevo_id bigint;
  ids bigint[] := '{}';
  empresa uuid := gen_random_uuid();
begin
  if not erp.es_admin_de_clientes() then raise exception 'solo el admin aprueba solicitudes de cliente' using errcode = '42501'; end if;
  select * into s from erp.customer_requests where id = p_id for update;
  if not found then raise exception 'solicitud % no existe', p_id; end if;
  if coalesce(s.kind, 'alta') = 'asociacion' then raise exception 'la solicitud % es una asociacion: usa erp.aprueba_asociacion', p_id; end if; if s.status not in ('pending', 'review') then raise exception 'la solicitud % ya esta %', p_id, s.status; end if;
  -- 429: «pedir tienda»: copia la fila de origen (misma empresa) a la tienda pedida, como lo hacia el admin a mano.
  -- 'cambiar' ademas lleva la fila de origen fuera: no se borra (tiene historial y ordenes); queda la copia y se avisa en la nota.
  if s.kind = 'tienda' then
    select * into r from erp.customers where id = s.customer_id;
    if not found then raise exception 'la fila de origen % ya no existe', s.customer_id; end if;
    foreach tienda in array s.stores loop
      if not exists (select 1 from erp.stores st where st.id = upper(btrim(tienda))) then
        raise exception 'tienda % desconocida', tienda using errcode = '22023';
      end if;
      if upper(btrim(tienda)) = upper(btrim(r.store)) then
        raise exception 'la fila de origen ya es de la tienda %', tienda using errcode = '22023';
      end if;
      if exists (select 1 from erp.customers c where upper(btrim(c.store)) = upper(btrim(tienda)) and lower(btrim(c.account)) = lower(btrim(r.account))) then
        raise exception 'la cuenta % ya existe en la tienda %', r.account, tienda using errcode = '23505';
      end if;
      insert into erp.customers (
        store, account, company_id, created_by, source,
        unified_account, house_no, added_batch, qb_status, activity_status, status_store, status_group, history_store, history_group,
        rep_history, rep_qb, rep_store, contact_name, contact_title, address, phone, email, credit_limit, euler_limit, terms,
        account_no, notes, crm_type_store, crm_type_group, associated_with, contacts, tax_terms, website, socials, rep_id
      ) values (
        tienda, btrim(r.account), coalesce(r.company_id, gen_random_uuid()), s.requested_by, 'solicitud ' || p_id,
        r.unified_account, r.house_no, r.added_batch, null, r.activity_status, null, r.status_group, null, r.history_group,
        r.rep_history, null, null, r.contact_name, r.contact_title, r.address, r.phone, r.email, r.credit_limit, r.euler_limit, r.terms,
        null, r.notes, r.crm_type_store, r.crm_type_group, r.associated_with, coalesce(r.contacts, '[]'::jsonb), r.tax_terms, r.website, coalesce(r.socials, '{}'::jsonb), r.rep_id
      ) returning id into nuevo_id;
      update erp.customers set created_by = s.requested_by where id = nuevo_id;
      ids := ids || nuevo_id;
    end loop;
    update erp.customer_requests set status = 'approved', decided_by = auth.uid(), decided_at = now(), created_ids = ids where id = p_id;
    return ids;
  end if;
  r := jsonb_populate_record(null::erp.customers, s.payload - 'id' - 'store' - 'company_id' - 'created_at' - 'created_by' - 'updated_at' - 'updated_by' - 'archived_at' - 'archived_reason');
  foreach tienda in array s.stores loop
    insert into erp.customers (
      store, account, company_id, created_by, source,
      unified_account, house_no, added_batch, qb_status, activity_status, status_store, status_group, history_store, history_group,
      rep_history, rep_qb, rep_store, contact_name, contact_title, address, phone, email, credit_limit, euler_limit, terms,
      account_no, notes, crm_type_store, crm_type_group, associated_with, contacts, tax_terms, website, socials, rep_id
    ) values (
      tienda, btrim(r.account), empresa, s.requested_by, 'solicitud ' || p_id,
      r.unified_account, r.house_no, r.added_batch, r.qb_status, r.activity_status, r.status_store, r.status_group, r.history_store, r.history_group,
      r.rep_history, r.rep_qb, r.rep_store, r.contact_name, r.contact_title, r.address, r.phone, r.email, r.credit_limit, r.euler_limit, r.terms,
      r.account_no, r.notes, r.crm_type_store, r.crm_type_group, r.associated_with, coalesce(r.contacts, '[]'::jsonb), r.tax_terms, r.website, coalesce(r.socials, '{}'::jsonb), r.rep_id
    ) returning id into nuevo_id;
    -- El disparador customers_touch pone created_by = quien aprueba; aqui manda quien pidio (asi abre lo suyo, 215).
    update erp.customers set created_by = s.requested_by where id = nuevo_id;
    ids := ids || nuevo_id;
  end loop;
  update erp.customer_requests set status = 'approved', decided_by = auth.uid(), decided_at = now(), created_ids = ids where id = p_id;
  return ids;
end $function$;

-- Revision de seguridad (PR #1242): una solicitud de 'tienda' o 'edicion' solo sobre una fila que quien pide VE (su RLS:
-- la funcion es SECURITY INVOKER a proposito, asi el select pasa por las politicas de erp.customers). 'tienda': una tienda
-- conocida (erp.stores) y distinta de la de la fila; el payload se queda solo con el modo (la cuenta y la tienda de
-- origen se leen siempre de la fila viva, nunca de lo que mande el navegador).
create or replace function erp.customer_requests_valida_fila()
  returns trigger language plpgsql security invoker set search_path = public, erp, pg_temp as $$
declare
  v_store text;
begin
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
end $$;

drop trigger if exists customer_requests_aa_valida_fila on erp.customer_requests;
create trigger customer_requests_aa_valida_fila before insert on erp.customer_requests
  for each row execute function erp.customer_requests_valida_fila();

create or replace function erp.marca_capturada_en_qb(p_id bigint, p_valor boolean)
  returns void language plpgsql security definer set search_path = public, erp, pg_temp as $$
begin
  if not (public.has_customers_access()
          and (erp.es_admin_de_clientes()
               or exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'accounting'))) then
    raise exception 'solo la oficina o el admin de Clientes marcan lo capturado en QuickBooks' using errcode = '42501';
  end if;
  update erp.customer_requests
     set qb_entered_at = case when p_valor then now() else null end,
         qb_entered_by = case when p_valor then auth.uid() else null end
   where id = p_id and status = 'approved';
  if not found then raise exception 'solicitud % no existe o no esta aprobada', p_id; end if;
end $$;

revoke all on function erp.marca_capturada_en_qb(bigint, boolean) from public, anon;
grant execute on function erp.marca_capturada_en_qb(bigint, boolean) to authenticated;

do $chk$
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'erp' and table_name = 'customer_requests' and column_name = 'qb_entered_at') then
    raise exception '429: falta qb_entered_at';
  end if;
  if position('tienda' in pg_get_constraintdef((select oid from pg_constraint where conname = 'customer_requests_kind' and conrelid = 'erp.customer_requests'::regclass))) = 0 then
    raise exception '429: el check de kind no admite tienda';
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'customer_requests_aa_valida_fila' and tgrelid = 'erp.customer_requests'::regclass) then
    raise exception '429: falta el disparador que valida la fila';
  end if;
  if position('429' in pg_get_functiondef('erp.aprueba_solicitud_de_cliente(bigint)'::regprocedure)) = 0 then
    raise exception '429: aprueba_solicitud_de_cliente sin la rama tienda';
  end if;
end $chk$;

-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('429_clientes_pedir_tienda_y_capturado_en_qb.sql', '23941ca6fa3b211c5030fd650896a0e7996eeb445c3b0d21e3da2b4f0138d741') on conflict (name) do nothing;
