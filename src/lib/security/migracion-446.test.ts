import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { btree_gist } from "@electric-sql/pglite/contrib/btree_gist";
import { cube } from "@electric-sql/pglite/contrib/cube";
import { earthdistance } from "@electric-sql/pglite/contrib/earthdistance";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

// La 446 en un Postgres de verdad, en memoria (PGlite): no abre red ni lee .env. Las tablas, políticas y funciones salen de
// las migraciones del repo, no de una copia. Todo se prueba con y sin la 436, porque la 446 no depende de ella.

const NOMBRE = "446_guardas_de_nomina.sql";
const lee = (n: string) => readFileSync(join(process.cwd(), "supabase", "migrations", n), "utf8").replace(/\r\n/g, "\n");
const cuerpo = (n: string) => lee(n).split("-- @ledger-below")[0];

const id = (fin: string) => "00000000-0000-4000-8000-" + fin.padStart(12, "0");
const ADMIN = id("1"), ENCARGADO = id("2"), ENCARGADO2 = id("3"), ANA = id("a"), BETO = id("b");
const EMPRESA = id("c0");
const PROYECTO = id("d0"), OTRO_PROYECTO = id("d1"), ASIG = id("e0"), ASIG_BETO = id("e1");
const PAGO = id("f0"), PAGADA = id("51"), LIBRE = id("52"), LIBRE_DE_BETO = id("53");
const VIERNES = "2026-12-04", VIERNES_ABIERTO = "2026-12-11";

/** Lo que Supabase pone alrededor y las migraciones dan por hecho. */
const SUPABASE = `
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema extensions; create schema auth; create schema storage; create schema cron;
  create extension cube; create extension earthdistance; create extension btree_gist;
  create function auth.jwt() returns jsonb language sql stable as $$
    select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb) $$;
  create function auth.uid() returns uuid language sql stable as $$ select nullif(auth.jwt() ->> 'sub', '')::uuid $$;
  create function auth.role() returns text language sql stable as $$ select auth.jwt() ->> 'role' $$;
  grant usage on schema auth, public to anon, authenticated, service_role;
  grant execute on all functions in schema auth to anon, authenticated, service_role;
  create table storage.buckets (id text primary key, name text, public boolean);
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, created_at timestamptz default now());
  create function storage.foldername(n text) returns text[] language sql immutable as $$ select string_to_array(n, '/') $$;
  create table cron.job (jobname text);
  create function cron.schedule(text, text, text) returns bigint language sql as $$ select 1::bigint $$;
  create function cron.unschedule(text) returns boolean language sql as $$ select true $$;
  create publication supabase_realtime;
  create table public.schema_migrations (name text primary key, checksum text, applied_at timestamptz default now());
  create table public.profiles (id uuid primary key, full_name text, role text not null default 'sales', module_access text[],
    created_at timestamptz default now());
  create function public.current_user_role() returns text language sql stable security definer set search_path = public as $$
    select role from public.profiles where id = auth.uid() $$;
  create function public.has_clockin_access() returns boolean language sql stable as $$ select false $$; -- la 071
`;

/** Un trozo de una migración que toca mucho más: de `desde` (incluido) a `hasta` (sin incluir). */
function trozo(nombre: string, desde: string, hasta: string): string {
  const t = cuerpo(nombre);
  const a = t.indexOf(desde), b = t.indexOf(hasta, a);
  if (a < 0 || b < 0) throw new Error("no está el trozo en " + nombre);
  return t.slice(a, b);
}

type Fila = Record<string, unknown>;

