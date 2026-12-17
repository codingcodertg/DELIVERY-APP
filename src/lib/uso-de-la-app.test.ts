import { describe, expect, it } from "vitest";
import { juicioDeLaOrden, METROS_EN_TIEMPO_REAL, MINUTOS_EN_TIEMPO_REAL, usoDeLaApp, type GpsDeParadas } from "@/lib/uso-de-la-app";
import { MINUTOS_DE_MARCA_TARDIA, type MarcaContraGps } from "@/lib/marca-contra-gps";
import { demoDeliveries, demoEvents, demoSettings, DEMO_USERS } from "@/lib/demo-data";
import type { Delivery } from "@/lib/types";
import type { EventoDeMarca } from "@/lib/marcado-por";

const personas = [{ id: "u-drv", full_name: "Diego Driver" }, { id: "u-log", full_name: "Laura Logistics" }];
const orden = (over: Partial<Delivery>): Delivery => ({
  id: "o1", stage: "delivered", assigned_driver: "Diego Driver", delivery_date: "2026-12-01", is_training: false,
  pod_delivered_at: "2026-12-01T16:00:00Z", pickup_gps_at: "2026-12-01T15:00:00Z", created_at: "2026-11-30T10:00:00Z", ...over,
} as Delivery);
let n = 0;
const ev = (kind: string, por: string | null, at: string, delivery_id = "o1"): EventoDeMarca => ({ id: `e${++n}`, delivery_id, kind, created_by: por, created_at: at });
const gps = (m: Partial<MarcaContraGps>, noParo: string[] = []): GpsDeParadas => ({
  marcas: new Map([["o1", [{ clave: "k", ordenId: "o1", tipo: "D", lugar: "x", llegada: 0, salida: 0, toque: 0, fuente: "camion", retrasoMin: 0, tardia: false, salidaSinVer: false, ...m } as MarcaContraGps]]]),
  noParo: new Set(noParo),
});

