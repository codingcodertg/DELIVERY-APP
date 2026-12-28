import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";

// 467: en `clockin.notifications` cada quien lee lo suyo y lo marca leído; no crea, no borra, no reescribe.
const db = new PGlite();
const ANA = "00000000-0000-0000-0000-00000000000a", BEA = "00000000-0000-0000-0000-00000000000b", CO = "00000000-0000-0000-0000-0000000000c0";
const como = async (rol: string, quien: string, sql: string) => {
  await db.exec(`set role ${rol}; set app.yo = '${quien}'`);
  try { return await db.query(sql); } finally { await db.exec("reset role"); }
};
const inventa = `insert into clockin.notifications (company_id, employee_id, type, message) values ('${CO}', '${ANA}', 'mgr_late:ana:t1', 'x')`;

beforeAll(async () => {
  // La política y los permisos, tal como están vivos (leídos el 2026-12-28).
  await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    create table public.schema_migrations (name text primary key, checksum text);
    create schema auth; create schema clockin; grant usage on schema auth, clockin to authenticated, service_role;
    create function auth.uid() returns uuid language sql stable as $$ select current_setting('app.yo', true)::uuid $$;
    create function clockin.auth_company_id() returns uuid language sql stable as $$ select '${CO}'::uuid $$;
    create table clockin.notifications (id uuid primary key default gen_random_uuid(), company_id uuid not null, employee_id uuid not null,
      type text not null, message text not null, read boolean not null default false, created_at timestamptz not null default now());
    alter table clockin.notifications enable row level security;
    grant select, insert, update, delete, references, trigger on clockin.notifications to authenticated; grant all on clockin.notifications to service_role;
    create policy notif_rw_self on clockin.notifications for all to public
      using (company_id = (select clockin.auth_company_id()) and employee_id = (select auth.uid()))
      with check (company_id = (select clockin.auth_company_id()) and employee_id = (select auth.uid()));`);
}, 60_000);
afterAll(() => db.close());

it("antes, la persona podía inventar la fila; después, solo leer lo suyo y marcarlo leído", async () => {
  expect((await como("authenticated", ANA, inventa)).affectedRows).toBe(1);
  const M = readFileSync("supabase/migrations/467_avisos_del_fichaje_solo_leer_y_marcar.sql", "utf8");
  await db.exec(M); await db.exec(M); // se puede repetir
  await expect(como("authenticated", ANA, inventa)).rejects.toThrow(/permission denied/);
  await expect(como("authenticated", ANA, "delete from clockin.notifications")).rejects.toThrow(/permission denied/);
  await expect(como("authenticated", ANA, "update clockin.notifications set type = 'otro'")).rejects.toThrow(/permission denied/);
  await como("service_role", ANA, inventa.replace(ANA, BEA));
  expect((await como("authenticated", ANA, "select * from clockin.notifications")).rows).toHaveLength(1);
  // Lo que hacen `markAllRead` y `markReadByIds`: lo suyo sí, lo de otra persona no.
  expect((await como("authenticated", ANA, `update clockin.notifications set read = true where employee_id = '${ANA}' and read = false`)).affectedRows).toBe(1);
  expect((await como("authenticated", ANA, `update clockin.notifications set read = true where employee_id = '${BEA}'`)).affectedRows).toBe(0);
});
