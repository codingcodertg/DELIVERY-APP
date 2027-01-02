import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";

const ATIENDE = "00000000-0000-0000-0000-000000000001", OTRO_ADMIN = "00000000-0000-0000-0000-000000000002", PERSONA = "00000000-0000-0000-0000-000000000003";
const AUTO = "00000000-0000-0000-0000-0000000000a1", SUYA = "00000000-0000-0000-0000-0000000000a2";
let db: PGlite;

// Las funciones y las políticas del hilo, tal como están en sus migraciones.
const lee = (f: string) => readFileSync(join(process.cwd(), "supabase/migrations", f), "utf8").split("\r\n").join("\n");
const trozoDe = (sql: string, desde: string, hasta: string) => { const i = sql.indexOf(desde); return sql.slice(i, sql.indexOf(hasta, i) + hasta.length); };
const DEL_REPO = [
  trozoDe(lee("126_ayuda_chat.sql"), "create or replace function public.can_see_help_request", "$$;\n"),
  trozoDe(lee("126_ayuda_chat.sql"), 'create policy "help_messages select"', ";"), trozoDe(lee("126_ayuda_chat.sql"), 'create policy "help_messages insert"', ";"),
  trozoDe(lee("126_ayuda_chat.sql"), 'create policy "help_reads insert own"', ";"),
  trozoDe(lee("262_ayuda_eliminar_solicitud.sql"), "create or replace function public.delete_help_request", "end $$;"),
  trozoDe(lee("262_ayuda_eliminar_solicitud.sql"), "create or replace function public.restore_help_request", "end $$;"),
].join("\n");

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
    create table public.help_requests (id uuid primary key default gen_random_uuid(), user_id uuid, page text, location_en text, location_es text, device jsonb, status text default 'pendiente',
      deleted_at timestamptz, deleted_by uuid, deleted_by_name text);
    create table public.help_messages (id uuid primary key default gen_random_uuid(), request_id uuid, author_id uuid, body text);
    create table public.help_reads (request_id uuid, user_id uuid, primary key (request_id, user_id));
    alter table public.help_messages enable row level security; alter table public.help_reads enable row level security;
    grant select, insert on public.help_messages, public.help_reads to authenticated;
    alter table public.help_requests enable row level security;
    grant select, insert, update on public.help_requests to authenticated;
    create policy "help_requests select" on public.help_requests for select to authenticated using (public.is_admin() or user_id = auth.uid());
    create policy "help_requests insert own" on public.help_requests for insert to authenticated with check (user_id = auth.uid());
    create policy "help_requests update admin" on public.help_requests for update to authenticated using (public.is_admin()) with check (public.is_admin());
    ${DEL_REPO}
    insert into public.profiles values ('${ATIENDE}', 'admin'), ('${OTRO_ADMIN}', 'admin'), ('${PERSONA}', 'sales');
    insert into public.avisos_config values (24, 'x', 'x', 'x', true, true, null);
    insert into public.avisos_config_celdas values (24, 'admin', '{assign_request}', true, true, array['${ATIENDE}'::uuid]);`);
  const sql = readFileSync(join(process.cwd(), "supabase/migrations/478_ayuda_automatica_solo_para_uno.sql"), "utf8");
  await db.exec(`begin; ${sql}; commit;`);
  await db.exec(`begin; ${sql}; commit;`);
  await db.exec(`insert into public.help_requests (id, user_id, page, location_en, location_es, device) values
    ('${AUTO}', null, '/timetracker', 'Time Tracker', 'Time Tracker', '{"automatico":{"tipo":"app"}}'), (gen_random_uuid(), null, '/vieja', null, null, null),
    ('${SUYA}', '${PERSONA}', '/suya', null, null, '{"dispositivo":"x"}');
    insert into public.help_messages (request_id, author_id, body) values ('${AUTO}', '${ATIENDE}', 'nota'), ('${SUYA}', '${PERSONA}', 'hola');`);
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
  it("tampoco sin filtro: cambia todas menos las automáticas", async () => {
    await db.exec(`begin; set local role authenticated; set local t.uid = '${OTRO_ADMIN}'; update public.help_requests set status = 'atendida'; reset role;`);
    const { rows } = await db.query<{ page: string }>("select page from public.help_requests where status <> 'atendida'");
    await db.exec("rollback");
    expect(rows).toEqual([{ page: "/timetracker" }]);
  });
  it("el hilo: leer, contestar y marcar leído", async () => {
    const hilos = async (uid: string) => (await como<{ body: string }>(uid, "select body from public.help_messages order by body")).map((f) => f.body);
    expect([await hilos(ATIENDE), await hilos(OTRO_ADMIN), await hilos(PERSONA)]).toEqual([["hola", "nota"], ["hola"], ["hola"]]);
    const escribe = (uid: string, id: string) => como(uid, `insert into public.help_messages (request_id, author_id, body) values ('${id}', '${uid}', 'x')`);
    const marca = (uid: string, id: string) => como(uid, `insert into public.help_reads (request_id, user_id) values ('${id}', '${uid}')`);
    for (const f of [escribe, marca]) {
      await expect(f(OTRO_ADMIN, AUTO)).rejects.toThrow(/row-level security/);
      for (const [uid, id] of [[ATIENDE, AUTO], [OTRO_ADMIN, SUYA], [PERSONA, SUYA]]) await expect(f(uid, id)).resolves.toEqual([]);
    }
  });
  it("eliminar y restaurar", async () => {
    const elimina = (uid: string, id: string) => como(uid, `select public.delete_help_request('${id}')`);
    await expect(elimina(OTRO_ADMIN, AUTO)).rejects.toThrow("Help request not found");
    await expect(elimina(PERSONA, AUTO)).rejects.toThrow("Help request not found");
    for (const [uid, id] of [[ATIENDE, AUTO], [OTRO_ADMIN, SUYA], [PERSONA, SUYA]]) await expect(elimina(uid, id)).resolves.toHaveLength(1);
    await db.exec(`update public.help_requests set deleted_at = now(), deleted_by = '${ATIENDE}' where id in ('${AUTO}', '${SUYA}')`);
    const restaura = (uid: string, id: string) => como<{ r: boolean }>(uid, `select public.restore_help_request('${id}') as r`);
    await expect(restaura(OTRO_ADMIN, AUTO)).rejects.toThrow("Help request not found");
    for (const [uid, id] of [[ATIENDE, AUTO], [OTRO_ADMIN, SUYA]]) expect(await restaura(uid, id)).toEqual([{ r: true }]);
    await db.exec("update public.help_requests set deleted_at = null, deleted_by = null");
  });
  it("avisa una vez, solo a quien los atiende, y solo de las automáticas", async () => {
    const { rows } = await db.query("select user_id, kind, link from public.notifications");
    expect(rows).toEqual([{ user_id: ATIENDE, kind: "ayuda_automatica", link: "/home/solicitudes-de-ayuda" }]);
  });
});