describe("uso de la app", () => {
  it("un solo umbral: el de las marcas tardías", () => {
    expect(MINUTOS_EN_TIEMPO_REAL).toBe(MINUTOS_DE_MARCA_TARDIA);
    expect(MINUTOS_EN_TIEMPO_REAL).toBe(15);
  });
  it("por él / por otro / sin dato", () => {
    expect(juicioDeLaOrden(orden({}), [ev("delivered", "u-drv", "2026-12-01T16:00:00Z")], personas).tipo).toBe("por_el");
    expect(juicioDeLaOrden(orden({}), [ev("delivered", "u-log", "2026-12-01T16:00:00Z")], personas).tipo).toBe("por_otro");
    expect(juicioDeLaOrden(orden({}), [ev("delivered", null, "2026-12-01T16:00:00Z")], personas).tipo).toBe("sin_dato");
    expect(juicioDeLaOrden(orden({}), [], personas).tipo).toBe("sin_dato");
    // Recogió él y entregó otro: SÍ usó la app (recogido o entregado).
    expect(juicioDeLaOrden(orden({}), [ev("picked_up", "u-drv", "2026-12-01T15:00:00Z"), ev("delivered", "u-log", "2026-12-01T16:00:00Z")], personas).tipo).toBe("por_el");
  });
  it("tiempo real por GPS: 15 min sí, 16 no", () => {
    const evs = [ev("delivered", "u-drv", "2026-12-01T16:00:00Z")];
    expect(juicioDeLaOrden(orden({}), evs, personas, gps({ retrasoMin: 15 }))).toMatchObject({ enTiempoReal: true, como: "gps" });
    expect(juicioDeLaOrden(orden({}), evs, personas, gps({ retrasoMin: 16, tardia: true }))).toMatchObject({ enTiempoReal: false, como: "gps", motivo: "tarde" });
  });
  it("GPS que dice que no paró ahí: no vale el «Llegué»", () => {
    const evs = [ev("arrived_delivery", "u-drv", "2026-12-01T15:58:00Z"), ev("delivered", "u-drv", "2026-12-01T16:00:00Z")];
    const g: GpsDeParadas = { marcas: new Map(), noParo: new Set(["o1|D"]) };
    expect(juicioDeLaOrden(orden({}), evs, personas, g)).toMatchObject({ enTiempoReal: false, motivo: "gps_no_paro" });
  });
  it("sin GPS: el «Llegué» del chofer, último antes del toque y sin deshacer", () => {
    const ok = [ev("arrived_delivery", "u-drv", "2026-12-01T15:46:00Z"), ev("delivered", "u-drv", "2026-12-01T16:00:00Z")];
    expect(juicioDeLaOrden(orden({}), ok, personas)).toMatchObject({ enTiempoReal: true, como: "llegue", minutos: 14 });
    const tarde = [ev("arrived_delivery", "u-drv", "2026-12-01T15:40:00Z"), ev("delivered", "u-drv", "2026-12-01T16:00:00Z")];
    expect(juicioDeLaOrden(orden({}), tarde, personas)).toMatchObject({ enTiempoReal: false, motivo: "tarde", minutos: 20 });
    const deshecho = [ev("arrived_delivery", "u-drv", "2026-12-01T15:55:00Z"), ev("arrived_delivery_undone", "u-drv", "2026-12-01T15:56:00Z"), ev("delivered", "u-drv", "2026-12-01T16:00:00Z")];
    expect(juicioDeLaOrden(orden({}), deshecho, personas)).toMatchObject({ enTiempoReal: false, motivo: "sin_verificar" });
    // El «Llegué» de otra persona no cuenta.
    const ajeno = [ev("arrived_delivery", "u-log", "2026-12-01T15:55:00Z"), ev("delivered", "u-drv", "2026-12-01T16:00:00Z")];
    expect(juicioDeLaOrden(orden({}), ajeno, personas)).toMatchObject({ motivo: "sin_verificar" });
  });
  it("la hora del toque es la de la orden (sin señal, el evento se escribe después)", () => {
    // Evento escrito 2 h tarde por la cola sin señal; pod_delivered_at = la hora real del toque.
    const evs = [ev("arrived_delivery", "u-drv", "2026-12-01T15:50:00Z"), ev("delivered", "u-drv", "2026-12-01T18:00:00Z")];
    expect(juicioDeLaOrden(orden({}), evs, personas)).toMatchObject({ enTiempoReal: true, minutos: 10 });
  });
  it("un evento repetido o una nota con el mismo kind no es una marca: solo el que cambió la etapa", () => {
    const evs = [ev("delivered", "u-log", "2026-12-01T16:00:00Z"), ev("delivered", "u-drv", "2026-12-01T16:05:00Z")];
    expect(juicioDeLaOrden(orden({}), evs, personas).tipo).toBe("por_otro");
  });
  it("FORJA: «ready» falso + «delivered» del chofer no suma a su uso de la app", () => {
    const evs = [ev("delivered", "u-log", "2026-12-01T16:00:00Z"), ev("ready", "u-drv", "2026-12-01T18:00:00Z"), ev("delivered", "u-drv", "2026-12-01T18:01:00Z")];
    expect(juicioDeLaOrden(orden({}), evs, personas).tipo).toBe("por_otro");
  });
  it("la 398: toda etapa, etapa real y sin repetir; las funciones DEFINER pasan; Agregar material escribe una nota", () => {
    const fs = require("node:fs") as typeof import("node:fs");
    const sql = fs.readFileSync("supabase/migrations/398_order_events_sello_del_servidor.sql", "utf8");
    expect(sql).toContain("if current_user <> 'authenticated' then");
    expect(sql).toContain("NEW.created_at := now();");
    expect(sql).toContain("if etapa is distinct from NEW.kind then");
    expect(sql).toContain("if previo = NEW.kind then");
    for (const k of ["draft", "pending_material", "pending", "rejected", "approved", "fulfilling", "ready", "picked_up", "delivered", "canceled"]) expect(sql).toContain(`'${k}'`);
    expect(sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n")).not.toMatch(/alter (role|database)/i);
    const dp = fs.readFileSync("src/lib/data-provider.tsx", "utf8");
    expect(dp).not.toContain('logEvent(id, antes?.stage ?? "edited", nota)');
  });
  it("una hora de toque posterior al evento no se cree", () => {
    const evs = [ev("arrived_delivery", "u-drv", "2026-12-01T15:00:00Z"), ev("delivered", "u-drv", "2026-12-01T15:10:00Z")];
    expect(juicioDeLaOrden(orden({ pod_delivered_at: "2026-12-01T18:00:00Z" }), evs, personas)).toMatchObject({ enTiempoReal: true, minutos: 10 });
  });
  it("las cuentas por chofer, con el periodo y las que no cuentan", () => {
    const ordenes = [
      orden({ id: "a" }), orden({ id: "b" }), orden({ id: "c" }),
      orden({ id: "fuera", delivery_date: "2026-11-01" }), orden({ id: "anulada", stage: "canceled" }),
      orden({ id: "practica", is_training: true }), orden({ id: "pendiente", stage: "approved" }),
    ];
    const eventos = [
      ev("arrived_delivery", "u-drv", "2026-12-01T15:55:00Z", "a"), ev("delivered", "u-drv", "2026-12-01T16:00:00Z", "a"),
      ev("delivered", "u-drv", "2026-12-01T16:00:00Z", "b"),
      ev("delivered", "u-log", "2026-12-01T16:00:00Z", "c"),
    ];
    const f = usoDeLaApp({ ordenes, eventos, personas, desde: "2026-12-01", hasta: "2026-12-07" }).get("Diego Driver")!;
    expect(f).toMatchObject({ asignadas: 3, porEl: 2, porOtro: 1, sinDato: 0, enTiempoReal: 1, porLlegue: 1, sinVerificar: 1, usoPct: 67, precisionPct: 50 });
  });
  it("el demo trae los casos (rojo, tarde, tiempo real, sin verificar)", () => {
    const ordenes = demoDeliveries(demoSettings());
    const eventos = demoEvents(ordenes);
    const u = usoDeLaApp({ ordenes, eventos, personas: DEMO_USERS, desde: "2000-01-01", hasta: "2100-01-01" });
    expect(u.get("Diego Driver")).toMatchObject({ porEl: 1, enTiempoReal: 1 });
    expect(u.get("Miguel A.")).toMatchObject({ porOtro: 1, porEl: 1, sinVerificar: 1 });
    expect(u.get("Fleet Truck 3")).toMatchObject({ porEl: 1, tarde: 1 });
  });
});

describe("uso de la app: a qué perfil va cada fila (revisión de seguridad)", () => {
  it("lleva el id del único perfil con ese nombre", () => {
    const r = usoDeLaApp({ ordenes: [orden({})], eventos: [ev("delivered", "u-drv", "2026-12-01T16:00:00Z")], personas, desde: "2026-12-01", hasta: "2026-12-07" });
    expect([...r.values()][0].choferId).toBe("u-drv");
  });
  it("si dos perfiles se llaman igual (normalizado), la fila no se liga a nadie", () => {
    const dobles = [...personas, { id: "u-drv2", full_name: "  diego   DRIVER " }];
    const r = usoDeLaApp({ ordenes: [orden({})], eventos: [ev("delivered", "u-drv", "2026-12-01T16:00:00Z")], personas: dobles, desde: "2026-12-01", hasta: "2026-12-07" });
    expect([...r.values()][0].choferId).toBeNull();
  });
  it("2026-12-14: un toque a más de 500 m de la parada no es tiempo real, diga lo que diga la hora", () => {
    expect(METROS_EN_TIEMPO_REAL).toBe(500);
    const evs = [ev("delivered", "u-drv", "2026-12-01T16:00:00Z")];
    const con = (metros: number | null): GpsDeParadas => ({ ...gps({ retrasoMin: 0 }), toques: new Map([["o1|D", { enLaParada: metros == null ? null : metros <= 300, metros }]]) });
    expect(juicioDeLaOrden(orden({}), evs, personas, con(480))).toMatchObject({ enTiempoReal: true, lejos: false });
    expect(juicioDeLaOrden(orden({}), evs, personas, con(17032))).toMatchObject({ enTiempoReal: false, motivo: "lejos", lejos: true });
    expect(juicioDeLaOrden(orden({}), evs, personas, con(null))).toMatchObject({ enTiempoReal: true });
    // Tampoco el «Llegué»: un toque a 27 km no se salva con él.
    const conLlegue = [ev("arrived_delivery", "u-drv", "2026-12-01T15:58:00Z"), ev("delivered", "u-drv", "2026-12-01T16:00:00Z")];
    const g: GpsDeParadas = { marcas: new Map(), noParo: new Set(), toques: new Map([["o1|D", { enLaParada: false, metros: 26903 }]]) };
    expect(juicioDeLaOrden(orden({}), conLlegue, personas, g)).toMatchObject({ enTiempoReal: false, motivo: "lejos" });
  });
  it("se juzgan recogida Y entrega; una recogida marcada lejos tumba la PRECISIÓN (16-dic: Uso sí la cuenta, la marcó él)", () => {
    const evs = [ev("picked_up", "u-drv", "2026-12-01T15:00:00Z"), ev("delivered", "u-drv", "2026-12-01T16:00:00Z")];
    const g: GpsDeParadas = { ...gps({ retrasoMin: 0 }), toques: new Map([["o1|P", { enLaParada: false, metros: 9965 }], ["o1|D", { enLaParada: true, metros: 20 }]]) };
    expect(juicioDeLaOrden(orden({}), evs, personas, g)).toMatchObject({ enTiempoReal: false, motivo: "lejos", lejos: true });
    const u = usoDeLaApp({ ordenes: [orden({})], eventos: evs, personas, desde: "2026-12-01", hasta: "2026-12-01", gps: g }).get("Diego Driver")!;
    expect(u).toMatchObject({ asignadas: 1, porEl: 1, lejos: 1, usoPct: 100, precisionPct: 0, tarde: 0 });
  });
  it("16-dic: el numerador de Uso es el denominador de Precisión (caso Ernesto: todo al final del día → 100 % / 0 %)", () => {
    const ords = [orden({ id: "o1" }), orden({ id: "o2" })];
    const evs = [ev("delivered", "u-drv", "2026-12-01T23:00:00Z", "o1"), ev("delivered", "u-drv", "2026-12-01T23:01:00Z", "o2")];
    const g: GpsDeParadas = { marcas: new Map(), noParo: new Set(), toques: new Map([["o1|D", { enLaParada: false, metros: 12000 }], ["o2|D", { enLaParada: false, metros: 12000 }]]) };
    const u = usoDeLaApp({ ordenes: ords, eventos: evs, personas, desde: "2026-12-01", hasta: "2026-12-01", gps: g }).get("Diego Driver")!;
    expect(u).toMatchObject({ asignadas: 2, porEl: 2, enTiempoReal: 0, usoPct: 100, precisionPct: 0 });
  });
  it("16-dic: día libre aprobado — las órdenes que no marcó él no cuentan; las suyas sí", () => {
    const o1 = orden({ id: "o1" }), o2 = orden({ id: "o2" }), o3 = orden({ id: "o3", delivery_date: "2026-12-02" });
    const eventos = [ev("delivered", "u-drv", "2026-12-01T16:00:00Z", "o1"), ev("delivered", "u-log", "2026-12-01T16:00:00Z", "o2"), ev("delivered", "u-log", "2026-12-02T16:00:00Z", "o3")];
    const sin = usoDeLaApp({ ordenes: [o1, o2, o3], eventos, personas, desde: "2026-12-01", hasta: "2026-12-02" }).get("Diego Driver")!;
    expect(sin).toMatchObject({ asignadas: 3, porEl: 1, porOtro: 2, enDiaLibre: 0 });
    const con = usoDeLaApp({ ordenes: [o1, o2, o3], eventos, personas, desde: "2026-12-01", hasta: "2026-12-02", diaLibre: (c, f) => c === "u-drv" && f === "2026-12-01" }).get("Diego Driver")!;
    expect(con).toMatchObject({ asignadas: 2, porEl: 1, porOtro: 1, enDiaLibre: 1, usoPct: 50 });
    // Indexado por id: el nombre ya no sirve de llave.
    const porNombre = usoDeLaApp({ ordenes: [o1, o2, o3], eventos, personas, desde: "2026-12-01", hasta: "2026-12-02", diaLibre: (c) => c === "Diego Driver" }).get("Diego Driver")!;
    expect(porNombre.enDiaLibre).toBe(0);
    // Sin perfil único del chofer: falla cerrado, nunca se llama con null.
    let llamadas = 0;
    const sinPerfil = usoDeLaApp({ ordenes: [o1, o2, o3], eventos, personas: [], desde: "2026-12-01", hasta: "2026-12-02", diaLibre: () => { llamadas++; return true; } }).get("Diego Driver")!;
    expect(sinPerfil.enDiaLibre).toBe(0);
    expect(llamadas).toBe(0);
  });
  it("«Dirección incorrecta» reportada por él: sale de asignadas y se cuenta aparte", () => {
    const o1 = orden({ id: "o1" }), o2 = orden({ id: "o2" });
    const eventos = [ev("delivered", "u-drv", "2026-12-01T16:00:00Z", "o1"), ev("wrong_address", "u-drv", "2026-12-01T15:30:00Z", "o2")];
    const u = usoDeLaApp({ ordenes: [o1, o2], eventos, personas, desde: "2026-12-01", hasta: "2026-12-01" }).get("Diego Driver")!;
    expect(u).toMatchObject({ asignadas: 1, porEl: 1, direccionMala: 1, usoPct: 100 });
    // Reportada por otra persona: no lo saca.
    const otro = usoDeLaApp({ ordenes: [o1, o2], eventos: [eventos[0], ev("wrong_address", "u-log", "2026-12-01T15:30:00Z", "o2")], personas, desde: "2026-12-01", hasta: "2026-12-01" }).get("Diego Driver")!;
    expect(otro).toMatchObject({ asignadas: 2, direccionMala: 0 });
    // Chofer sin perfil único: falla cerrado, la orden cuenta normal.
    const sinPerfil = usoDeLaApp({ ordenes: [o1, o2], eventos, personas: [], desde: "2026-12-01", hasta: "2026-12-01" }).get("Diego Driver")!;
    expect(sinPerfil).toMatchObject({ asignadas: 2, direccionMala: 0 });
  });
});
