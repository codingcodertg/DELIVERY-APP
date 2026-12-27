import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/** La 445 en un Postgres de verdad en memoria, con la tabla tal como la dejan la 049 y la 080. */
const lee = (f: string) => readFileSync("supabase/migrations/" + f, "utf8").replace(/\r\n/g, "\n");
const ANA = "00000000-0000-4000-8000-0000000000a1", BETO = "00000000-0000-4000-8000-0000000000a2";
const UPSERT = "insert into public.device_tokens (token, user_id, platform, updated_at) values ($1, $2, 'android', now()) on conflict (token) do update set token = excluded.token, user_id = excluded.user_id, platform = excluded.platform, updated_at = excluded.updated_at";

const db = new PGlite();
async function como(rol: string, uid: string | null, sql: string, p: unknown[] = []): Promise<{ filas: unknown[]; n: number; codigo: string | null }> {
  await db.exec("begin");
  try {
    await db.query("select set_config('request.jwt.claim.sub', $1, true)", [uid ?? ""]);
    await db.exec("set local role " + rol);
    const r = await db.query(sql, p);
    await db.exec("commit");
    return { filas: r.rows, n: r.affectedRows ?? 0, codigo: null };
  } catch (e) {
    await db.exec("rollback");
    return { filas: [], n: 0, codigo: (e as { code?: string }).code ?? "?" };
  }
}
const dueno = async () => (await db.query<{ user_id: string }>("select user_id from public.device_tokens where token = 'tel'")).rows[0]?.user_id;

beforeAll(async () => {
  await db.exec(`
    create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    create schema auth; create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth, public to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    create table public.schema_migrations (name text primary key, checksum text);
    insert into auth.users values ('${ANA}'), ('${BETO}');`);
  await db.exec(lee("049_device_tokens.sql"));
  const politicas = lee("080_initplan_all_modules.sql").match(/alter policy "tokens [^;]+;/g) ?? [];
  expect(politicas).toHaveLength(4);
  await db.exec(politicas.join("\n"));
}, 60_000);
afterAll(() => db.close());

describe("445", () => {
  it("antes: el teléfono de Ana no pasa a Beto desde el navegador (el fallo), y desde el servidor sí", async () => {
    expect((await como("authenticated", ANA, UPSERT, ["tel", ANA])).codigo).toBe(null);
    expect((await como("authenticated", BETO, UPSERT, ["tel", BETO])).codigo).toBe("42501");
    expect(await dueno()).toBe(ANA);
    expect((await como("service_role", null, UPSERT, ["tel", BETO])).codigo).toBe(null);
    expect(await dueno()).toBe(BETO);
  });

  it("después: el navegador no registra ni cambia; lee y borra lo suyo; el servidor cambia el dueño", async () => {
    const antes = (await db.query("select * from public.device_tokens")).rows;
    await db.exec(lee("445_telefonos_solo_por_la_ruta.sql"));
    await db.exec(lee("445_telefonos_solo_por_la_ruta.sql")); // se puede repetir
    expect((await db.query("select * from public.device_tokens")).rows).toEqual(antes);
    for (const [rol, uid] of [["authenticated", BETO], ["anon", null]] as const) {
      expect((await como(rol, uid, UPSERT, ["nuevo", BETO])).codigo, rol).toBe("42501");
      expect((await como(rol, uid, "insert into public.device_tokens (token, user_id) values ('nuevo', $1)", [BETO])).codigo, rol).toBe("42501");
      expect((await como(rol, uid, "update public.device_tokens set platform = 'x'")).codigo, rol).toBe("42501");
    }
    expect((await como("service_role", null, UPSERT, ["tel", ANA])).codigo).toBe(null);
    expect(await dueno()).toBe(ANA);
    expect((await como("authenticated", BETO, "select token from public.device_tokens")).filas).toEqual([]);
    expect((await como("authenticated", BETO, "delete from public.device_tokens where token = 'tel'")).n).toBe(0);
    expect((await como("authenticated", ANA, "select token from public.device_tokens")).filas).toEqual([{ token: "tel" }]);
    expect((await como("authenticated", ANA, "delete from public.device_tokens where token = 'tel'")).n).toBe(1);
  });

  it("si el permiso llegara por PUBLIC, también se quita", async () => {
    await db.exec("grant insert, update on public.device_tokens to public");
    await db.exec(lee("445_telefonos_solo_por_la_ruta.sql"));
    expect((await como("authenticated", BETO, UPSERT, ["nuevo", BETO])).codigo).toBe("42501");
  });

  it("declara su propia suma, y va después de la web", async () => {
    const { checksum, shaDeclarado } = await import("../../../scripts/db/ledger.mjs");
    const sql = lee("445_telefonos_solo_por_la_ruta.sql");
    expect(shaDeclarado(sql, "445_telefonos_solo_por_la_ruta.sql")).toBe(checksum(sql));
    expect(sql).toContain("se aplica DESPUÉS de publicar la web");
  });
});
