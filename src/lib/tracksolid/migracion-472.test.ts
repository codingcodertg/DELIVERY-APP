import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { camionesDelDia, duenoRuta, planDeCamion, rutaDeDueno, type CamionDeUnDia, type PeticionDeCamion } from "./camion-del-dia";

// La 472 en un Postgres de verdad, en memoria. PGlite es UNA conexión: la espera del candado entre dos a la vez no se prueba
// aquí; sí que la segunda escritura del mismo camión se rechaza, venga de la tabla que venga.
const lee = (n: string) => readFileSync(join(process.cwd(), "supabase/migrations", n), "utf8");
const T1 = "111111111111111", T2 = "222222222222222", T3 = "333333333333333";
const ANA = "aaaaaaaa-0000-4000-8000-000000000001", LUIS = "aaaaaaaa-0000-4000-8000-000000000002";
const DIA = "2026-12-29", OTRO_DIA = "2026-12-30";
let db: PGlite;
const chofer = (id: string, imei: string | null, dia = DIA) => db.query("insert into public.truck_day_assignments (day, driver_id, imei) values ($1, $2, $3) on conflict (day, driver_id) do update set imei = excluded.imei", [dia, id, imei]);
const ruta = (r: string, imei: string | null, dia = DIA) => db.query("insert into public.truck_day_route_assignments (day, route, imei) values ($1, $2, $3) on conflict (day, route) do update set imei = excluded.imei", [dia, r, imei]);
const codigo = (p: Promise<unknown>) => p.then(() => "ok", (e: { code?: string }) => e.code);

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
    create table public.schema_migrations (name text primary key, checksum text);
    create table public.profiles (id uuid primary key);
    insert into public.profiles values ('${ANA}'), ('${LUIS}');`);
  await db.exec(lee("261_camion_del_dia.sql"));
  await chofer(ANA, T1, "2026-12-01");
  const sql = lee("472_camion_de_ruta_temporal.sql");
  await db.exec(sql); await db.exec(sql); // dos veces: idempotente
}, 60_000);
beforeEach(async () => { await db.exec("reset role; delete from public.truck_day_assignments where day >= '2026-12-29'; delete from public.truck_day_route_assignments; set role service_role"); });

describe("472: el camión de una ruta temporal", () => {
  it("no toca lo que ya había y se inscribe una vez", async () => {
    await db.exec("reset role");
    expect((await db.query("select 1 from public.truck_day_assignments where day = '2026-12-01'")).rows).toHaveLength(1);
    expect((await db.query("select 1 from public.schema_migrations where name = '472_camion_de_ruta_temporal.sql'")).rows).toHaveLength(1);
  });
  it("solo la llave de servicio: anon y authenticated no leen ni escriben", async () => {
    for (const rol of ["anon", "authenticated"]) {
      await db.exec("reset role; set role " + rol);
      expect(await codigo(db.query("select * from public.truck_day_route_assignments"))).toBe("42501");
      expect(await codigo(ruta("Route 2", T3))).toBe("42501");
    }
  });
  it("un camión no va con una ruta y un chofer el mismo día, en ningún orden ni al cambiar una fila", async () => {
    await ruta("Route 2", T3);
    expect(await codigo(chofer(ANA, T3))).toBe("23505");
    await chofer(ANA, T1);
    expect(await codigo(ruta("Route 3", T1))).toBe("23505");
    expect(await codigo(ruta("Route 2", T1))).toBe("23505");
    expect(await codigo(chofer(ANA, T3))).toBe("23505");
    expect(await codigo(ruta("Route 3", T3))).toBe("23505"); // dos rutas: el índice único
  });
  it("otro día, «sin camión» o el mismo valor otra vez: sí", async () => {
    await ruta("Route 2", T3);
    expect(await codigo(chofer(ANA, T3, OTRO_DIA))).toBe("ok");
    expect(await codigo(chofer(ANA, null))).toBe("ok");
    expect(await codigo(ruta("Route 2", T3))).toBe("ok");
    expect(await codigo(db.query("update public.truck_day_route_assignments set route = 'Juan' where route = 'Route 2'"))).toBe("ok");
  });
  it("sin nombre o sin camión no hay fila", async () => {
    expect(await codigo(ruta("  ", T3))).toBe("23514");
    expect(await codigo(ruta("Route 2", "abc"))).toBe("23514");
    expect(await codigo(ruta("Route 2", null))).toBe("23502");
  });
  it("los intercambios de la regla pasan la red paso a paso, en los dos sentidos", async () => {
    const habituales = [{ imei: T1, driver_id: ANA }, { imei: T2, driver_id: LUIS }], R2 = duenoRuta("Route 2");
    const filas = async (): Promise<CamionDeUnDia[]> => [
      ...(await db.query<CamionDeUnDia>("select driver_id, imei from public.truck_day_assignments where day = $1", [DIA])).rows,
      ...(await db.query<{ route: string; imei: string }>("select route, imei from public.truck_day_route_assignments where day = $1", [DIA])).rows.map((f) => ({ driver_id: duenoRuta(f.route), imei: f.imei })),
    ];
    const pide = async (p: PeticionDeCamion) => {
      const plan = planDeCamion(habituales, await filas(), { ...p, intercambia: true });
      if (!plan.ok) throw new Error("conflicto");
      for (const paso of plan.pasos) {
        const r = rutaDeDueno(paso.driver_id);
        if (r != null) await (paso.op === "pon" && paso.imei ? ruta(r, paso.imei) : db.query("delete from public.truck_day_route_assignments where day = $1 and route = $2", [DIA, r]));
        else await (paso.op === "pon" ? chofer(paso.driver_id, paso.imei) : db.query("delete from public.truck_day_assignments where day = $1 and driver_id = $2", [DIA, paso.driver_id]));
      }
      const q = camionesDelDia(habituales, await filas());
      return [q.get(ANA)?.imei ?? null, q.get(LUIS)?.imei ?? null, q.get(R2)?.imei ?? null];
    };
    expect(await pide({ driverId: R2, imei: T3 })).toEqual([T1, T2, T3]);
    expect(await pide({ driverId: R2, imei: T1 })).toEqual([T3, T2, T1]);
    expect(await pide({ driverId: LUIS, imei: T1 })).toEqual([T3, T1, T2]);
    expect(await pide({ driverId: ANA, imei: T1 })).toEqual([T1, T3, T2]);
    expect(await pide({ driverId: R2, imei: null })).toEqual([T1, T3, null]);
  });
});
