import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { accionesDeLaFicha, type EntradaDeAcciones } from "./acciones-de-la-ficha";
import { ocupadasPorVentana, reglasDeAprobacion } from "./aprobacion-por-hora-y-cupo";
import { missingPin, noFeeCharged } from "./attention";
import { COLUMNAS_OPCIONALES_DE_LA_LISTA } from "./columnas-de-la-lista";
import { pideConfirmarTarifa } from "./confirmar-tarifa";
import { usadoDelDia } from "./cupo-del-dia";
import { dejaEnSuDia, diaAlMarcarEntregada, loQueSeVacia } from "./dia-de-la-entrega";
import { alcanceDeEdicion } from "./edicion-de-ventas";
import { fechaAlRecoger } from "./fecha-al-recoger";
import { ordenesSinFecha } from "./fecha-pendiente-pestana";
import { facturaVacia, faltanEnLaFactura, filasAlGuardar, pestanaVacia, tiposNuevosPara, todoLoQueFalta, type Factura } from "./formulario-nuevo-borrador";
import { tipoQueSeLee } from "./gestor/tipo-en-el-gestor";
import { hoyCentral, sumaDias } from "./hoy-central";
import { borradorDuplicado } from "./order-duplicate";
import { porQueNoSeProgramaSinMaterial } from "./pendiente-de-material";
import { comoMarcaLaRecogida, hayRecogidaDelCliente, recogeElCliente, sinLasQueRecogenEnTienda } from "./recogida-del-cliente";
import { missingKeys } from "./required";
import type { Delivery, Profile, Stage, UserRole } from "./types";
import { awaitingDriver } from "./utils";

const lee = (r: string) => readFileSync(join(process.cwd(), r), "utf8").replace(/\r\n/g, "\n");
const CTX = { me: { id: "u1", full_name: "Vendedor Prueba", store: "Norte" }, tiendas: [{ name: "Norte", address: "1 Calle Norte" }], tipoCliente: "Customer", tipoIntertienda: "Intertienda" };
const f = (x: Partial<Factura> = {}): Factura => ({ ...facturaVacia(), account: "Cuenta Prueba", contact: "Contacto", delivery_phone: "9560000000", est_pallets: "3", store: "Norte", ...x });
const so = { ...pestanaVacia(), est_pallets: "3", so_num: "SO-1", store: "Sur", pickup_name: "Sur", pickup_address: "2 Calle Sur" };
it("ni 📅 Reprogramar ni «Pedir para hoy»: no hay día de entrega que mover", () => {
  for (const c of ["ReprogramarOrden", "PedirAsignacion"]) expect(lee(`src/components/${c}.tsx`), c).toContain("if (pedido.customer_pickup) return null;");
});
const orden = (x: Partial<Delivery> = {}) => ({ id: "o1", order_no: 1, order_type: "Customer", stage: "approved", customer_pickup: true, created_by: "u1", ...x }) as Delivery;

describe("el desplegable", () => {
  it("los nombres del dueño, en su orden; ventas también ve el nuevo", () => {
    expect(tiposNuevosPara("admin").map((x) => x.texto.en)).toEqual(["Customer Invoice", "Sales Order for Delivery", "Sales Order for Customer Pickup", "For Stock from Store", "Transfer", "Supplier", "Other"]);
    expect(tiposNuevosPara("sales").map((x) => x.valor)).toEqual(["customer_invoice", "customer_sales_order", "customer_pickup", "other"]);
  });
  it("sin la 474 no se ofrece; lo dice la lista, y si está vacía hay que preguntar", () => {
    expect(tiposNuevosPara("admin", false).map((x) => x.valor)).not.toContain("customer_pickup");
    expect(hayRecogidaDelCliente([{ id: "a" }], false)).toBe(false);
    expect(hayRecogidaDelCliente([{ id: "a", customer_pickup: false }], false)).toBe(true);
    expect(hayRecogidaDelCliente([], false)).toBeNull();
    expect(COLUMNAS_OPCIONALES_DE_LA_LISTA).toContain("customer_pickup");
  });
});

