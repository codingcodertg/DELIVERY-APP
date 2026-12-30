import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dejaEnSuDia, diaAlMarcarEntregada, loQueSeVacia, marcaLaOficina } from "./dia-de-la-entrega";
import { hoyCentral, sumaDias } from "./hoy-central";
import type { Delivery } from "./types";

const lee = (r: string) => readFileSync(join(process.cwd(), r), "utf8").replace(/\r\n/g, "\n");
const mig = (n: string) => lee("supabase/migrations/" + n);

describe("el día y lo que se vacía al entrar y salir de «entregada»", () => {
  const entregada = { stage: "delivered", pod_delivered_at: "2026-12-28T20:00:00Z", delivered_address: "1 Calle", done_sort_at: "2026-12-28T21:00:00Z" } as Partial<Delivery>;
  it("la oficina: el día programado; sin fecha o a futuro, hoy", () => {
    expect(diaAlMarcarEntregada("2026-12-29", "2026-12-30")).toBe("2026-12-29");
    expect(diaAlMarcarEntregada("2026-12-30", "2026-12-30")).toBe("2026-12-30");
    expect(diaAlMarcarEntregada("2027-01-02", "2026-12-30")).toBe("2026-12-30");
    expect(diaAlMarcarEntregada(null, "2026-12-30")).toBe("2026-12-30");
    expect(marcaLaOficina("admin")).toBe(true);
    expect(marcaLaOficina("driver")).toBe(false);
  });
  it("deshacer una entrega vacía su hora y la dirección; el puesto a mano, solo el admin; firma y fotos ni se nombran", () => {
    expect(loQueSeVacia(entregada, "picked_up", undefined, "manager")).toEqual({ pod_delivered_at: null, delivered_address: null });
    expect(loQueSeVacia(entregada, "picked_up", undefined, "admin")).toEqual({ pod_delivered_at: null, delivered_address: null, done_sort_at: null });
  });
  it("volver a marcarla desde la oficina tira la hora vieja; con hora propia, o si es el chofer, no se toca", () => {
    const vieja = { ...entregada, stage: "picked_up" } as Partial<Delivery>;
    expect(loQueSeVacia(vieja, "delivered", {}, "admin")).toEqual({ pod_delivered_at: null });
    expect(loQueSeVacia(vieja, "delivered", { pod_delivered_at: "2026-12-29T20:00:00Z" }, "admin")).toEqual({});
    expect(loQueSeVacia(vieja, "delivered", {}, "driver")).toEqual({});
    expect(loQueSeVacia({ stage: "ready" }, "delivered", {}, "admin")).toEqual({});
    expect(loQueSeVacia({ stage: "ready" }, "picked_up", {}, "admin")).toEqual({});
  });
  it("los dos proveedores pasan por aquí", () => {
    expect(lee("src/lib/data-provider.tsx")).toContain("...loQueSeVacia(current, stage, extra, realRole)");
    expect(lee("src/lib/data-provider.tsx")).toContain("await dejaEnSuDia({");
    expect(lee("src/lib/local-data-provider.tsx")).toContain("...loQueSeVacia(cur, stage, extra, me.role)");
  });
});

// La función de verdad en un Postgres en memoria: la 222 (lo que hay en producción) y la 473, con la MISMA secuencia de la app.
const ADMIN = "aaaaaaaa-0000-4000-8000-000000000001", CHOFER = "aaaaaaaa-0000-4000-8000-000000000002", OTRO = "aaaaaaaa-0000-4000-8000-000000000003", GERENTE = "aaaaaaaa-0000-4000-8000-000000000004";
const HOY = hoyCentral(), AYER = sumaDias(HOY, -1), ANTIER = sumaDias(HOY, -2), MANANA = sumaDias(HOY, 1);
const hora = (dia: string) => `${dia}T18:00:00Z`; // mediodía en Texas

