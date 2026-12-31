import { describe, expect, it } from "vitest";
import { NOMBRE_476, lee476 } from "./pruebas/base-de-reportes";
import type { OrdenBreve } from "./registros-fuente";
import {
  TIPOS_DE_REPORTE, contesta, datosDelReporte, empiezaElDia, etiquetaDeReporte, leeAccionDeReporte, leeConsulta, leeLigar, leeReporte, loQueFalta, ordenExacta, pareceReporte, personasQue, sugiereTipo,
  type PersonaReportable, type RenglonDeReporte,
} from "./reportes";

// Personas y números inventados.
const persona = (id: string, nombre: string, tienda: string | null = null): PersonaReportable => ({ id, nombre, tienda, puesto: null });
const GENTE = [
  persona("f", "Filomena Inventada"), persona("m", "Medardo Supuesto"), persona("a1", "Ana Prueba", "Tienda Norte"), persona("a2", "Ana Prueba", "Tienda Sur"),
  persona("j", "Inés Úrsula Muestra"), persona("n", "Anabel Ficticia"),
];
const lee = (s: string) => leeReporte(s, GENTE);
const PASO = "failed to enter the order into the app";

describe("leer un reporte", () => {
  it.each([
    ["report ZZ101, Filomena, Medardo, " + PASO, { orden: "ZZ101", pendiente: false, personas: ["Filomena", "Medardo"], texto: PASO }],
    ["report pending order number, Filomena, " + PASO, { orden: null, pendiente: true, personas: ["Filomena"], texto: PASO }],
    ["Report  ORder zz101,filomena,medardo," + PASO, { orden: "ZZ101", personas: ["filomena", "medardo"], texto: PASO }],
    ["REPORTE: orden #ZZ101, Filomena y Medardo, no metieron la orden", { orden: "ZZ101", personas: ["Filomena", "Medardo"], texto: "no metieron la orden" }],
    ["reportar pendiente, ines ursula, no capturó la orden", { orden: null, pendiente: true, personas: ["ines ursula"], texto: "no capturó la orden" }],
    ["report #990102, Filomena and Medardo, wrong address, delivered twice", { orden: "990102", personas: ["Filomena", "Medardo"], texto: "wrong address, delivered twice" }],
    ["report invoice 990102, Filomena, late", { orden: "990102", personas: ["Filomena"], texto: "late" }],
    ["report PO 7001, Filomena, late", { orden: "7001", personas: ["Filomena"] }],
    ["report ZZ101 Filomena failed to enter the order, and left", { orden: "ZZ101", personas: ["Filomena"], texto: "failed to enter the order, and left" }],
    ["report ZZ101 Filomena and Medardo failed to enter the order and left", { personas: ["Filomena", "Medardo"], texto: "failed to enter the order and left" }],
    ["report Filomena, ZZ101, " + PASO, { orden: "ZZ101", personas: ["Filomena"], texto: PASO }],
    ["report Filomena, " + PASO + ", ZZ101", { orden: "ZZ101", personas: ["Filomena"], texto: PASO }],
    ["reporte\norden ZZ101\nFilomena\nno capturó la orden", { orden: "ZZ101", personas: ["Filomena"], texto: "no capturó la orden" }],
    ["report order pending, Filomena, " + PASO, { orden: null, pendiente: true, personas: ["Filomena"] }],
    ["reporte sin número de orden, Filomena, llegó tarde", { orden: null, pendiente: true, personas: ["Filomena"], texto: "llegó tarde" }],
    ["reporte número de orden pendiente, Filomena, llegó tarde", { orden: null, pendiente: true, personas: ["Filomena"] }],
    ["report ZZ101, @Ana Prueba, late", { personas: ["Ana Prueba"] }],
    ["report ZZ101, Filomena, filomena, late", { personas: ["Filomena"], texto: "late" }],
    ["report ZZ101, Filomena", { orden: "ZZ101", personas: ["Filomena"], texto: "" }],
    ["report ZZ101-B, Filomena, late", { orden: "ZZ101-B" }],
  ])("%s", (s, esperado) => { expect(lee(s)).toMatchObject(esperado); });
  it.each([
    ["report ZZ101, Zenobia, " + PASO, ["Zenobia"], PASO],
    ["report ZZ101, Zenobia, Filomena, " + PASO, ["Zenobia", "Filomena"], PASO],
    ["report ZZ101, Filomena, Zenobia, " + PASO, ["Filomena", "Zenobia"], PASO],
    ["report ZZ101, Filomena, zenobia, " + PASO, ["Filomena", "zenobia"], PASO],
    ["report ZZ101, Filomena, wrong address, " + PASO, ["Filomena"], "wrong address, " + PASO],
  ])("un nombre que no es de nadie se queda como nombre, para decirlo: %s", (s, personas, texto) => { expect(lee(s)).toMatchObject({ personas, texto }); });
  it.each(["hola", "reports Filomena", "reportes pendientes", "reported ZZ101", "report", "Report is ready", "I will report ZZ101, Filomena, late"])("no es un reporte: %s", (s) => { expect(lee(s)).toBeNull(); });
  it("lo que empieza como un reporte y no se entiende se distingue de un mensaje cualquiera", () => {
    expect(["report", "Reporte: hola", "reports Ana", "hola"].map(pareceReporte)).toEqual([true, true, false, false]);
  });
});