describe("el alta", () => {
  it("pide cuenta, contacto, teléfono, pallets, tienda y una SO; nada de la entrega", () => {
    expect(faltanEnLaFactura(facturaVacia(), "customer_pickup")).toEqual(["account", "contact", "delivery_phone", "est_pallets", "store"]);
    expect(todoLoQueFalta("customer_pickup", f(), [so])).toEqual([]);
    expect(todoLoQueFalta("customer_pickup", f(), []).map((x) => x.en)).toEqual(["Add at least one sales order (SO1)"]);
  });
  it("se guarda marcada, con la tienda como recogida y sin nada de la entrega aunque se tecleara con otro tipo", () => {
    const { factura, ventas } = filasAlGuardar("customer_pickup", f({ delivery_address: "9 Calle", delivery_name: "X", delivery_fee: "80", delivery_date: "2027-01-05", tentative_date: "2027-01-05", pin: [26, -98], pin_source: "manual", route_miles: 4, fee_discounted: true }), [so], CTX);
    expect(factura).toMatchObject({ order_type: "Customer", customer_pickup: true, pickup_name: "Norte", pickup_address: "1 Calle Norte", delivery_address: null, delivery_name: null, delivery_fee: null,
      delivery_date: null, delivery_windows: null, tentative_date: null, delivery_lat: null, delivery_lng: null, delivery_pin_source: null, route_miles: null, fee_discounted: false });
    expect(ventas).toHaveLength(1);
    expect(ventas[0]).toMatchObject({ order_type: "Intertienda", delivery_name: "Norte", sales_order_tab: 1 });
    expect("customer_pickup" in ventas[0]).toBe(false);
  });
  it("los demás tipos ni nombran la columna: sin la 474 su alta sigue entrando", () => {
    for (const t of ["customer_invoice", "customer_sales_order"] as const) expect("customer_pickup" in filasAlGuardar(t, f(), [so], CTX).factura).toBe(false);
  });
});

describe("no es una entrega: ni ruta, ni cupo, ni avisos de lo que no lleva", () => {
  const p = orden({ delivery_fee: null, delivery_lat: null, delivery_date: null });
  const normal = { ...p, customer_pickup: false } as Delivery;
  it("Gestor, «sin chofer», «sin fecha», sin pin y sin tarifa", () => {
    expect(sinLasQueRecogenEnTienda([p, normal])).toEqual([normal]);
    const lista = [normal];
    expect(sinLasQueRecogenEnTienda(lista)).toBe(lista);
    expect([awaitingDriver(p), awaitingDriver(normal)]).toEqual([false, true]);
    expect([ordenesSinFecha([p]).length, ordenesSinFecha([normal]).length]).toEqual([0, 1]);
    expect(missingPin([p])).toEqual([]);
    expect(noFeeCharged([p], {})).toEqual([]);
    expect(noFeeCharged([normal], {})).toHaveLength(1);
    expect([pideConfirmarTarifa(p, {}), pideConfirmarTarifa(normal, {})]).toEqual([false, true]);
  });
  it("lo obligatorio al completarla: la factura sí; dirección, fecha, ventana y tarifa no", () => {
    const k = missingKeys(orden({ stage: "draft" }), {});
    expect(k).toContain("invoice_num");
    for (const x of ["delivery_address", "delivery_date", "delivery_windows", "delivery_fee"]) expect(k).not.toContain(x);
    expect(missingKeys(orden({ stage: "draft", customer_pickup: false }), {})).toContain("delivery_address");
  });
  it("ya recogida, con el día de hoy, no gasta cupo", () => {
    const hecha = { id: "a", delivery_date: "2026-12-30", delivery_windows: "todo", store: "Norte", stage: "delivered" as Stage, route_miles: 5 };
    expect(usadoDelDia([{ ...hecha, customer_pickup: true }], "2026-12-30")).toEqual(usadoDelDia([], "2026-12-30"));
    expect(usadoDelDia([hecha], "2026-12-30")).not.toEqual(usadoDelDia([], "2026-12-30"));
    const reglas = reglasDeAprobacion(null), ventana = Object.keys(reglas.cupo)[0];
    const ocupa = (customer_pickup: boolean) => ocupadasPorVentana([{ ...hecha, delivery_windows: ventana, customer_pickup }], reglas)[ventana];
    expect([ocupa(true), ocupa(false)]).toEqual([0, 1]);
  });
  it("no se le pone fecha, chofer ni ruta; quitarlos y una normal pasan", () => {
    expect(porQueNoSeProgramaSinMaterial(p, { delivery_date: "2027-01-05" })?.en).toMatch(/customer picks/);
    expect(porQueNoSeProgramaSinMaterial(p, { assigned_driver: "Chofer Prueba" })).not.toBeNull();
    expect(porQueNoSeProgramaSinMaterial(p, { delivery_date: null })).toBeNull();
    expect(porQueNoSeProgramaSinMaterial(normal, { delivery_date: "2027-01-05" })).toBeNull();
    expect(fechaAlRecoger(orden({ stage: "ready" }), "picked_up", {})).toBeNull();
    expect(alcanceDeEdicion({ rol: "sales", miId: "u1", orden: orden({ stage: "pending" }) })).toBe("nada");
  });
  it("se lee que la recogen; duplicarla la deja igual y sin día", () => {
    expect([tipoQueSeLee(p, {}, "en"), tipoQueSeLee(p, {}, "es"), tipoQueSeLee(normal, {}, "en")]).toEqual(["Customer · Pickup", "Customer · Recoge en tienda", "Customer"]);
    expect(borradorDuplicado(p, "2026-12-30")).toMatchObject({ customer_pickup: true, delivery_date: null });
    expect("customer_pickup" in borradorDuplicado(normal, "2026-12-30")).toBe(false);
  });
  it("deshacerla vacía también el día; en una normal no", () => {
    expect(loQueSeVacia(orden({ stage: "delivered", delivery_date: "2026-12-30" }), "picked_up", undefined, "manager")).toMatchObject({ delivery_date: null });
    expect(loQueSeVacia(orden({ stage: "delivered", delivery_date: "2026-12-30", customer_pickup: false }), "picked_up", undefined, "manager")).not.toHaveProperty("delivery_date");
  });
});