async function base(con473: boolean) {
  const db = new PGlite();
  await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
    create table public.schema_migrations (name text primary key, checksum text);
    create table public.profiles (id uuid primary key, full_name text, role text);
    create function public.current_user_role() returns text language sql stable security definer as $$ select role from public.profiles where id = auth.uid() $$;
    insert into public.profiles values ('${ADMIN}', 'Ana Prueba', 'admin'), ('${CHOFER}', 'Diego Prueba', 'driver'), ('${OTRO}', 'Luis Prueba', 'driver'), ('${GERENTE}', 'Gema Prueba', 'manager');
    create table public.deliveries (id int primary key, order_no int, stage text, delivery_date date, assigned_driver text, pod_delivered_at timestamptz, relay_step int, is_training boolean default false);
    create table public.order_events (id serial, delivery_id int, kind text, note text, created_by uuid);
    create table public.delivery_closed_days (day date primary key);`);
  const cerrado = mig("364_admin_pasa_dias_cerrados.sql");
  const a = cerrado.indexOf("CREATE OR REPLACE FUNCTION public.bloquea_dia_cerrado()");
  await db.exec(cerrado.slice(a, cerrado.indexOf("end $function$", a)) + "end $function$;");
  await db.exec("create trigger bloquea_dia_cerrado before insert or update of delivery_date on public.deliveries for each row execute function public.bloquea_dia_cerrado();");
  await db.exec(mig("302_relevo_fechas.sql"));
  await db.exec(mig("219_entregada_en_otra_fecha.sql"));
  await db.exec(mig("222_entregada_se_queda_en_su_dia.sql"));
  await db.exec("revoke execute on function public.entregada_fija_fecha() from public, anon");
  if (con473) { const s = mig("473_entregada_en_su_dia_programado.sql"); await db.exec(s); await db.exec(s); } // dos veces: idempotente
  return db;
}

for (const con473 of [false, true]) describe(con473 ? "con la 473" : "sin la 473 (la 222, como hoy)", () => {
  let db: PGlite, n = 0;
  beforeAll(async () => { db = await base(con473); }, 60_000);
  afterAll(async () => { await db?.close(); });
  const soy = (uid: string | null) => db.query("select set_config('test.uid', $1, false)", [uid ?? ""]);
  const nueva = async (c: { dia: string | null; stage?: string; pod?: string | null; chofer?: string; paso?: number; no?: number }) => {
    await soy(ADMIN);
    const id = ++n;
    await db.query("insert into public.deliveries values ($1, $2, $3, $4, $5, $6, $7)", [id, c.no ?? id, c.stage ?? "picked_up", c.dia, c.chofer ?? "Temp Juan", c.pod ?? null, c.paso ?? null]);
    return id;
  };
  const fila = async (id: number) => (await db.query<{ stage: string; dia: string | null; pod: string | null }>(
    "select stage, delivery_date::text as dia, (pod_delivered_at at time zone 'America/Chicago')::date::text as pod from public.deliveries where id = $1", [id])).rows[0];
  const notas = async (id: number) => (await db.query("select 1 from public.order_events where delivery_id = $1", [id])).rows.length;
  /** Lo que hace `setStage`: vaciar, escribir la etapa y, si la marca la oficina, dejarla en su día. */
  const etapa = async (id: number, stage: "delivered" | "picked_up", uid: string, extra: Partial<Delivery> = {}) => {
    await soy(uid);
    const rol = (await db.query<{ r: string }>("select public.current_user_role() as r")).rows[0].r;
    const f = (await db.query<{ stage: string; dia: string | null; pod_delivered_at: string | null }>("select stage, delivery_date::text as dia, pod_delivered_at from public.deliveries where id = $1", [id])).rows[0];
    const p = { ...extra, ...loQueSeVacia(f as Partial<Delivery>, stage, extra, rol) };
    if ("pod_delivered_at" in p) await db.query("update public.deliveries set stage = $2, pod_delivered_at = $3 where id = $1", [id, stage, p.pod_delivered_at]);
    else await db.query("update public.deliveries set stage = $2 where id = $1", [id, stage]);
    if (stage !== "delivered" || !marcaLaOficina(rol)) return null;
    return dejaEnSuDia({
      leeDia: async () => ({ data: { delivery_date: (await fila(id)).dia }, error: null }),
      ponDia: (dia) => db.query("update public.deliveries set delivery_date = $2 where id = $1 returning id", [id, dia]).then((r) => ({ data: r.rows, error: null }), (error) => ({ data: null, error })),
    }, diaAlMarcarEntregada(f.dia, HOY), !!p.pod_delivered_at);
  };

  it("el fallo real: entregada antier, deshecha, reprogramada a ayer y marcada hoy por el admin: queda en AYER y sin hora", async () => {
    const id = await nueva({ dia: ANTIER, stage: "delivered", pod: hora(ANTIER) });
    await etapa(id, "picked_up", ADMIN);
    expect((await fila(id)).pod).toBeNull();
    await db.query("update public.deliveries set delivery_date = $2 where id = $1", [id, AYER]);
    expect(await etapa(id, "delivered", ADMIN)).toBe(AYER);
    expect(await fila(id)).toEqual({ stage: "delivered", dia: AYER, pod: null });
  });
  it("una orden que se deshizo ANTES de este arreglo, con la hora vieja puesta: igual", async () => {
    const id = await nueva({ dia: AYER, pod: hora(ANTIER) });
    await etapa(id, "delivered", ADMIN);
    expect(await fila(id)).toEqual({ stage: "delivered", dia: AYER, pod: null });
  });
  it("programada hoy se queda en hoy; a futuro o sin fecha, pasa a hoy", async () => {
    for (const dia of [HOY, MANANA, null]) {
      const id = await nueva({ dia });
      expect(await etapa(id, "delivered", ADMIN)).toBe(HOY);
      expect((await fila(id)).dia).toBe(HOY);
    }
  });
  it("el chofer con su cuenta: su día real, y la fecha no se mueve después (222)", async () => {
    const id = await nueva({ dia: ANTIER, chofer: "Diego Prueba" });
    await etapa(id, "delivered", CHOFER, { pod_delivered_at: hora(AYER) } as Partial<Delivery>);
    expect(await fila(id)).toMatchObject({ dia: AYER, pod: AYER }); // de la cola sin señal: entregó ayer, sube hoy
    await soy(GERENTE);
    await db.query("update public.deliveries set delivery_date = $2 where id = $1", [id, HOY]);
    expect((await fila(id)).dia).toBe(AYER);
  });
  it("«Entregada el …» del admin (D-1213): el día elegido, con su hora", async () => {
    const id = await nueva({ dia: HOY });
    await etapa(id, "delivered", ADMIN);
    await db.query("update public.deliveries set delivery_date = $2, pod_delivered_at = $3 where id = $1", [id, ANTIER, hora(ANTIER)]);
    expect(await fila(id)).toMatchObject({ dia: ANTIER, pod: ANTIER });
  });
  it("relevo: marcar entregado el paso a no lo para el orden de fechas ni mueve el paso b", async () => {
    const a = await nueva({ dia: AYER, no: 900, paso: 1 }), b = await nueva({ dia: HOY, no: 900, paso: 2, stage: "ready" });
    await etapa(a, "delivered", ADMIN);
    expect((await fila(a)).dia).toBe(AYER);
    expect(await fila(b)).toMatchObject({ stage: "ready", dia: HOY });
  });
  it("día cerrado: marcar entregada la de ayer no se bloquea nunca, y el admin la deja en ayer", async () => {
    await db.query("insert into public.delivery_closed_days values ($1) on conflict do nothing", [AYER]);
    const id = await nueva({ dia: AYER });
    expect(await etapa(id, "delivered", ADMIN)).toBe(AYER);
    const otra = await nueva({ dia: AYER });
    // Un gerente: con la 473 también queda en ayer. Sin ella, la corrección choca con el día cerrado y se dice que quedó hoy.
    expect(await etapa(otra, "delivered", GERENTE)).toBe(con473 ? AYER : HOY);
    expect((await fila(otra)).stage).toBe("delivered");
    await db.query("delete from public.delivery_closed_days");
  });

  if (con473) {
    it("la oficina con prueba de entrega (hora de hoy): se queda en el programado, y cambiarle la fecha no la salta al día de la hora", async () => {
      const id = await nueva({ dia: ANTIER });
      await etapa(id, "delivered", ADMIN, { pod_delivered_at: hora(HOY) } as Partial<Delivery>);
      expect(await fila(id)).toMatchObject({ dia: ANTIER, pod: HOY });
      expect(await notas(id)).toBe(0); // no cambió de día: sin nota
      await db.query("update public.deliveries set delivery_date = $2 where id = $1", [id, MANANA]);
      expect((await fila(id)).dia).toBe(ANTIER);
    });
    it("un chofer que marca la orden de OTRO no es «el propio chofer»", async () => {
      const id = await nueva({ dia: AYER, chofer: "Diego Prueba" });
      await etapa(id, "delivered", OTRO, { pod_delivered_at: hora(HOY) } as Partial<Delivery>);
      expect((await fila(id)).dia).toBe(AYER);
    });
    it("sin sesión, o dentro de una función de relevo: como antes, el día real", async () => {
      const id = await nueva({ dia: AYER });
      await soy(null);
      await db.query("update public.deliveries set stage = 'delivered' where id = $1", [id]);
      expect((await fila(id)).dia).toBe(HOY);
      const rel = await nueva({ dia: AYER, no: 901, paso: 1 });
      await db.query("select set_config('rtg.relevo', '901', false)");
      await db.query("update public.deliveries set stage = 'delivered' where id = $1", [rel]);
      await db.query("select set_config('rtg.relevo', '', false)");
      expect((await fila(rel)).dia).toBe(HOY);
    });
    it("la base sola, sin la segunda escritura de la app (una pestaña vieja o la cola sin señal), ya la deja en su día", async () => {
      const id = await nueva({ dia: AYER, pod: hora(ANTIER) });
      await db.query("update public.deliveries set stage = 'delivered' where id = $1", [id]);
      expect((await fila(id)).dia).toBe(AYER);
    });
    it("anon no la ejecuta, y se inscribe una vez", async () => {
      expect((await db.query<{ x: boolean }>("select has_function_privilege('anon', 'public.entregada_fija_fecha()', 'execute') as x")).rows[0].x).toBe(false);
      expect((await db.query("select 1 from public.schema_migrations where name like '473%'")).rows).toHaveLength(1);
    });
  }
});
