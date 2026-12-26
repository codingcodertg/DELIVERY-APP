import { describe, expect, it } from "vitest";
import type { FilaDeResumen, Mensaje, Senal } from "@/lib/chat/contrato";
import { estadoInicial, reductor, type Accion, type EstadoDelChat } from "./reductor";

const fila = (id: string, mas: Partial<FilaDeResumen> = {}): FilaDeResumen => ({
  conversacion_id: id, tipo: "canal", privado: false, nombre: id, tema: null, es_general: false, archivado: false, miembros: null,
  avisos: "predeterminado", silenciado: false, destacado: false, seccion: null, oculto: false, leido_hasta: 0, ultimo_seq: null, ultimo_en: null,
  sin_leer: 0, menciones: 0, ...mas,
});
const msj = (seq: number, mas: Partial<Mensaje> = {}): Mensaje => ({
  id: "m" + seq, seq, conversacion_id: "a", autor_id: "ana", autor_nombre: "Ana Prueba", cuerpo: "hola " + seq, hilo_de: null, tambien_al_canal: false,
  menciones: [], mencion_masiva: null, tipo: "normal", meta: {}, creado_en: "2026-12-26T18:00:00Z", editado_en: null, borrado_en: null, ...mas,
});
const senal = (s: number, mas: object = {}) => ({ t: "mensaje", c: "a", m: "m" + s, s, a: "ana", ...mas }) as Extract<Senal, { t: "mensaje" }>;
const tras = (s: EstadoDelChat, ...as: Accion[]) => as.reduce(reductor, s);
const ahora = "2026-12-26T19:00:00Z";
const ids = (s: EstadoDelChat, c = "a") => s.hileras.get(c)!.mensajes.map((m) => m.id);
const f = (s: EstadoDelChat, c = "a") => s.filas.find((x) => x.conversacion_id === c)!;

const BASE = tras(estadoInicial("yo"),
  { t: "resumen", filas: [fila("a", { leido_hasta: 2, ultimo_seq: 4, sin_leer: 2, menciones: 1 }), fila("b", { ultimo_seq: 1, leido_hasta: 1 })] },
  { t: "abrir", c: "a" },
  { t: "mensajes", c: "a", parte: "primera", mensajes: [msj(1), msj(2), msj(3), msj(4, { menciones: ["yo"] })], hayMas: true });

describe("cargar", () => {
  it("la primera página, los antiguos delante y los nuevos detrás, sin repetir y en orden", () => {
    const s = tras(BASE, { t: "mensajes", c: "a", parte: "antiguos", mensajes: [msj(-1), msj(0), msj(1)], hayMas: false }, { t: "mensajes", c: "a", parte: "nuevos", mensajes: [msj(4), msj(9)] });
    expect(ids(s)).toEqual(["m-1", "m0", "m1", "m2", "m3", "m4", "m9"]);
    expect(s.hileras.get("a")).toMatchObject({ hayMas: false, alDia: 9, carga: "lista" });
  });
  it("un error de la primera página se dice; el de los antiguos no borra lo que ya hay", () => {
    expect(tras(estadoInicial("yo"), { t: "cargando", c: "a", parte: "primera" }, { t: "carga-error", c: "a", parte: "primera", codigo: "sin-conexion" }).hileras.get("a"))
      .toMatchObject({ carga: "error", codigo: "sin-conexion" });
    const s = tras(BASE, { t: "cargando", c: "a", parte: "antiguos" }, { t: "carga-error", c: "a", parte: "antiguos", codigo: "sin-conexion" });
    expect(s.hileras.get("a")).toMatchObject({ carga: "lista", antiguos: "error" });
    expect(ids(s)).toHaveLength(4);
  });
  it("si falla el resumen con la lista ya en pantalla, la lista se queda", () => {
    expect(tras(BASE, { t: "resumen-error" }).resumen).toBe("listo");
    expect(tras(estadoInicial("yo"), { t: "resumen-error" }).resumen).toBe("error");
  });
  it("al dejar de ser mía una conversación, sus mensajes salen de la memoria", () => {
    const s = tras(BASE, { t: "resumen", filas: [fila("b")] });
    expect(s.hileras.has("a")).toBe(false);
    expect(s.filas.map((x) => x.conversacion_id)).toEqual(["b"]);
  });
});

