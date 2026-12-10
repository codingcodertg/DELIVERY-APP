-- 392: Clientes — la solicitud de edición también aplica el 2.º vendedor de comisión. ESCRITA, SIN APLICAR.
--
-- Ayuda b2b0ed94 (Pablo Castilla, punto 3: «we currently don't have an option where there's a #2 rep in the same store»).
-- La 382 añadió rep2_id / rep2_store, pero erp.aprueba_edicion_de_cliente (221) nunca se tocó: al aprobar la solicitud
-- de un vendedor que propone el 2.º vendedor, el parche lo traía y la función lo tiraba en silencio.
--
-- Parte de la definición EN VIVO (pg_get_functiondef, leída 2026-12-10); único cambio: «rep2_id = r.rep2_id,
-- rep2_store = r.rep2_store» al final del SET. El check customers_rep2_distinto (382) sigue impidiendo rep2 = rep.

CREATE OR REPLACE FUNCTION erp.aprueba_edicion_de_cliente(p_id bigint, p_nota text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'erp', 'pg_temp'
AS $function$
declare
  s erp.customer_requests%rowtype;
  r erp.customers%rowtype;
begin
  if not erp.es_admin_de_clientes() then raise exception 'solo el admin aprueba ediciones de cliente' using errcode = '42501'; end if;
  select * into s from erp.customer_requests where id = p_id for update;
  if not found then raise exception 'solicitud % no existe', p_id; end if;
  if s.kind <> 'edicion' then raise exception 'la solicitud % no es una edicion', p_id; end if;
  if s.status not in ('pending', 'review') then raise exception 'la solicitud % ya esta %', p_id, s.status; end if;
  select * into r from erp.customers where id = s.customer_id for update;
  if not found then raise exception 'el cliente % de la solicitud % ya no existe', s.customer_id, p_id; end if;
  r := jsonb_populate_record(r, s.payload - 'id' - 'store' - 'company_id' - 'created_at' - 'created_by' - 'updated_at' - 'updated_by' - 'archived_at' - 'archived_reason');
  perform set_config('rtg.solicitud', p_id::text, true);
  perform set_config('rtg.nota', coalesce(s.note, ''), true);
  perform set_config('rtg.decision', coalesce(p_nota, ''), true);
  update erp.customers set
    account = btrim(r.account), unified_account = r.unified_account, house_no = r.house_no, added_batch = r.added_batch,
    qb_status = r.qb_status, activity_status = r.activity_status, status_store = r.status_store, status_group = r.status_group,
    history_store = r.history_store, history_group = r.history_group, rep_history = r.rep_history, rep_qb = r.rep_qb,
    rep_store = r.rep_store, contact_name = r.contact_name, contact_title = r.contact_title, address = r.address,
    phone = r.phone, email = r.email, credit_limit = r.credit_limit, euler_limit = r.euler_limit, terms = r.terms,
    account_no = r.account_no, notes = r.notes, crm_type_store = r.crm_type_store, crm_type_group = r.crm_type_group,
    associated_with = r.associated_with, contacts = coalesce(r.contacts, '[]'::jsonb), tax_terms = r.tax_terms,
    website = r.website, socials = coalesce(r.socials, '{}'::jsonb), rep_id = r.rep_id,
    rep2_id = r.rep2_id, rep2_store = r.rep2_store
   where id = s.customer_id;
  perform set_config('rtg.solicitud', '', true);
  perform set_config('rtg.nota', '', true);
  perform set_config('rtg.decision', '', true);
  update erp.customer_requests set status = 'approved', decided_by = auth.uid(), decided_at = now(),
    decision_note = nullif(btrim(coalesce(p_nota, '')), '') where id = p_id;
end $function$
;
-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('392_aprueba_edicion_con_segundo_vendedor.sql', '045281c1867650c05ebe527acaaad39bfae6565310f4b4023c9b7a4008703473') on conflict (name) do nothing;
