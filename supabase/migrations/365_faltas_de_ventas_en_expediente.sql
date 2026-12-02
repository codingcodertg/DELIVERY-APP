-- 365 · Faltas de ventas (KPIs internos del vendedor) en el expediente de RR. HH.
--
-- Rama `kpi-ventas` (se cita la rama y no el numero de decision: el checksum congela este cuerpo).
--
-- El dueño: «un vendedor duplica una orden, pone una dirección mal — eso afecta la planeación … se agregan a su
-- expediente. NO se le mandan: interno, solo administración». Las faltas las REPORTA alguien (admin, logistica o
-- gerente) desde la ficha de la orden; el servidor las escribe con la llave de servicio en recruiting.hr_history con
-- kind = 'employee_sales_fault' (el tipo de falta, la orden y el vendedor van en `data`, sin CHECK: la lista de tipos
-- se extiende en src/lib/faltas-de-ventas.ts).
--
-- Que hace:
--   1. hr_history_kind_check acepta 'employee_sales_fault'. Re-creado desde la definicion VIVA (2026-12-01, = la 363)
--      mas el tipo nuevo, sin quitar ninguno.
--   2. SOLO EL ADMIN las lee: una politica RESTRICTIVA de SELECT (se suma con AND a hr_history_read de la 212, que
--      deja leer al admin y al gerente de RR. HH.). Con ella, el gerente de RR. HH. sigue viendo todo lo demas del
--      historial y deja de ver estas filas. «Admin» = public.is_admin() (profiles.role = 'admin'), no recruiting_role.
--   3. Otra RESTRICTIVA de INSERT: nadie que no sea admin inserta una falta con su sesion (el servidor usa la llave de
--      servicio, que se salta la RLS). No hay politicas de UPDATE/DELETE en hr_history: nadie las cambia ni borra.
--
-- Sin begin/commit propios. Para deshacer:
--   drop policy if exists hr_history_sales_fault_read on recruiting.hr_history;
--   drop policy if exists hr_history_sales_fault_insert on recruiting.hr_history;
--   delete from recruiting.hr_history where kind = 'employee_sales_fault';
--   y volver a crear hr_history_kind_check con la lista de la 363.

alter table recruiting.hr_history drop constraint if exists hr_history_kind_check;
alter table recruiting.hr_history add constraint hr_history_kind_check check (kind = any (array[
  'employee_deactivated', 'employee_leaving_edited', 'employee_reactivated',
  'hub_access_removed', 'hub_access_restored',
  'asset_created', 'asset_edited', 'asset_deleted', 'asset_assigned', 'asset_released', 'asset_released_on_leaving',
  'asset_backed_up', 'asset_status_changed', 'asset_reassigned',
  'employee_warning', 'employee_reprimand',
  'employee_insubordination', 'employee_zone_infraction', 'employee_positive_observation',
  'employee_profile_synced',
  'employee_sales_fault'
]::text[]));

drop policy if exists hr_history_sales_fault_read on recruiting.hr_history;
create policy hr_history_sales_fault_read on recruiting.hr_history
  as restrictive for select
  using (kind <> 'employee_sales_fault' or (select public.is_admin()));

drop policy if exists hr_history_sales_fault_insert on recruiting.hr_history;
create policy hr_history_sales_fault_insert on recruiting.hr_history
  as restrictive for insert
  with check (kind <> 'employee_sales_fault' or (select public.is_admin()));

create index if not exists hr_history_sales_fault_at on recruiting.hr_history (at desc) where kind = 'employee_sales_fault';

-- ===========================================================================
-- Autocomprobacion (mira el catalogo)
-- ===========================================================================
do $chk$
declare def text;
begin
  select pg_get_constraintdef(oid) into def from pg_constraint where conrelid = 'recruiting.hr_history'::regclass and conname = 'hr_history_kind_check';
  if def is null or position('employee_sales_fault' in def) = 0 then raise exception '365: hr_history_kind_check sin employee_sales_fault'; end if;
  if position('employee_profile_synced' in def) = 0 or position('asset_reassigned' in def) = 0 then raise exception '365: hr_history_kind_check perdio un tipo'; end if;
  if not exists (select 1 from pg_policies where schemaname = 'recruiting' and tablename = 'hr_history'
                   and policyname = 'hr_history_sales_fault_read' and permissive = 'RESTRICTIVE' and cmd = 'SELECT') then
    raise exception '365: falta la politica restrictiva de lectura';
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'recruiting' and tablename = 'hr_history'
                   and policyname = 'hr_history_sales_fault_insert' and permissive = 'RESTRICTIVE' and cmd = 'INSERT') then
    raise exception '365: falta la politica restrictiva de insercion';
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'recruiting' and tablename = 'hr_history' and policyname = 'hr_history_read') then
    raise exception '365: desaparecio hr_history_read de la 212';
  end if;
end $chk$;
-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('365_faltas_de_ventas_en_expediente.sql', '80fe60f3fde2ac28f93a12f5af5af27709f0e7a2c9e27b6942aa64c895a1cf11') on conflict (name) do nothing;