describe("la raya «Nuevos»", () => {
  it("se fija al abrir y no se mueve al marcar leído", () => {
    expect(BASE.hileras.get("a")!.raya).toBe(2);
    const s = tras(BASE, { t: "leido", c: "a", hasta: 4 });
    expect(s.hileras.get("a")!.raya).toBe(2);
    expect(f(s)).toMatchObject({ sin_leer: 0, menciones: 0, leido_hasta: 4 });
    expect(tras(s, { t: "abrir", c: "a" }).hileras.get("a")!.raya).toBeNull();
  });
  it("llega algo sin mirarla: raya donde me quedé; mirándola, ninguna; y al contestar se quita", () => {
    const leida = tras(BASE, { t: "leido", c: "a", hasta: 4 }, { t: "abrir", c: "a" });
    const s = tras(leida, { t: "senal", senal: senal(7), abierta: true, mirando: false, ahora }, { t: "senal", senal: senal(8), abierta: true, mirando: false, ahora });
    expect(s.hileras.get("a")!.raya).toBe(4);
    expect(f(s).sin_leer).toBe(2);
    expect(tras(leida, { t: "senal", senal: senal(7), abierta: true, mirando: true, ahora }).hileras.get("a")!.raya).toBeNull();
    expect(tras(s, { t: "enviar", pendiente: { id: "x", conversacion_id: "a", cuerpo: "ok", menciones: [], creado_en: ahora } }).hileras.get("a")!.raya).toBeNull();
  });
});

describe("señales y contadores", () => {
  it("de otra conversación: sube su contador sin tocar mensajes; repetida, no cuenta dos veces", () => {
    const uno = { t: "senal", senal: senal(9, { c: "b", x: 1 }), abierta: false, mirando: false, ahora } as const;
    const s = tras(BASE, uno, uno);
    expect(f(s, "b")).toMatchObject({ sin_leer: 1, menciones: 1, ultimo_seq: 9 });
    expect(s.hileras.has("b")).toBe(false);
  });
  it("de una conversación que no conozco no se inventa nada (el hook pide el resumen)", () => {
    expect(tras(BASE, { t: "senal", senal: senal(9, { c: "zz" }), abierta: false, mirando: false, ahora })).toBe(BASE);
  });
  it("un resumen atrasado no devuelve como nuevo lo que ya leí aquí", () => {
    const viejo = [fila("a", { leido_hasta: 2, ultimo_seq: 4, sin_leer: 2, menciones: 1 })];
    expect(f(tras(BASE, { t: "leido", c: "a", hasta: 4 }, { t: "resumen", filas: viejo, adelantado: new Map([["a", 4]]) })).sin_leer).toBe(0);
    expect(f(tras(BASE, { t: "resumen", filas: viejo })).sin_leer).toBe(2);
  });
  it("no leído desde aquí: cuenta desde ese mensaje y pone la raya", () => {
    const s = tras(BASE, { t: "leido", c: "a", hasta: 4 }, { t: "no-leido", c: "a", desde: 4 });
    expect(f(s)).toMatchObject({ leido_hasta: 3, sin_leer: 1, menciones: 1 });
    expect(s.hileras.get("a")!.raya).toBe(3);
  });
});

