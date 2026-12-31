import { readFileSync } from "node:fs";
import { join } from "node:path";
import { P, type BaseDePrueba } from "./base-de-prueba";
import { baseCon455 } from "./base-de-ordenes";

// La base de prueba con lo que lee y escribe la 476: el historial de RR. HH. con los CHECK y las políticas que hay en vivo, y un
// expediente por persona. Solo se importa desde pruebas. Todo inventado.
export const NOMBRE_476 = "476_chat_reportes_de_ordenes.sql";
const lee = (n: string) => readFileSync(join(process.cwd(), "supabase", "migrations", n), "utf8").replace(/\r\n/g, "\n");
export const lee476 = () => lee(NOMBRE_476);

/** Los que había en vivo el 2026-12-31, leídos de pg_constraint. */
const KINDS_DE_ANTES = ["employee_deactivated", "employee_leaving_edited", "employee_reactivated", "hub_access_removed", "hub_access_restored", "asset_created", "asset_edited", "asset_deleted",
  "asset_assigned", "asset_released", "asset_released_on_leaving", "asset_backed_up", "asset_status_changed", "asset_reassigned", "employee_warning", "employee_reprimand", "employee_insubordination",
  "employee_zone_infraction", "employee_positive_observation", "employee_profile_synced", "employee_sales_fault"];
const RRHH = `
  alter table public.profiles add column recruiting_role text;
  create function public.current_recruiting_role() returns text language sql stable security definer set search_path = 'public' as $$ select recruiting_role from public.profiles where id = auth.uid() $$;
  alter table recruiting.employee_files add column full_name text, add column store text, add column job_title text, add column date_left date;
  alter table public.deliveries add column order_no bigint, add column order_code text, add column order_suffix text;
  create table recruiting.hr_history (id uuid primary key default gen_random_uuid(), at timestamptz not null default now(), kind text not null,
    employee_id uuid references recruiting.employee_files(id) on delete set null, employee_name text, asset_id uuid, asset_text text,
    actor_id uuid references public.profiles(id) on delete set null, actor_name text, reason text, detail text, data jsonb not null default '{}'::jsonb,
    voided_at timestamptz, voided_by uuid references public.profiles(id) on delete set null, voided_by_name text, voided_reason text,
    constraint hr_history_kind_check check (kind in (${KINDS_DE_ANTES.map((k) => "'" + k + "'").join(", ")})),
    constraint hr_history_voided_check check (voided_at is null or (kind = 'employee_sales_fault' and length(btrim(coalesce(voided_reason, ''))) > 0)));
  alter table recruiting.hr_history enable row level security;
  grant usage on schema recruiting to authenticated, service_role;
  grant all on recruiting.hr_history to authenticated, service_role;
  create policy hr_history_read on recruiting.hr_history for select using ((select public.current_recruiting_role()) in ('admin', 'manager'));
  create policy hr_history_insert on recruiting.hr_history for insert with check ((select public.current_recruiting_role()) in ('admin', 'manager'));
  create policy hr_history_sales_fault_read on recruiting.hr_history as restrictive for select using (kind <> 'employee_sales_fault' or (select public.is_admin()));
  create policy hr_history_sales_fault_insert on recruiting.hr_history as restrictive for insert with check (kind <> 'employee_sales_fault' or (select public.is_admin()));`;

/** El id del expediente de cada quien. «sola» no tiene cuenta y su tienda está en el expediente; «suelta», ni cuenta ni tienda; «ida» ya no trabaja aquí. */
const f = (n: number) => "00000000-0000-4000-8000-0000000f" + String(n).padStart(4, "0");
export const F = { admin: f(1), admin2: f(2), ventas: f(3), ana: f(4), beto: f(5), gerente: f(6), chofer: f(7), sola: f(8), suelta: f(9), ida: f(10) };
export const O = { una: f(101), otra: f(102), practica: f(103) };

/** Con la 455 puesta, SIN la 476. El chat, encendido para todos; los tres de RR. HH.: los dos admin y el gerente (que además tiene tienda: Casa Éste). */
export async function baseSin476(): Promise<BaseDePrueba> {
  const b = await baseCon455();
  await b.db.exec(lee("451_chat_encontrar.sql"));
  await b.db.exec(RRHH);
  await b.dueno("update public.chat_ajustes set activo = true, vista_admin = true");
  await b.dueno("update public.profiles set recruiting_role = 'admin' where role = 'admin'");
  await b.dueno("update public.profiles set recruiting_role = 'manager' where role = 'manager'");
  for (const [id, uid, nombre, tienda, fuera] of [
    [F.admin, P.admin, "Alma Demo", null, null], [F.admin2, P.admin2, "Otro Admin", null, null], [F.ventas, P.ventas, "Vera Ventas", null, null], [F.ana, P.ana, "Ana Prueba", null, null],
    [F.beto, P.beto, "Beto Prueba", "Casa Éste", null], [F.gerente, P.gerente, "Gema Muestra", null, null], [F.chofer, P.chofer, "Ciro Chofer", null, null],
    [F.sola, null, "Sola Ejemplo", " casa éste ", null], [F.suelta, null, "Suelta Ejemplo", null, null], [F.ida, null, "Ida Ejemplo", "Casa Éste", "2026-01-01"]])
    await b.dueno("insert into recruiting.employee_files (id, profile_id, full_name, store, date_left) values ($1, $2, $3, $4, $5)", [id, uid, nombre, tienda, fuera]);
  for (const [id, codigo, sufijo, practica] of [[O.una, "DM101", null, false], [O.otra, "DM102", "a", false], [O.practica, "DM103", null, true]])
    await b.dueno("insert into public.deliveries (id, order_no, order_code, order_suffix, store, delivery_date, is_training) values ($1, 101, $2, $3, 'Casa Norte', '2026-12-30', $4)", [id, codigo, sufijo, practica]);
  await b.fija();
  return b;
}
export async function baseCon476(): Promise<BaseDePrueba> {
  const b = await baseSin476();
  await b.db.exec(lee476());
  await b.fija();
  return b;
}
