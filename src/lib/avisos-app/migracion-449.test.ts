import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { kindsQuePuedenSonar, MATRIZ_DE_LA_JUNTA } from "@/lib/avisos-config";
import { KINDS_CON_PUSH } from "@/lib/push-de-avisos";

/** La 449 en un Postgres de verdad en memoria: qué inserciones despiertan al servidor. */
const lee = (f: string) => readFileSync("supabase/migrations/" + f, "utf8").replace(/\r\n/g, "\n");
const M = "449_todo_lo_que_suena_avisa_al_momento.sql";
const db = new PGlite();
const llamadas = async () => (await db.query<{ n: number }>("select count(*)::int n from public.llamadas")).rows[0].n;
/** ¿Despierta al servidor una inserción con estos kinds? */
async function despierta(...kinds: string[]): Promise<boolean> {
  await db.exec("delete from public.llamadas");
  await db.query("insert into public.notifications (kind) select unnest($1::text[])", [kinds]);
  const n = await llamadas();
  expect(n).toBeLessThanOrEqual(1); // una sola vez por sentencia
  return n === 1;
}
const suenan = kindsQuePuedenSonar(MATRIZ_DE_LA_JUNTA, KINDS_CON_PUSH);
const nuevos = suenan.filter((k) => !(KINDS_CON_PUSH as readonly string[]).includes(k));

beforeAll(async () => {
  const de386 = lee("386_matriz_de_avisos.sql").match(/create or replace function public\.avisa_al_telefono\(\)[\s\S]*?end \$\$;/)![0];
  await db.exec(`
    create role anon nologin; create role authenticated nologin; create role service_role nologin;
    create table public.schema_migrations (name text primary key, checksum text);
    create table public.notifications (id serial primary key, kind text);
    create table public.llamadas (ruta text);
    create table public.avisos_config (fila int primary key, encendido boolean not null, controlable boolean not null);
    create table public.avisos_config_celdas (fila int, columna text, kinds text[] not null, push boolean not null, primary key (fila, columna));
    create function public.llama_cron(p text) returns void language sql as $$ insert into public.llamadas values (p) $$;
    ${de386}
    create trigger notifications_al_telefono after insert on public.notifications referencing new table as nuevas for each statement execute function public.avisa_al_telefono();`);
}, 60_000);
beforeEach(async () => {
  await db.exec("delete from public.avisos_config_celdas; delete from public.avisos_config");
  for (const x of MATRIZ_DE_LA_JUNTA) {
    await db.query("insert into public.avisos_config values ($1, $2, $3)", [x.fila, x.encendido, x.controlable]);
    for (const c of x.celdas) await db.query("insert into public.avisos_config_celdas values ($1, $2, $3, $4)", [x.fila, c.columna, c.kinds, c.push]);
  }
});
afterAll(() => db.close());

describe("449", () => {
  it("antes: lo que suena por la configuración espera al barrido", async () => {
    await db.exec("insert into public.avisos_config values (900, true, true); insert into public.avisos_config_celdas values (900, 'admin', '{assign_request}', true)");
    expect(await despierta("canceled")).toBe(true);
    expect(await despierta("assign_request")).toBe(false);
  });
  it("después: todo lo que puede sonar despierta al servidor al momento", async () => {
    await db.exec(lee(M)); await db.exec(lee(M)); // se puede repetir
    const encendidos = new Set(MATRIZ_DE_LA_JUNTA.filter((x) => x.encendido && x.controlable).flatMap((x) => x.celdas.filter((c) => c.push).flatMap((c) => c.kinds)));
    for (const k of suenan) if ((KINDS_CON_PUSH as readonly string[]).includes(k) || encendidos.has(k)) expect([k, await despierta(k)]).toEqual([k, true]);
    await db.exec("insert into public.avisos_config values (900, true, true); insert into public.avisos_config_celdas values (900, 'admin', '{assign_request}', true)");
    expect(await despierta("assign_request")).toBe(true);
    expect(await despierta("ayuda_mensaje", "assign_request", "canceled")).toBe(true);
    // Los que el admin puede encender y hoy no están en la lista fija.
    for (const k of nuevos) { await db.query("update public.avisos_config_celdas set kinds = array[$1] where fila = 900", [k]); expect([k, await despierta(k)]).toEqual([k, true]); }
  });
  it("lo que no suena, no: fuera de la configuración, sin push, con el renglón apagado o sin control", async () => {
    expect(await despierta("ayuda_mensaje")).toBe(false);
    for (const [encendido, controlable, push] of [[true, true, false], [false, true, true], [true, false, true]]) {
      await db.exec("delete from public.avisos_config_celdas where fila = 901; delete from public.avisos_config where fila = 901");
      await db.query("insert into public.avisos_config values (901, $1, $2)", [encendido, controlable]);
      await db.query("insert into public.avisos_config_celdas values (901, 'admin', '{cosa_nueva}', $1)", [push]);
      expect(await despierta("cosa_nueva")).toBe(false);
    }
  });
  it("si la configuración no se puede leer, el aviso se guarda igual", async () => {
    await db.exec("alter table public.avisos_config rename to escondida");
    const antes = (await db.query("select 1 from public.notifications")).rows.length;
    expect(await despierta("ayuda_mensaje")).toBe(false);
    expect((await db.query("select 1 from public.notifications")).rows.length).toBe(antes + 1);
    await db.exec("alter table public.escondida rename to avisos_config");
  });
  it("nadie la llama desde el navegador, y declara su propia suma", async () => {
    const r = await db.query<{ a: boolean; b: boolean }>("select has_function_privilege('anon','public.avisa_al_telefono()','execute') a, has_function_privilege('authenticated','public.avisa_al_telefono()','execute') b");
    expect(r.rows[0]).toEqual({ a: false, b: false });
    const { checksum, shaDeclarado } = await import("../../../scripts/db/ledger.mjs");
    expect(shaDeclarado(lee(M), M)).toBe(checksum(lee(M)));
  });
});