describe("«Customer picked up»", () => {
  const yo = (role: UserRole) => ({ id: "x", role, full_name: "Persona Prueba", permissions: null }) as unknown as Profile;
  const como = (r: UserRole, stage: Stage) => comoMarcaLaRecogida(yo(r), orden({ stage }));
  it("la oficina desde cualquier etapa aprobada; almacén desde Lista con sus dos pasos; ventas y chofer, no", () => {
    for (const r of ["admin", "manager", "accounting"] as const) for (const s of ["approved", "fulfilling", "ready", "picked_up"] as const) expect(como(r, s), r + s).toBe("directo");
    expect((["approved", "fulfilling", "ready", "picked_up"] as const).map((s) => como("warehouse", s))).toEqual([null, null, "con_recogida", "directo"]);
    for (const r of ["sales", "driver"] as const) for (const s of ["approved", "ready", "picked_up"] as const) expect(como(r, s)).toBeNull();
    for (const s of ["pending_material", "pending", "delivered", "canceled"] as const) expect(como("admin", s)).toBeNull();
    expect(comoMarcaLaRecogida(yo("admin"), orden({ customer_pickup: false }))).toBeNull();
    expect(recogeElCliente(null)).toBe(false);
  });
  const ficha = (role: UserRole, x: Partial<Delivery>) => accionesDeLaFicha({
    yo: yo(role), pedido: orden(x), edicion: "nada", etapaDeEnvio: "pending", puedeRecibirla: false, deshaceAqui: false, borraAqui: false, ocupado: false, salidaEn: null, llegadaEn: null, devolucion: { bloqueo: null },
    abierto: { anular: false, rechazar: false, recoger: false, dejar: false, pod: false, motivoDeSalto: false, reentrega: false },
  } as EntradaDeAcciones);
  const ids = (a: ReturnType<typeof ficha>) => [a.principal?.id, ...a.menu.map((m) => m.id)];
  it("sale en la ficha y quita lo del camión; una de reparto sigue como estaba", () => {
    for (const s of ["approved", "ready", "picked_up", "delivered"] as const) {
      const i = ids(ficha("admin", { stage: s }));
      expect(i.includes("cliente_recogio"), s).toBe(s !== "delivered");
      for (const no of ["recoger", "iniciar_viaje", "llegue", "marcar_entregado", "entregar_ya", "reentrega", "iniciar_devolucion", "politica"] as const) expect(i, s).not.toContain(no);
    }
    for (const r of ["admin", "manager", "accounting"] as const) expect(ficha(r, { stage: "approved" }).principal?.id, r).toBe("cliente_recogio");
    expect(ficha("warehouse", { stage: "ready" }).principal).toMatchObject({ id: "cliente_recogio", texto: { en: "✓ Customer picked up", es: "✓ El cliente la recogió" } });
    expect(ids(ficha("admin", { stage: "ready", customer_pickup: false }))).toEqual(expect.arrayContaining(["recoger", "entregar_ya"]));
    expect(ids(ficha("admin", { stage: "ready", customer_pickup: false }))).not.toContain("cliente_recogio");
  });
});

