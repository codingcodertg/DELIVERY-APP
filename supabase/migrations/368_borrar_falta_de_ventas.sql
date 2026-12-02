-- 368 · Borrar una falta de ventas puesta por error (borrado SUAVE en el expediente de RR. HH.)
--
-- Rama `kpi-borrar-falta` (se cita la rama y no el numero de decision: el checksum congela este cuerpo).
--
-- Las faltas de ventas (365) son filas de recruiting.hr_history con kind = 'employee_sales_fault'. Una falta reportada
-- por error no se BORRA de la tabla: el admin del hub la marca con quien, cuando y por que. Los KPIs de «Sales KPIs» no
-- la cuentan; el expediente la sigue ensenando, tachada, con el motivo. Lo escribe el servidor con la llave de servicio
-- (src/app/(app)/faltas-de-ventas-actions.ts, voidSalesFault) DESPUES de comprobar que quien borra es admin, y el UPDATE va
-- acotado a una falta de ventas viva (kind + voided_at nulo).
--
-- Que hace (solo AGREGA; no re-crea nada: ni hr_history_kind_check ni las politicas de la 212/365 se tocan):
--   1. Cuatro columnas nuevas en recruiting.hr_history: voided_at, voided_by (-> profiles), voided_by_name, voided_reason.
--   2. Un CHECK: una fila borrada lleva motivo (y solo las faltas de ventas se pueden borrar).
--   Sin politica de UPDATE: con la sesion nadie cambia hr_history (la llave de servicio se salta la RLS).
--
-- Sin begin/commit propios. Para deshacer:
--   alter table recruiting.hr_history drop constraint if exists hr_history_voided_check;
--   alter table recruiting.hr_history drop column if exists voided_reason, drop column if exists voided_by_name,
--     drop column if exists voided_by, drop column if exists voided_at;

alter table recruiting.hr_history add column if not exists voided_at timestamptz;
alter table recruiting.hr_history add column if not exists voided_by uuid references public.profiles(id) on delete set null;
alter table recruiting.hr_history add column if not exists voided_by_name text;
alter table recruiting.hr_history add column if not exists voided_reason text;

alter table recruiting.hr_history drop constraint if exists hr_history_voided_check;
alter table recruiting.hr_history add constraint hr_history_voided_check check (
  voided_at is null or (kind = 'employee_sales_fault' and length(btrim(coalesce(voided_reason, ''))) > 0)
);

-- ===========================================================================
-- Autocomprobacion (mira el catalogo)
-- ===========================================================================
do $chk$
declare n int;
begin
  select count(*) into n from information_schema.columns
   where table_schema = 'recruiting' and table_name = 'hr_history'
     and column_name in ('voided_at', 'voided_by', 'voided_by_name', 'voided_reason');
  if n <> 4 then raise exception '368: faltan columnas voided_* en hr_history (%)', n; end if;
  if not exists (select 1 from pg_constraint where conrelid = 'recruiting.hr_history'::regclass and conname = 'hr_history_voided_check') then
    raise exception '368: falta hr_history_voided_check';
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'recruiting.hr_history'::regclass and conname = 'hr_history_kind_check'
                   and position('employee_sales_fault' in pg_get_constraintdef(oid)) > 0) then
    raise exception '368: hr_history_kind_check perdio employee_sales_fault';
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'recruiting' and tablename = 'hr_history' and policyname = 'hr_history_sales_fault_read') then
    raise exception '368: desaparecio hr_history_sales_fault_read de la 365';
  end if;
end $chk$;
-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('368_borrar_falta_de_ventas.sql', '93e7f9a7bafa496ddeaf3709742c4503bab0751c32a2eae2a2d2ea835af9f4be') on conflict (name) do nothing;
