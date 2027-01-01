import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";

const ATIENDE = "00000000-0000-0000-0000-000000000001", OTRO_ADMIN = "00000000-0000-0000-0000-000000000002", PERSONA = "00000000-0000-0000-0000-000000000003";
let db: PGlite;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('t.uid', true), '')::uuid $$;
    grant usage on schema auth to authenticated;
    create table public.schema_migrations (name text primary key, checksum text);
    create table public.profiles (id uuid primary key, role text);
    create function public.is_admin() returns boolean language sql stable security definer as $$ select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin') $$;
    create table public.avisos_config (fila int primary key, categoria text, titulo_en text, titulo_es text, encendido boolean, controlable boolean, nota text);
    create table public.avisos_config_celdas (fila int, columna text, kinds text[], campana boolean, push boolean, solo_para uuid[], primary key (fila, columna));
    create table public.notifications (user_id uuid, kind text, message text, message_es text, link text);
    create table public.help_requests (id uuid primary key default gen_random_uuid(), user_id uuid, page text, location_en text, location_es text, device jsonb, status text default 'pendiente');
    alter table public.help_requests enable row level security;
    grant select, insert, update on public.help_requests to authenticated;
    create policy "help_requests select" on public.help_requests for select to authenticated using (public.is_admin() or user_id = auth.uid());
    create policy "help_requests insert own" on public.help_requests for insert to authenticated with check (user_id = auth.uid());
    create policy "help_requests update admin" on public.help_requests for update to authenticated using (public.is_admin()) with check (public.is_admin());
    insert into public.profiles values ('${ATIENDE}', 'admin'), ('${OTRO_ADMIN}', 'admin'), ('${PERSONA}', 'sales');
    insert into public.avisos_config values (24, 'x', 'x', 'x', true, true, null);
    insert into public.avisos_config_celdas values (24, 'admin', '{assign_request}', true, true, array['${ATIENDE}'::uuid]);`);
  const sql = readFileSync(join(process.cwd(), "supabase/migrations/478_ayuda_automatica_solo_para_uno.sql"), "utf8");
  await db.exec(`begin; ${sql}; commit;`);
  await db.exec(`begin; ${sql}; commit;`);
  await db.exec(`insert into public.help_requests (user_id, page, location_en, location_es, device) values
    (null, '/timetracker', 'Time Tracker', 'Time Tracker', '{"automatico":{"tipo":"app"}}'), (null, '/vieja', null, null, null), ('${PERSONA}', '/suya', null, null, '{"dispositivo":"x"}');`);
}, 60_000);

const como = async <T>(uid: string, sql: string): Promise<T[]> => {
  await db.exec(`begin; set local role authenticated; set local t.uid = '${uid}';`);
  try { return (await db.query<T>(sql)).rows; } finally { await db.exec("rollback"); }
};
const paginas = async (uid: string) => (await como<{ page: string }>(uid, "select page from public.help_requests order by page")).map((f) => f.page);

describe("478: los reportes automáticos", () => {
  it("los ve quien los atiende; otro admin ve todo lo demás, y cada persona lo suyo", async () => {
    expect(await paginas(ATIENDE)).toEqual(["/suya", "/timetracker", "/vieja"]);
    expect(await paginas(OTRO_ADMIN)).toEqual(["/suya", "/vieja"]);
    expect(await paginas(PERSONA)).toEqual(["/suya"]);
  });
  it("otro admin no puede marcarla atendida", async () => {
    const marca = "update public.help_requests set status = 'atendida' where page = '/timetracker' returning page";
    expect(await como(OTRO_ADMIN, marca)).toHaveLength(0);
    expect(await como(ATIENDE, marca)).toHaveLength(1);
  });
  it("avisa una vez, solo a quien los atiende, y solo de las automáticas", async () => {
    const { rows } = await db.query("select user_id, kind, link from public.notifications");
    expect(rows).toEqual([{ user_id: ATIENDE, kind: "ayuda_automatica", link: "/home/solicitudes-de-ayuda" }]);
  });
});