describe("enviar", () => {
  const p = { id: "x", conversacion_id: "a", cuerpo: "hola ", menciones: ["ana"], creado_en: ahora };
  const confirmado = { t: "confirmado", c: "a", id: "x", seq: 12, creado_en: ahora, autor_nombre: "Yo Mismo" } as const;
  it("sale al instante, se confirma con su seq, y no sube «al día» (puede faltar uno anterior de otra persona)", () => {
    const s1 = tras(BASE, { t: "enviar", pendiente: p });
    expect(s1.hileras.get("a")!.pendientes).toMatchObject([{ id: "x", estado: "enviando" }]);
    const s = tras(s1, confirmado);
    expect(s.hileras.get("a")!.pendientes).toEqual([]);
    expect(s.hileras.get("a")!.mensajes.at(-1)).toMatchObject({ id: "x", seq: 12, cuerpo: "hola", autor_id: "yo", menciones: ["ana"] });
    expect(s.hileras.get("a")!.alDia).toBe(4);
    expect(f(s)).toMatchObject({ ultimo_seq: 12, sin_leer: 2 });
    expect(ids(tras(s, { t: "mensajes", c: "a", parte: "nuevos", mensajes: [msj(11), msj(12, { id: "x", autor_id: "yo" })] }))).toEqual(["m1", "m2", "m3", "m4", "m11", "x"]);
  });
  it("si falla se queda; reintentar es el mismo id, en el mismo sitio; descartar lo quita", () => {
    const s = tras(BASE, { t: "enviar", pendiente: p }, { t: "enviar", pendiente: { ...p, id: "y" } }, { t: "fallido", c: "a", id: "x", codigo: "sin-conexion" });
    expect(s.hileras.get("a")!.pendientes.map((x) => x.id + ":" + x.estado)).toEqual(["x:fallo", "y:enviando"]);
    expect(tras(s, { t: "enviar", pendiente: p }).hileras.get("a")!.pendientes.map((x) => x.id + ":" + x.estado)).toEqual(["x:enviando", "y:enviando"]);
    expect(tras(s, { t: "descartar", c: "a", id: "x" }).hileras.get("a")!.pendientes.map((x) => x.id)).toEqual(["y"]);
  });
  it("si la señal lo trae antes que la confirmación, no sale dos veces", () => {
    const s = tras(BASE, { t: "enviar", pendiente: p }, { t: "mensajes", c: "a", parte: "nuevos", mensajes: [msj(12, { id: "x", autor_id: "yo" })] }, confirmado);
    expect(ids(s).filter((i) => i === "x")).toHaveLength(1);
    expect(s.hileras.get("a")!.pendientes).toEqual([]);
  });
});

describe("cambios y borrados", () => {
  it("una edición entra en su sitio; una copia vieja que llega tarde no la pisa", () => {
    const s = tras(BASE, { t: "mensaje", mensaje: msj(3, { cuerpo: "nuevo", editado_en: ahora }) }, { t: "mensajes", c: "a", parte: "nuevos", mensajes: [msj(3)] });
    expect(s.hileras.get("a")!.mensajes.find((m) => m.id === "m3")!.cuerpo).toBe("nuevo");
  });
  it("lo borrado desaparece, baja el contador, y una página atrasada no lo trae de vuelta", () => {
    const s = tras(BASE, { t: "quitar", c: "a", id: "m4" }, { t: "mensajes", c: "a", parte: "nuevos", mensajes: [msj(4)] });
    expect(ids(s)).toEqual(["m1", "m2", "m3"]);
    expect(f(s)).toMatchObject({ sin_leer: 1, menciones: 0 });
  });
  it("tras un corte, el repaso de la última página quita lo que se borró mientras tanto, y solo en su tramo", () => {
    const s = tras(BASE, { t: "mensajes", c: "a", parte: "repaso", mensajes: [msj(2), msj(4, { cuerpo: "cambiado", editado_en: ahora }), msj(5)] });
    expect(ids(s)).toEqual(["m1", "m2", "m4", "m5"]);
    expect(s.hileras.get("a")!.mensajes[2].cuerpo).toBe("cambiado");
    expect(s.hileras.get("a")).toMatchObject({ alDia: 5, hayMas: true });
  });
  it("un cambio en una conversación sin cargar no crea nada", () => {
    expect(tras(BASE, { t: "mensaje", mensaje: msj(1, { conversacion_id: "b" }) })).toBe(BASE);
  });
});