class Base {
  constructor(readonly db: PGlite) {}
  /** Como SQL directo: sin JWT y sin RLS (migraciones, cron). */
  async sql(q: string, p: unknown[] = []): Promise<Fila[]> { return (await this.db.query<Fila>(q, p)).rows; }
  /** Como llega una petición con sesión. Devuelve cuántas filas tocó o el mensaje con que la base la rechazó. */
  async pide(uid: string, q: string, p: unknown[] = [], rol = "authenticated"): Promise<{ n: number; error: string | null; codigo: string | null }> {
    await this.db.exec("savepoint peticion");
    try {
      await this.sql("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: uid, role: rol })]);
      await this.db.exec("set local role " + rol);
      const r = await this.db.query<Fila>(q, p);
      await this.db.exec("reset role; select set_config('request.jwt.claims', '', true); release savepoint peticion");
      return { n: r.affectedRows ?? r.rows.length, error: null, codigo: null };
    } catch (e) {
      await this.db.exec("rollback to savepoint peticion; release savepoint peticion");
      const x = e as { message?: string; code?: string };
      return { n: 0, error: String(x.message), codigo: x.code ?? null };
    }
  }
}

async function nueva(con436: boolean, con446: boolean): Promise<Base> {
  const db = new PGlite({ extensions: { btree_gist, cube, earthdistance } });
  await db.exec(SUPABASE);
  await db.exec(cuerpo("058_timetracker_access.sql"));
  await db.exec(cuerpo("059_timetracker_module.sql"));
  await db.exec(cuerpo("060_timetracker_rls.sql").replace("create extension if not exists pg_cron;", ""));
  await db.exec("grant usage on schema timetracker to authenticated, service_role; grant all on all tables in schema timetracker to authenticated, service_role;");
  await db.exec("alter table public.profiles add column clockin_role text;");
  await db.exec(cuerpo("072_clockin_module.sql"));
  await db.exec("begin;" + cuerpo("073_clockin_functions.sql") + ";commit;");
  await db.exec(cuerpo("074_clockin_rls.sql"));
  await db.exec(cuerpo("075_clockin_grants.sql"));
  await db.exec(cuerpo("077_clockin_profiles_view.sql"));
  await db.exec(cuerpo("079_clockin_admin_is_manager.sql"));
  // Las políticas de los dos módulos tal como las dejó la 080 (el resto de esa migración es de otros).
  await db.exec((cuerpo("080_initplan_all_modules.sql").match(/^alter policy "[^"]+" on (?:timetracker|clockin)\.[\s\S]*?;$/gm) ?? []).join("\n"));
  await db.exec(cuerpo("084_merge_phase1_roles.sql").slice(cuerpo("084_merge_phase1_roles.sql").indexOf("CREATE OR REPLACE FUNCTION clockin.auth_is_owner()")).split("$fn$;")[0] + "$fn$;");
  await db.exec(cuerpo("089_store_manager.sql"));
  await db.exec("alter table timetracker.sessions add column store_id uuid;"); // la 316, que 436 lee
  await db.exec("begin;" + trozo("369_ausencias_en_cupo.sql", "create or replace function clockin.guarda_solicitud_de_tiempo_libre()", "do $chk$ begin") + ";commit;");
  await db.exec("begin;" + cuerpo("403_clockin_pausas_guardas_y_firma_del_dueno.sql") + ";commit;");
  if (con436) await db.exec("begin;" + cuerpo("436_horas_en_vivo_y_periodo_firmado.sql") + ";commit;");

  const b = new Base(db);
  for (const [uid, rol, tt] of [[ADMIN, "admin", "admin"], [ENCARGADO, "manager", "manager"], [ENCARGADO2, "manager", "manager"], [ANA, "sales", "employee"], [BETO, "sales", "employee"]])
    await b.sql("insert into public.profiles (id, full_name, role, timetracker_role) values ($1, 'Persona', $2, $3)", [uid, rol, tt]);
  await b.sql("insert into clockin.companies (id, name) values ($1, 'Empresa')", [EMPRESA]);
  for (const uid of [ADMIN, ENCARGADO, ENCARGADO2, ANA, BETO]) await b.sql("insert into clockin.employee_settings (id, company_id) values ($1, $2)", [uid, EMPRESA]);
  await b.sql("insert into timetracker.projects (id, name) values ($1, 'P'), ($2, 'Q')", [PROYECTO, OTRO_PROYECTO]);
  await b.sql("insert into timetracker.assignments (id, employee_uid, project_id, hourly_rate) values ($1, $2, $3, 10), ($4, $5, $3, 10)", [ASIG, ANA, PROYECTO, ASIG_BETO, BETO]);
  await b.sql("insert into timetracker.payrolls (id, employee_uid, week_of, paid, total) values ($1, $2, $3, true, 10)", [PAGO, ANA, VIERNES]);
  const t0 = Date.parse("2026-12-05T15:00:00Z");
  for (const [sid, uid, pago, asig, i] of [[PAGADA, ANA, PAGO, ASIG, 0], [LIBRE, ANA, null, ASIG, 1], [LIBRE_DE_BETO, BETO, null, ASIG_BETO, 0]] as const)
    await b.sql(`insert into timetracker.sessions (id, employee_uid, project_id, assignment_id, payroll_id, date, week_of, start_ms, end_ms, duration_seconds)
      values ($1, $2, $3, $4, $5, '2026-12-05', $6, $7, $8, 3600)`, [sid, uid, PROYECTO, asig, pago, VIERNES, t0 + i * 7200_000, t0 + i * 7200_000 + 3600_000]);
  await b.sql("insert into clockin.timesheet_approvals (company_id, employee_id, period_start, approved_by) values ($1, $2, $3, $4), ($1, $2, $5, $4)", [EMPRESA, ANA, VIERNES, ENCARGADO, VIERNES_ABIERTO]);
  await b.sql("insert into clockin.pay_period_signoffs (company_id, period_start, owner_approved_by) values ($1, $2, $3)", [EMPRESA, VIERNES, ADMIN]);
  if (con446) await db.exec("begin;" + lee(NOMBRE) + ";commit;");
  await db.exec("begin");
  return b;
}

const DENTRO_DE_UN_PAGO = /already inside a payment/;
const YA_RESUELTA = /already decided/;

/** Lo que la app no deja y la 446 repite. `quien`: con qué papel se prueba. */
const REGLAS: { regla: string; quien: string; q: string; p?: unknown[]; antes?: [string, unknown[]][]; dice: RegExp }[] = [
  { regla: "las horas de lo pagado no cambian", quien: ADMIN, q: "update timetracker.sessions set duration_seconds = 60 where id = $1", p: [PAGADA], dice: DENTRO_DE_UN_PAGO },
  { regla: "lo pagado no cambia de día", quien: ADMIN, q: "update timetracker.sessions set date = '2026-12-06' where id = $1", p: [PAGADA], dice: DENTRO_DE_UN_PAGO },
  { regla: "lo pagado no cambia de proyecto", quien: ADMIN, q: "update timetracker.sessions set project_id = $2 where id = $1", p: [PAGADA, OTRO_PROYECTO], dice: DENTRO_DE_UN_PAGO },
  { regla: "lo pagado no se vuelve a poner en marcha", quien: ADMIN, q: "update timetracker.sessions set is_live = true where id = $1", p: [PAGADA], dice: DENTRO_DE_UN_PAGO },
  { regla: "lo pagado no se borra", quien: ADMIN, q: "delete from timetracker.sessions where id = $1", p: [PAGADA], dice: DENTRO_DE_UN_PAGO },
  { regla: "una asignación con horas sin pagar no se quita", quien: ADMIN, q: "delete from timetracker.assignments where id = $1", p: [ASIG], dice: /unpaid hours/ },
  { regla: "una solicitud de horas nace pendiente", quien: ANA, q: "insert into timetracker.requests (employee_uid, type, status) values ($1, 'add', 'approved')", p: [ANA], dice: /starts as pending/ },
  { regla: "una solicitud resuelta no se vuelve a resolver", quien: ADMIN, antes: [["insert into timetracker.requests (id, employee_uid, type, status) values ($1, $2, 'add', 'rejected')", [id("91"), ANA]]],
    q: "update timetracker.requests set status = 'approved' where id = $1", p: [id("91")], dice: YA_RESUELTA },
  ...([["pagada", PAGADA], ["de otra persona", LIBRE_DE_BETO], ["que no existe", id("99")], ["mal escrita", "no-es-un-id"]] as const).map(([cual, sid]) => ({
    regla: `un ajuste no se aprueba sobre una sesión ${cual}`, quien: ADMIN,
    antes: [["insert into timetracker.requests (id, employee_uid, type, payload) values ($1, $2, 'adjust', $3)", [id("92"), ANA, JSON.stringify({ sessionId: sid })]]] as [string, unknown[]][],
    q: "update timetracker.requests set status = 'approved' where id = $1", p: [id("92")], dice: /is not there, is not theirs, or is already paid/ })),
  { regla: "el tiempo libre de un encargado también nace pendiente", quien: ENCARGADO,
    q: "insert into clockin.time_off_requests (company_id, employee_id, type, start_date, end_date, status, reviewed_by) values ($1, $2, 'vacation', '2026-12-20', '2026-12-21', 'approved', $2)", p: [EMPRESA, ENCARGADO], dice: /start as pending/ },
  { regla: "nadie decide su propio tiempo libre", quien: ENCARGADO, antes: [["insert into clockin.time_off_requests (id, company_id, employee_id, type, start_date, end_date) values ($1, $2, $3, 'vacation', '2026-12-20', '2026-12-21')", [id("93"), EMPRESA, ENCARGADO]]],
    q: "update clockin.time_off_requests set status = 'approved', reviewed_by = $2, reviewed_at = now() where id = $1", p: [id("93"), ENCARGADO], dice: /Someone else/ },
  { regla: "el tiempo libre se decide una vez", quien: ENCARGADO, antes: [["insert into clockin.time_off_requests (id, company_id, employee_id, type, start_date, end_date, status, reviewed_by) values ($1, $2, $3, 'vacation', '2026-12-20', '2026-12-21', 'denied', $4)", [id("94"), EMPRESA, ANA, ENCARGADO2]]],
    q: "update clockin.time_off_requests set status = 'approved' where id = $1", p: [id("94")], dice: YA_RESUELTA },
  { regla: "un tiempo libre no pasa a otra persona", quien: ENCARGADO, antes: [["insert into clockin.time_off_requests (id, company_id, employee_id, type, start_date, end_date, status, reviewed_by) values ($1, $2, $3, 'vacation', '2026-12-20', '2026-12-21', 'pending', $4)", [id("a5"), EMPRESA, ENCARGADO, null]]],
    q: "update clockin.time_off_requests set employee_id = $2 where id = $1", p: [id("a5"), ANA], dice: /stays with the person/ },
  { regla: "lo que se pidió no cambia una vez decidido: fechas", quien: ENCARGADO, antes: [["insert into clockin.time_off_requests (id, company_id, employee_id, type, start_date, end_date, status, reviewed_by) values ($1, $2, $3, 'vacation', '2026-12-20', '2026-12-21', 'approved', $4)", [id("a6"), EMPRESA, ANA, ENCARGADO2]]],
    q: "update clockin.time_off_requests set end_date = '2026-12-24' where id = $1", p: [id("a6")], dice: YA_RESUELTA },
  { regla: "lo que se pidió no cambia una vez decidido: tipo", quien: ENCARGADO, antes: [["insert into clockin.time_off_requests (id, company_id, employee_id, type, start_date, end_date, status, reviewed_by) values ($1, $2, $3, 'vacation', '2026-12-20', '2026-12-21', 'approved', $4)", [id("a6"), EMPRESA, ANA, ENCARGADO2]]],
    q: "update clockin.time_off_requests set type = 'sick' where id = $1", p: [id("a6")], dice: YA_RESUELTA },
  { regla: "un tiempo libre decidido no lo borra quien lo pidió", quien: ANA, antes: [["insert into clockin.time_off_requests (id, company_id, employee_id, type, start_date, end_date, status, reviewed_by) values ($1, $2, $3, 'vacation', '2026-12-20', '2026-12-21', 'denied', $4)", [id("a7"), EMPRESA, ANA, ENCARGADO2]]],
    q: "delete from clockin.time_off_requests where id = $1", p: [id("a7")], dice: YA_RESUELTA },
  { regla: "un tiempo libre decidido no lo borra un encargado", quien: ENCARGADO, antes: [["insert into clockin.time_off_requests (id, company_id, employee_id, type, start_date, end_date, status, reviewed_by) values ($1, $2, $3, 'vacation', '2026-12-20', '2026-12-21', 'approved', $4)", [id("a7"), EMPRESA, ANA, ENCARGADO2]]],
    q: "delete from clockin.time_off_requests where id = $1", p: [id("a7")], dice: YA_RESUELTA },
  { regla: "una entrada nueva no nace dentro de un pago", quien: ADMIN,
    q: "insert into timetracker.sessions (employee_uid, payroll_id, date, week_of, start_ms, end_ms, duration_seconds) values ($1, $2, '2026-12-08', '2026-12-04', 1, 2, 60)", p: [ANA, PAGO], dice: /new entry starts outside/ },
  { regla: "una entrada nueva en marcha tampoco nace dentro de un pago", quien: ADMIN,
    q: "insert into timetracker.sessions (employee_uid, payroll_id, date, week_of, start_ms, end_ms, is_live) values ($1, $2, '2026-12-08', '2026-12-04', 1, 2, true)", p: [ANA, PAGO], dice: /new entry starts outside/ },
  { regla: "una solicitud de horas no pasa a otra persona", quien: ADMIN, antes: [["insert into timetracker.requests (id, employee_uid, type, payload) values ($1, $2, 'adjust', $3)", [id("96"), ANA, JSON.stringify({ sessionId: LIBRE_DE_BETO })]]],
    q: "update timetracker.requests set employee_uid = $2 where id = $1", p: [id("96"), BETO], dice: /stays with the person/ },
  { regla: "lo pedido en una solicitud de horas no cambia una vez resuelta", quien: ADMIN, antes: [["insert into timetracker.requests (id, employee_uid, type, status, payload) values ($1, $2, 'add', 'approved', '{\"hours\":1}')", [id("97"), ANA]]],
    q: "update timetracker.requests set payload = '{\"hours\":9}' where id = $1", p: [id("97")], dice: YA_RESUELTA },
  { regla: "con el periodo firmado no se quita una aprobación", quien: ENCARGADO, q: "delete from clockin.timesheet_approvals where employee_id = $1 and period_start = $2", p: [ANA, VIERNES], dice: /signed off/ },
  { regla: "con el periodo firmado no se pone una aprobación", quien: ENCARGADO, q: "insert into clockin.timesheet_approvals (company_id, employee_id, period_start, approved_by) values ($1, $2, $3, $4)", p: [EMPRESA, BETO, VIERNES, ENCARGADO], dice: /signed off/ },
  { regla: "una aprobación no se pasa a un periodo firmado", quien: ENCARGADO, q: "update clockin.timesheet_approvals set period_start = $3 where employee_id = $1 and period_start = $2", antes: [["delete from clockin.timesheet_approvals where period_start = $1", [VIERNES]]], p: [ANA, VIERNES_ABIERTO, VIERNES], dice: /signed off/ },
];

for (const con436 of [false, true]) {
  describe(`446 · ${con436 ? "con" : "sin"} la 436`, () => {
    let sin: Base, con: Base;
    beforeAll(async () => { [sin, con] = await Promise.all([nueva(con436, false), nueva(con436, true)]); }, 120_000);
    afterAll(async () => { await sin?.db.close(); await con?.db.close(); });
    beforeEach(async () => { await sin.db.exec("rollback; begin"); await con.db.exec("rollback; begin"); });

    for (const r of REGLAS) {
      it(r.regla, async () => {
        for (const [q, p] of r.antes ?? []) { await sin.sql(q, p); await con.sql(q, p); }
        const antes = await sin.pide(r.quien, r.q, r.p);
        expect(antes.error).toBeNull(); // quien pone la regla es la 446, no otra cosa del montaje
        expect(antes.n).toBe(1);
        const ahora = await con.pide(r.quien, r.q, r.p);
        expect(ahora.error).toMatch(r.dice);
        expect(ahora.codigo).not.toBe("42501"); // el cliente lo leería como sesión caducada
        // Los trabajos con la service key no se frenan.
        expect(await con.pide(r.quien, r.q, r.p, "service_role")).toMatchObject({ error: null, n: 1 });
      });
    }

    const bien = async (uid: string, q: string, p: unknown[] = []) => expect(await con.pide(uid, q, p)).toMatchObject({ error: null, n: 1 });

    it("pagar, reabrir y borrar el pago siguen igual; reabierto, se corrige y se borra", async () => {
      const nuevo = id("f1");
      await bien(ADMIN, "insert into timetracker.payrolls (id, employee_uid, week_of, paid) values ($1, $2, $3, true)", [nuevo, ANA, VIERNES]);
      await bien(ADMIN, "update timetracker.sessions set payroll_id = $2 where id = $1", [LIBRE, nuevo]);
      await bien(ADMIN, "update timetracker.payrolls set paid = false, paid_at = null where id = $1", [nuevo]);
      await bien(ADMIN, "update timetracker.sessions set payroll_id = null where id = $1", [PAGADA]);
      await bien(ADMIN, "update timetracker.sessions set duration_seconds = 1800, source = 'adjusted' where id = $1", [PAGADA]);
      await bien(ADMIN, "delete from timetracker.payrolls where id = $1", [nuevo]);
      expect(await con.sql("select payroll_id from timetracker.sessions where id = $1", [LIBRE])).toEqual([{ payroll_id: null }]);
      await bien(ADMIN, "delete from timetracker.sessions where id = $1", [PAGADA]);
    });

    it("guardar lo mismo en una sesión pagada, o algo que no son horas, pasa", async () => {
      await bien(ADMIN, "update timetracker.sessions set duration_seconds = duration_seconds, is_live = false, memo = 'x' where id = $1", [PAGADA]);
    });

    it("el reloj en marcha para aunque su sesión ya esté en un pago", async () => {
      await con.sql("update timetracker.sessions set is_live = true where id = $1", [PAGADA]);
      await bien(ADMIN, "update timetracker.sessions set is_live = false, end_ms = end_ms + 1000, duration_seconds = 3601 where id = $1", [PAGADA]);
    });

    it("con todo pagado, la asignación y el proyecto se quitan y la sesión pagada conserva sus horas", async () => {
      await con.sql("delete from timetracker.sessions where payroll_id is null");
      await bien(ADMIN, "delete from timetracker.assignments where id = $1", [ASIG]);
      await bien(ADMIN, "delete from timetracker.projects where id = $1", [PROYECTO]);
      expect(await con.sql("select project_id, assignment_id, duration_seconds from timetracker.sessions where id = $1", [PAGADA])).toEqual([{ project_id: null, assignment_id: null, duration_seconds: 3600 }]);
    });

    it("una asignación con el reloj en marcha a cero tampoco se quita", async () => {
      await con.sql("update timetracker.sessions set duration_seconds = 0, is_live = true where id = $1", [LIBRE]);
      expect((await con.pide(ADMIN, "delete from timetracker.assignments where id = $1", [ASIG])).error).toMatch(/unpaid hours/);
    });

    it("pedir, aprobar, volver a pendiente si no se pudo aplicar y rechazar", async () => {
      const r = id("95");
      await bien(ANA, "insert into timetracker.requests (id, employee_uid, type, status, payload) values ($1, $2, 'adjust', 'pending', $3)", [r, ANA, JSON.stringify({ sessionId: LIBRE })]);
      const resuelve = "update timetracker.requests set status = $2, resolved_by = $3, resolved_at = now() where id = $1 and status = 'pending'";
      await bien(ADMIN, resuelve, [r, "approved", ADMIN]);
      await bien(ADMIN, "update timetracker.sessions set duration_seconds = 1200, source = 'adjusted' where id = $1", [LIBRE]);
      await bien(ADMIN, "update timetracker.requests set status = 'pending', resolved_by = null, resolved_at = null where id = $1", [r]);
      await con.sql("update timetracker.sessions set payroll_id = $2 where id = $1", [LIBRE, PAGO]);
      await bien(ADMIN, resuelve, [r, "rejected", ADMIN]); // rechazar siempre se puede
    });

    it("un tiempo libre se pide y lo decide otro encargado, también el de un encargado", async () => {
      for (const [i, uid] of [ANA, ENCARGADO].entries()) {
        const r = id("a" + i);
        await bien(uid, "insert into clockin.time_off_requests (id, company_id, employee_id, type, start_date, end_date) values ($1, $2, $3, 'vacation', '2026-12-20', '2026-12-21')", [r, EMPRESA, uid]);
        await bien(ENCARGADO2, "update clockin.time_off_requests set status = 'approved', reviewed_by = $2, reviewed_at = now(), manager_comment = 'ok' where id = $1", [r, ENCARGADO2]);
      }
    });

    it("un tiempo libre no se decide pasándolo por otra persona, ni en varios pasos", async () => {
      const r = id("a8");
      const pasos: [string, unknown[]][] = [
        ["update clockin.time_off_requests set employee_id = $2 where id = $1", [r, ANA]],
        ["update clockin.time_off_requests set status = 'approved', reviewed_by = $2, reviewed_at = now() where id = $1", [r, ENCARGADO]],
        ["update clockin.time_off_requests set employee_id = $2 where id = $1", [r, ENCARGADO]],
      ];
      for (const b of [sin, con]) {
        await b.sql("insert into clockin.time_off_requests (id, company_id, employee_id, type, start_date, end_date) values ($1, $2, $3, 'vacation', '2026-12-20', '2026-12-21')", [r, EMPRESA, ENCARGADO]);
        for (const [q, p] of pasos) await b.pide(ENCARGADO, q, p);
      }
      const estado = "select status::text, employee_id from clockin.time_off_requests where id = $1";
      expect(await sin.sql(estado, [r])).toEqual([{ status: "approved", employee_id: ENCARGADO }]);
      expect(await con.sql(estado, [r])).toEqual([{ status: "pending", employee_id: ENCARGADO }]);
    });

    it("un tiempo libre pendiente lo sigue pudiendo corregir o borrar quien lo pidió", async () => {
      const r = id("a9");
      await bien(ANA, "insert into clockin.time_off_requests (id, company_id, employee_id, type, start_date, end_date) values ($1, $2, $3, 'vacation', '2026-12-20', '2026-12-21')", [r, EMPRESA, ANA]);
      await bien(ANA, "update clockin.time_off_requests set end_date = '2026-12-22' where id = $1", [r]);
      await bien(ANA, "delete from clockin.time_off_requests where id = $1", [r]);
    });

    it("añadir una entrada a mano y pagarla después sigue igual", async () => {
      await bien(ADMIN, "insert into timetracker.sessions (id, employee_uid, date, week_of, start_ms, end_ms, duration_seconds, manual, source) values ($1, $2, '2026-12-08', '2026-12-04', 1, 60001, 60, true, 'manual')", [id("56"), ANA]);
      await bien(ADMIN, "update timetracker.sessions set payroll_id = $2 where id = $1", [id("56"), PAGO]);
    });

    it("una persona tampoco mete una entrada dentro de un pago", async () => {
      expect((await con.pide(ANA, "insert into timetracker.sessions (employee_uid, payroll_id, start_ms, end_ms) values ($1, $2, 1, 2)", [ANA, PAGO])).error).toMatch(con436 ? /./ : /new entry starts outside/);
    });

    it("una solicitud de horas no se borra con sesión: no hay política que lo deje", async () => {
      await con.sql("insert into timetracker.requests (id, employee_uid, type) values ($1, $2, 'add')", [id("98"), ANA]);
      for (const uid of [ANA, ADMIN]) expect(await con.pide(uid, "delete from timetracker.requests where id = $1", [id("98")])).toMatchObject({ n: 0 });
      expect(await con.sql("select 1 as hay from timetracker.requests where id = $1", [id("98")])).toEqual([{ hay: 1 }]);
    });

    it("aprobar y quitar la aprobación en un periodo abierto; y en uno firmado, tras quitar la firma", async () => {
      const aprueba = `insert into clockin.timesheet_approvals (company_id, employee_id, period_start, approved_by) values ($1, $2, $3, $4)
        on conflict (employee_id, period_start) do update set approved_by = excluded.approved_by`;
      const quita = "delete from clockin.timesheet_approvals where employee_id = $1 and period_start = $2";
      await bien(ENCARGADO, aprueba, [EMPRESA, ANA, VIERNES_ABIERTO, ENCARGADO]);
      await bien(ENCARGADO, quita, [ANA, VIERNES_ABIERTO]);
      await bien(ADMIN, "delete from clockin.pay_period_signoffs where period_start = $1", [VIERNES]);
      await bien(ENCARGADO, quita, [ANA, VIERNES]);
      await bien(ADMIN, "insert into clockin.pay_period_signoffs (company_id, period_start) values ($1, $2)", [EMPRESA, VIERNES]);
    });

    it("dar de baja a una persona desde el servidor se lleva lo suyo", async () => {
      const nace = "insert into clockin.time_off_requests (company_id, employee_id, type, start_date, end_date, status) values ($1, $2, 'vacation', '2026-12-20', '2026-12-21', 'approved')";
      for (const uid of [ANA, BETO]) await con.sql(nace, [EMPRESA, uid]);
      await con.sql("grant select, delete on public.profiles to service_role");
      await con.sql("delete from public.profiles where id = $1", [ANA]); // sin usuario
      expect(await con.pide(ADMIN, "delete from public.profiles where id = $1", [BETO], "service_role")).toMatchObject({ error: null, n: 1 });
      expect(await con.sql("select employee_uid from timetracker.sessions union all select employee_id from clockin.time_off_requests")).toEqual([]);
    });

    it("el cronómetro de una persona arranca, late y para", async () => {
      const ahora = Date.now();
      await bien(BETO, "insert into timetracker.sessions (id, employee_uid, start_ms, end_ms, date, week_of, is_live) values ($1, $2, $3, $3, current_date, current_date, true)", [id("55"), BETO, ahora]);
      await bien(BETO, "update timetracker.sessions set end_ms = $2, active_seconds = 1 where id = $1", [id("55"), ahora + 1]);
      await bien(BETO, "update timetracker.sessions set is_live = false where id = $1", [id("55")]);
    });
  });
}

describe("446 · el fichero", () => {
  const sql = lee(NOMBRE);
  it("su checksum es el del cuerpo", () => {
    expect(sql.split("-- @ledger-below")[1]).toContain(createHash("sha256").update(cuerpo(NOMBRE)).digest("hex"));
  });
  it("no toca roles ni políticas, no re-crea funciones de otros y su marcha atrás las quita todas", async () => {
    const codigo = cuerpo(NOMBRE).replace(/^\s*--.*$/gm, "");
    expect(codigo).not.toMatch(/alter (role|database|table|policy)|create policy|drop /i);
    const b = await nueva(true, true);
    try {
      await b.db.exec("rollback");
      const deshacer = sql.split("-- Para deshacer:")[1].split("y borrar la fila")[0].replace(/^--/gm, "");
      await b.db.exec(deshacer);
      expect(await b.sql("select 1 from pg_proc where proname like 'guarda\\_%' and proname <> 'guarda_solicitud_de_tiempo_libre'")).toEqual([]);
      await b.db.exec("begin");
      expect(await b.pide(ADMIN, "update timetracker.sessions set memo = 'x', duration_seconds = 60 where id = $1", [PAGADA])).toMatchObject({ n: 1, error: null });
    } finally { await b.db.close(); }
  }, 60_000);
});