// La 474 de verdad en un Postgres en memoria, junto a la 473 (que es la que pone el día).
const ADMIN = "aaaaaaaa-0000-4000-8000-000000000001", OFICINA = "aaaaaaaa-0000-4000-8000-000000000002", ALMACEN = "aaaaaaaa-0000-4000-8000-000000000003";
const HOY = hoyCentral(), MANANA = sumaDias(HOY, 1);
describe("la migración 474", () => {
  const sql = lee("supabase/migrations/474_recoge_el_cliente.sql");
  let db: PGlite, n = 0;
  beforeAll(async () => {
    db = new PGlite();
    await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
      create schema auth; create schema clockin;
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
      create table public.schema_migrations (name text primary key, checksum text);
      create table public.profiles (id uuid primary key, full_name text, role text);
      create function public.current_user_role() returns text language sql stable security definer as $$ select role from public.profiles where id = auth.uid() $$;
      insert into public.profiles values ('${ADMIN}', 'Ana Prueba', 'admin'), ('${OFICINA}', 'Gema Prueba', 'manager'), ('${ALMACEN}', 'Alma Prueba', 'warehouse');
      create table public.deliveries (id uuid primary key default gen_random_uuid(), order_no bigint, order_code text, order_suffix text, stage text, assigned_driver text, route_seq int, pickup_seq numeric, load_no int,
        actual_pallets numeric, est_pallets numeric, store text, pickup_name text, delivery_lat float8, delivery_lng float8, delivery_address text, delivery_windows text, delivery_date date,
        delivery_duration text, pickup_duration text, pod_delivered_at timestamptz, pickup_gps_at timestamptz, relay_step int, plan_rank int, route_miles numeric, is_training boolean not null default false);
      create table public.order_events (id serial, delivery_id uuid, kind text, note text, created_by uuid);
      create table public.settings (id int primary key, stores jsonb); insert into public.settings values (1, '[]');
      create table public.delivery_closed_days (day date primary key, reason text);
      create table public.driver_day_capacity (driver_id uuid, max_orders int, max_miles numeric);
      create table public.delivery_driver_day (day date, driver_id uuid, works boolean);
      create table clockin.time_off_requests (employee_id uuid, status text, type text, start_date date, end_date date, reviewed_by uuid);
      create function public.choferes_del_dia(date) returns setof uuid language sql stable as $$ select '${ADMIN}'::uuid $$;
      create function public.condado_del_chofer(uuid) returns text language sql stable as $$ select null::text $$;
      create function public.condado_de_orden(text, text) returns text language sql stable as $$ select null::text $$;
      create function public.has_deliveries_access() returns boolean language sql stable as $$ select true $$;
      create function public.ciudad_de_la_direccion(text) returns text language sql stable as $$ select null::text $$;`);
    await db.exec(lee("supabase/migrations/302_relevo_fechas.sql"));
    await db.exec(lee("supabase/migrations/219_entregada_en_otra_fecha.sql"));
    await db.exec(lee("supabase/migrations/222_entregada_se_queda_en_su_dia.sql"));
    await db.exec("revoke execute on function public.entregada_fija_fecha() from public, anon");
    await db.exec(lee("supabase/migrations/473_entregada_en_su_dia_programado.sql"));
    await db.query("insert into public.deliveries (order_no, stage) values (999, 'approved')"); // ya existía
    await db.exec(sql); await db.exec(sql); // dos veces: idempotente
  }, 60_000);
  afterAll(async () => { await db?.close(); });
  const soy = (uid: string | null) => db.query("select set_config('test.uid', $1, false)", [uid ?? ""]);
  const nueva = async (stage: string, recoge = true, dia: string | null = null) => (await db.query<{ id: string }>(
    "insert into public.deliveries (order_no, stage, customer_pickup, delivery_date, route_miles) values ($1, $2, $3, $4, 5) returning id", [++n, stage, recoge, dia])).rows[0].id;
  const pon = (id: string, set: string) => db.query(`update public.deliveries set ${set} where id = $1`, [id]);
  const fila = async (id: string) => (await db.query<{ stage: string; dia: string | null }>("select stage, delivery_date::text as dia from public.deliveries where id = $1", [id])).rows[0];
  const cupo = async () => Number((await db.query<{ u: number }>("select usado_ordenes as u from public.cupo_de_dias_calc($1, $1)", [HOY])).rows[0].u);
  const enRuta = async () => (await db.query<{ id: string }>("select id from public.rutas_del_dia($1)", [HOY])).rows.map((r) => r.id);

  it("se registra una vez, y las que ya existían no cambian", async () => {
    expect((await db.query("select 1 from public.schema_migrations where name = '474_recoge_el_cliente.sql'")).rows).toHaveLength(1);
    expect((await db.query<{ c: boolean }>("select customer_pickup as c from public.deliveries where order_no = 999")).rows[0].c).toBe(false);
  });
  it("sin día ni chofer ni ruta, tampoco para el admin; la normal, sí", async () => {
    await soy(ADMIN);
    const id = await nueva("approved");
    await expect(pon(id, `delivery_date = '${MANANA}'`)).rejects.toThrow(/PICKUP_NO_DATE/);
    await expect(pon(id, "assigned_driver = 'Diego Prueba'")).rejects.toThrow(/PICKUP_NO_ROUTE/);
    await expect(pon(id, "plan_rank = 1")).rejects.toThrow(/PICKUP_NO_ROUTE/);
    await expect(nueva("draft", true, MANANA)).rejects.toThrow(/PICKUP_NO_DATE/);
    const otra = await nueva("approved", false);
    await pon(otra, `delivery_date = '${MANANA}', assigned_driver = 'Diego Prueba', plan_rank = 1`);
    expect((await fila(otra)).dia).toBe(MANANA);
  });
  it("la marca se decide en borrador; después, solo un admin", async () => {
    await soy(OFICINA);
    const id = await nueva("draft", false);
    await pon(id, "customer_pickup = true");
    await pon(id, "stage = 'approved'");
    await expect(pon(id, "customer_pickup = false")).rejects.toThrow(/PICKUP_FIXED/);
    await soy(ADMIN);
    await pon(id, "customer_pickup = false");
  });
  it("la marca la oficina: queda entregada HOY, no gasta cupo ni sale en la ruta del día; deshecha, sin día, y otra vez HOY", async () => {
    await soy(OFICINA);
    const antes = await cupo();
    const id = await nueva("approved");
    // Igual que `setStage`: la etapa y, después, `dejaEnSuDia`.
    const marca = async () => {
      await pon(id, "stage = 'delivered'");
      return dejaEnSuDia({
        leeDia: async () => ({ data: { delivery_date: (await fila(id)).dia }, error: null }),
        ponDia: (dia) => db.query("update public.deliveries set delivery_date = $2 where id = $1 returning id", [id, dia]).then((r) => ({ data: r.rows, error: null }), (error) => ({ data: null, error })),
      }, diaAlMarcarEntregada(null, HOY), true);
    };
    await marca();
    expect(await fila(id)).toEqual({ stage: "delivered", dia: HOY });
    expect(await cupo()).toBe(antes);
    expect(await enRuta()).not.toContain(id);
    await pon(id, "stage = 'picked_up'");
    expect(await fila(id)).toEqual({ stage: "picked_up", dia: null });
    await marca();
    expect(await fila(id)).toEqual({ stage: "delivered", dia: HOY });
  });
  it("almacén, con sus dos pasos: también HOY", async () => {
    await soy(ALMACEN);
    const id = await nueva("ready");
    await pon(id, "stage = 'picked_up'");
    expect((await fila(id)).dia).toBeNull();
    await pon(id, `stage = 'delivered', pod_delivered_at = now()`);
    expect(await fila(id)).toEqual({ stage: "delivered", dia: HOY });
  });
  it("una entrega normal de hoy sigue contando y saliendo en la ruta", async () => {
    const antes = await cupo();
    const id = await nueva("approved", false, HOY);
    expect(await cupo()).toBe(antes + 1);
    expect(await enRuta()).toContain(id);
  });
});