describe("la persona y la orden no se adivinan", () => {
  it("nombre entero, palabras enteras, y después comienzos de tres letras o más", () => {
    const ids = (s: string) => personasQue(s, GENTE).map((p) => p.id);
    expect(ids("ana prueba")).toEqual(["a1", "a2"]);
    expect(ids("ANA")).toEqual(["a1", "a2"]);            // no «Anabel»
    expect(ids("anab")).toEqual(["n"]);
    expect(ids("ines muestra")).toEqual(["j"]);
    expect(ids("fr")).toEqual([]);
    expect(ids("  ")).toEqual([]);
  });
  const orden = (id: string, numero: string, codigo: string | null = null): OrdenBreve => ({ id, numero, codigo, cliente: null, etapa: "approved", dia: null, anulada: false });
  it("la orden, solo si se llama exactamente así y es una", () => {
    expect(ordenExacta("ZZ101", [orden("1", "#ZZ1011"), orden("2", "55", "#zz101")])?.id).toBe("2");
    expect(ordenExacta("7001", [orden("1", "PO 7001")])?.id).toBe("1");
    expect(ordenExacta("ZZ10", [orden("1", "#ZZ101")])).toBeNull();
    expect(ordenExacta("55", [orden("1", "55"), orden("2", "55")])).toBeNull();
  });
  it("la tarjeta: id solo si es de una persona; lo no encontrado queda escrito y no deja guardar", () => {
    const d = datosDelReporte(lee("report ZZ999, Filomena, Ana, Zenobia, late")!, GENTE, null);
    expect(d).toEqual({ tipo: "other", texto: "late", pendiente: false, orden_id: null, orden_texto: "ZZ999", personas: [{ escrito: "Filomena", id: "f" }, { escrito: "Ana", id: null }, { escrito: "Zenobia", id: null }] });
    expect(loQueFalta(d)).toEqual(["orden", "elegir"]);
    expect(loQueFalta({ texto: " ", pendiente: true, orden_id: null, personas: [] })).toEqual(["personas", "texto"]);
    expect(loQueFalta({ texto: "x", pendiente: true, orden_id: null, personas: [{ id: "f" }] })).toEqual([]);
  });
  it("la misma persona con dos nombres va una vez", () => {
    expect(datosDelReporte(lee("report ZZ101, Filomena, Filomena Inventada, late")!, GENTE, null).personas).toHaveLength(1);
  });
});

describe("el tipo sugerido", () => {
  it.each([
    [PASO, "order_not_entered"], ["did not enter the order", "order_not_entered"], ["no metió la orden", "order_not_entered"], ["se le olvidó capturar la orden", "order_not_entered"], ["never put it in the app", "order_not_entered"],
    ["entered the order late", "entered_late"], ["capturó la orden muy tarde", "entered_late"], ["duplicated the order", "duplicate_order"], ["la metió dos veces", "duplicate_order"],
    ["wrong address", "wrong_address"], ["failed to enter the correct order, wrong address", "wrong_address"], ["puso mal la dirección", "wrong_address"], ["el teléfono está equivocado", "wrong_phone"], ["cantidad equivocada", "wrong_material"],
    ["missing information", "missing_information"], ["falta la dirección", "missing_information"], ["cambió la fecha a última hora", "last_minute_change"], ["didn't reschedule", "not_rescheduling"],
    ["customer canceled", "cancellation"], ["mala entrega", "bad_delivery"], ["was rude to the customer", "other"], ["", "other"],
  ])("%s → %s", (s, tipo) => { expect(sugiereTipo(s)).toBe(tipo); });
  it("la lista es la misma que la de la base, con nombre en los dos idiomas", () => {
    const sql = lee476(), check = /tipo\s+text not null check \(tipo in \(([^)]*)\)\)/.exec(sql);
    expect(check, NOMBRE_476).not.toBeNull();
    expect([...check![1].matchAll(/'(\w+)'/g)].map((x) => x[1]).sort()).toEqual(TIPOS_DE_REPORTE.map((x) => x.id).sort());
    for (const x of TIPOS_DE_REPORTE) expect(etiquetaDeReporte(x.id, "en")).not.toBe(etiquetaDeReporte(x.id, "es"));
  });
});

it("ligar: solo «orden» y su número, sin nada más", () => {
  expect(["order ZZ812", "Orden #zz812", "order number 990102", "la orden ZZ812"].map(leeLigar)).toEqual(["ZZ812", "ZZ812", "990102", "ZZ812"]);
  expect(["ZZ812", "order ZZ812 is late", "order", "¿qué orden 5?"].map(leeLigar)).toEqual([null, null, null, null]);
});

describe("las consultas", () => {
  const HOY = "2026-12-31";
  it.each([
    ["reports Filomena this month", { es: "lista", nombre: "Filomena", periodo: { es: "mes", desde: "2026-12-01", hasta: HOY } }],
    ["reportes de Filomena este mes", { es: "lista", nombre: "Filomena", periodo: { es: "mes" } }],
    ["Reportes de Inés Úrsula el mes pasado?", { nombre: "Inés Úrsula", periodo: { es: "mes-pasado", desde: "2026-11-01", hasta: "2026-11-30" } }],
    ["reports this week", { nombre: null, periodo: { es: "semana", desde: "2026-12-28" } }],
    ["reports for Ana last week", { nombre: "Ana", periodo: { desde: "2026-12-21", hasta: "2026-12-27" } }],
    ["reportes de Ana los últimos 7 días", { nombre: "Ana", periodo: { es: "dias", n: 7, desde: "2026-12-25" } }],
    ["reportes de Ana este año", { nombre: "Ana", periodo: { desde: "2026-01-01" } }],
    ["reports Filomena", { nombre: "Filomena", periodo: { es: "dias", n: 90 } }],
    ["reports today", { nombre: null, periodo: { es: "hoy", desde: HOY, hasta: HOY } }],
    ["reports pending", { es: "pendientes", nombre: null }], ["reportes pendientes de Ana", { es: "pendientes", nombre: "Ana" }], ["reportes sin orden", { es: "pendientes", nombre: null }],
    ["reports", { es: "lista", nombre: null }],
  ])("%s", (s, esperado) => { expect(leeConsulta(s, HOY)).toMatchObject(esperado); });
  it.each(["report ZZ101", "mis reportes", "reportes\nde Ana", "reported"])("no lo es: %s", (s) => { expect(leeConsulta(s, HOY)).toBeNull(); });
  it("el día empieza a la medianoche de Texas, en invierno y en verano", () => {
    expect([empiezaElDia("2026-12-31"), empiezaElDia("2026-07-01")]).toEqual(["2026-12-31T06:00:00.000Z", "2026-07-01T05:00:00.000Z"]);
  });
  const fila = (empleado_id: string, empleado: string, mas: Partial<RenglonDeReporte> = {}): RenglonDeReporte => ({
    historial_id: "h" + empleado_id, reporte_id: "r", tarjeta_id: "t", en: "2026-12-30T10:00:00Z", empleado_id, empleado, tipo: "other", texto: "x", orden_id: null, orden_texto: null, orden_fecha: null,
    pendiente: false, autor_nombre: "Alma Demo", fotos: 0, anulado_en: null, anulado_motivo: null, ...mas,
  });
  it("el total no cuenta los anulados, que siguen en la lista; «nadie se llama así» no es lo mismo que «cero»", () => {
    const c = (s: string) => leeConsulta(s, HOY)!, filas = [fila("f", "Filomena Inventada"), fila("f", "Filomena Inventada", { anulado_en: "x" }), fila("z", "Zoila Antigua")];
    expect(contesta(c("reports Filomena"), filas, GENTE)).toMatchObject({ total: 1, quienes: ["Filomena Inventada"], renglones: [{}, {}] });
    expect(contesta(c("reports Medardo"), filas, GENTE)).toMatchObject({ es: "lista", total: 0 });
    expect(contesta(c("reports Zoila"), filas, GENTE)).toMatchObject({ total: 1 });   // ya no trabaja aquí
    expect(contesta(c("reports Zenobia"), filas, GENTE)).toEqual({ es: "nadie", nombre: "Zenobia" });
    expect(contesta(c("reports"), filas, GENTE)).toMatchObject({ total: 2 });
  });
});

describe("lo que entra por la ruta", () => {
  const ID = "00000000-0000-4000-8000-000000000001", datos = { tipo: "other", texto: " x ", pendiente: true, orden_id: null, orden_texto: null, personas: [{ escrito: "Ana", id: ID }] };
  it("se arma solo con lo conocido", () => {
    expect(leeAccionDeReporte({ accion: "proponer", mensaje: ID, datos: { ...datos, de_mas: 1, personas: [{ escrito: "Ana", id: ID, nombre: "no" }] }, x: 1 })).toEqual({ accion: "proponer", mensaje: ID, datos: { ...datos, texto: "x" } });
    expect(leeAccionDeReporte({ accion: "guardar", id: ID, version: 2 })).toEqual({ accion: "guardar", id: ID, version: 2 });
    expect(leeAccionDeReporte({ accion: "anular", historial: ID, motivo: " error " })).toEqual({ accion: "anular", historial: ID, motivo: "error" });
  });
  it.each([
    [null], [{ accion: "guardar", id: ID }], [{ accion: "guardar", id: "x", version: 1 }], [{ accion: "borrar", id: ID, version: 1 }], [{ accion: "anular", historial: ID, motivo: "  " }], [{ accion: "ligar", id: ID, orden: "ZZ1" }],
    [{ accion: "proponer", mensaje: ID, datos: { ...datos, tipo: "invento" } }], [{ accion: "proponer", mensaje: ID, datos: { ...datos, personas: [datos.personas[0], datos.personas[0]] } }],
    [{ accion: "proponer", mensaje: ID, datos: { ...datos, texto: "x".repeat(2001) } }],
  ])("se rechaza %j", (x) => { expect(leeAccionDeReporte(x)).toBeNull(); });
});
