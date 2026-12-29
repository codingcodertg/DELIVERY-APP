import { describe, expect, it } from "vitest";
import { SIN_PARTE_2, type Adjunto, type FilaDeResumen, type Mensaje, type MiHilo, type Reaccion, type ResumenDeHilo, type Senal } from "@/lib/chat/contrato";
import { estadoInicial, pendientesDe, reductor, type Accion, type EstadoDelChat } from "./reductor";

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
  it("lo que comparte: se conserva al fallar y reintentar, y queda en el mensaje confirmado; también en un hilo", () => {
    const registros = [{ t: "orden" as const, id: "00000000-0000-4000-8000-000000000001" }, { t: "ruta" as const, chofer: "00000000-0000-4000-8000-000000000002", dia: "2026-12-27" }];
    const fallo = tras(BASE, { t: "enviar", pendiente: { ...p, registros } }, { t: "fallido", c: "a", id: "x", codigo: "sin-conexion" });
    expect(fallo.hileras.get("a")!.pendientes[0].registros).toEqual(registros);
    const s = tras(fallo, { t: "enviar", pendiente: fallo.hileras.get("a")!.pendientes[0] }, confirmado);
    expect(s.hileras.get("a")!.mensajes.at(-1)!.meta).toEqual({ registros });
    expect(tras(BASE, { t: "enviar", pendiente: p }, confirmado).hileras.get("a")!.mensajes.at(-1)!.meta).toEqual({});
    const h = tras(BASE, { t: "hilo-abrir", c: "a", raiz: "m2" }, { t: "enviar", pendiente: { ...p, hilo_de: "m2", registros } }, confirmado);
    expect(h.abiertos.get("m2")!.respuestas.at(-1)).toMatchObject({ id: "x", meta: { registros } });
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

describe("parte 2: hilos", () => {
  const resp = (seq: number, mas: Partial<Mensaje> = {}) => msj(seq, { hilo_de: "m2", ...mas });
  const llega = (s: number, mas: object = {}, mirandoHilo = false) => ({ t: "senal", senal: senal(s, { h: "m2", ...mas }), abierta: true, mirando: false, mirandoHilo, ahora }) as const;
  const mio = (mas: Partial<MiHilo> = {}): MiHilo => ({
    raiz_id: "m2", conversacion_id: "a", raiz_seq: 2, raiz_creado_en: ahora, raiz_borrada: false, respuestas: 1, ultimo_seq: 5, ultima_en: ahora, autores: ["ana"], sigo: true, leido_hasta: 5, nuevas: 0, ...mas,
  });
  const pie = (id: string, raiz_seq: number): ResumenDeHilo => ({ raiz_id: id, conversacion_id: "a", raiz_seq, raiz_creado_en: ahora, raiz_borrada: false, respuestas: 1, ultimo_seq: 50, ultima_en: ahora, autores: ["ana"] });
  const ABIERTO = tras(BASE, { t: "hilo-abrir", c: "a", raiz: "m2" }, { t: "hilo", raiz_id: "m2", raiz: msj(2), respuestas: [resp(5)] });

  it("mientras no se sabe qué hay, no hay nada; después, lo que diga la base", () => {
    expect(BASE.capacidades).toBeNull();
    const hay = { ...SIN_PARTE_2, hilos: true, buscar: true };
    expect(tras(BASE, { t: "capacidades", hay }).capacidades).toEqual(hay);
  });
  it("una respuesta sube el pie y no cuenta en el canal ni pone raya; con k, sí cuenta", () => {
    const s = tras(BASE, llega(7), llega(7));
    expect(s.hilos.get("m2")).toMatchObject({ respuestas: 1, ultimo_seq: 7, autores: ["ana"] });
    expect(f(s)).toMatchObject({ sin_leer: 2, menciones: 1, ultimo_seq: 4 });
    expect(f(tras(BASE, llega(7, { k: 1 })))).toMatchObject({ sin_leer: 3, ultimo_seq: 7 });
  });
  it("una mención dentro de un hilo sube las menciones una sola vez", () => {
    expect(f(tras(BASE, llega(7, { x: 1 }), llega(7, { x: 1 })))).toMatchObject({ sin_leer: 2, menciones: 2 });
  });
  it("en los que sigo: lo de otros es nuevo, lo mío y lo que estoy mirando no", () => {
    const s = tras(BASE, { t: "mis-hilos", hilos: [mio()] });
    expect(tras(s, llega(7)).misHilos![0]).toMatchObject({ nuevas: 1, respuestas: 2 });
    expect(tras(s, llega(7, { a: "yo" })).misHilos![0].nuevas).toBe(0);
    expect(tras(s, llega(7, {}, true)).misHilos![0].nuevas).toBe(0);
    expect(tras(s, llega(7), { t: "hilo-leido", raiz: "m2", hasta: 7 }).misHilos![0]).toMatchObject({ nuevas: 0, leido_hasta: 7 });
    expect(tras(s, { t: "hilo-sigo", raiz: "m2", sigo: false }).misHilos).toEqual([]);
  });
  it("«mis hilos» atrasados no devuelven como nuevo lo que ya leí aquí", () => {
    const viejo = mio({ ultimo_seq: 7, nuevas: 1 });
    expect(tras(BASE, { t: "mis-hilos", hilos: [viejo], adelantado: new Map([["m2", 7]]) }).misHilos![0].nuevas).toBe(0);
    expect(tras(BASE, { t: "mis-hilos", hilos: [viejo] }, { t: "mis-hilos-error" })).toMatchObject({ misHilosFallo: true, misHilos: [{ nuevas: 1 }] });
  });
  it("los pies de un tramo mandan sobre ese tramo y no tocan los demás", () => {
    const s = tras(BASE, { t: "hilos", c: "a", desde: 0, hasta: 99, hilos: [pie("m1", 1), pie("m4", 4)] }, { t: "hilos", c: "a", desde: 3, hasta: 9, hilos: [] });
    expect([...s.hilos.keys()]).toEqual(["m1"]);
  });
  it("una respuesta entra en el panel y no en la línea principal; con «también al canal», en las dos", () => {
    const s = tras(ABIERTO, { t: "mensaje", mensaje: resp(6) }, { t: "mensaje", mensaje: resp(7, { tambien_al_canal: true }) });
    expect(s.abiertos.get("m2")!.respuestas.map((m) => m.seq)).toEqual([5, 6, 7]);
    expect(ids(s)).toEqual(["m1", "m2", "m3", "m4", "m7"]);
    expect(s.hilos.get("m2")!.respuestas).toBe(3);
  });
  it("mi respuesta sale en gris en el panel, no en el canal, y al confirmarse cuenta una vez aunque llegue también la señal", () => {
    const p = { id: "x", conversacion_id: "a", cuerpo: "va", menciones: [], creado_en: ahora, hilo_de: "m2" };
    const s1 = tras(ABIERTO, { t: "enviar", pendiente: p });
    expect(s1.abiertos.get("m2")!.pendientes).toMatchObject([{ id: "x", estado: "enviando" }]);
    expect(s1.hileras.get("a")!.pendientes).toEqual([]);
    expect(tras(s1, { t: "fallido", c: "a", id: "x", codigo: "sin-conexion" }).abiertos.get("m2")!.pendientes[0].estado).toBe("fallo");
    const s = tras(s1, { t: "confirmado", c: "a", id: "x", seq: 8, creado_en: ahora, autor_nombre: "Yo Mismo" }, llega(8, { a: "yo", m: "x" }));
    expect(s.abiertos.get("m2")).toMatchObject({ pendientes: [], respuestas: [{ id: "m5" }, { id: "x", hilo_de: "m2" }] });
    expect(s.hilos.get("m2")!.respuestas).toBe(2);
    expect(ids(s)).not.toContain("x");
  });
  it("al borrar el que lo abre, el hilo se queda; al borrar la última respuesta, deja de haber hilo", () => {
    const s = tras(ABIERTO, { t: "quitar", c: "a", id: "m2" });
    expect(s.hilos.get("m2")).toMatchObject({ raiz_borrada: true, respuestas: 1 });
    expect(s.abiertos.get("m2")).toMatchObject({ raiz: null, respuestas: [{ id: "m5" }] });
    expect(tras(ABIERTO, { t: "quitar", c: "a", id: "m5" }).hilos.has("m2")).toBe(false);
  });
  it("al dejar de ser mía la conversación, no queda nada suyo: ni hilos, ni reacciones, ni tramos", () => {
    const s = tras(ABIERTO, { t: "mis-hilos", hilos: [mio()] }, { t: "raices", raices: new Map([["m2", msj(2)]]) }, { t: "tramo", c: "a", mensajes: [msj(-9)] },
      { t: "reaccion", reaccion: { mensaje_id: "m1", conversacion_id: "a", user_id: "ana", emoji: "👍", creado_en: ahora } }, { t: "resumen", filas: [fila("b")] });
    for (const m of [s.hilos, s.abiertos, s.raices, s.tramos, s.reacciones]) expect(m.size).toBe(0);
    expect(s.misHilos).toEqual([]);
  });
});

describe("parte 2: reacciones, preferencias y tramos", () => {
  const r = (user_id: string, emoji = "👍", mensaje_id = "m1"): Reaccion => ({ mensaje_id, conversacion_id: "a", user_id, emoji, creado_en: ahora });
  it("poner y quitar la mía al instante; lo que diga la base manda, y solo en los mensajes pedidos", () => {
    const s = tras(BASE, { t: "reacciones", ids: ["m1", "m3"], reacciones: [r("ana"), r("ana", "🎉", "m3")] }, { t: "reaccion", reaccion: r("yo") });
    expect(s.reacciones.get("m1")!.map((x) => x.user_id)).toEqual(["ana", "yo"]);
    expect(tras(s, { t: "reaccion", reaccion: r("yo") }).reacciones.get("m1")!.map((x) => x.user_id)).toEqual(["ana"]);
    const releido = tras(s, { t: "reacciones", ids: ["m1"], reacciones: [] });
    expect(releido.reacciones.get("m1") ?? []).toEqual([]);
    expect(releido.reacciones.get("m3")).toHaveLength(1);
    expect(tras(s, { t: "quitar", c: "a", id: "m1" }).reacciones.has("m1")).toBe(false);
  });
  it("los archivos de un mensaje, por el orden en que se eligieron", () => {
    const a = (id: string, orden: number): Adjunto => ({ id, mensaje_id: "m1", conversacion_id: "a", subido_por: "ana", ruta: "a/" + id, orden, nombre: id, tipo: "image/png", tamano: 1, ancho: null, alto: null, creado_en: ahora });
    expect(tras(BASE, { t: "adjuntos", ids: ["m1"], adjuntos: [a("z", 1), a("y", 0)] }).adjuntos.get("m1")!.map((x) => x.id)).toEqual(["y", "z"]);
  });
  it("silenciar cambia solo esa conversación", () => {
    const s = tras(BASE, { t: "preferencias", c: "a", cambios: { silenciado: true } });
    expect([f(s).silenciado, f(s, "b").silenciado, f(s).avisos]).toEqual([true, false, "predeterminado"]);
  });
  it("los hilos de una conversación se guardan aparte de su fila; null los quita; sin la 450 no hay dónde", () => {
    const con = tras(BASE, { t: "mis-avisos", avisos: { canales: "todo", hilos: true, hilos_en: { b: false } } });
    const s = tras(con, { t: "preferencias", c: "a", cambios: { avisos: "nada", avisos_hilos: false } });
    expect(s.misAvisos).toEqual({ canales: "todo", hilos: true, hilos_en: { a: false, b: false } });
    expect(f(s).avisos).toBe("nada");
    expect("avisos_hilos" in f(s)).toBe(false);
    expect(tras(s, { t: "preferencias", c: "a", cambios: { avisos_hilos: null } }).misAvisos!.hilos_en).toEqual({ b: false });
    expect(tras(BASE, { t: "preferencias", c: "a", cambios: { avisos_hilos: false } }).misAvisos).toBeUndefined();
    expect(tras(BASE, { t: "mis-avisos", avisos: null }, { t: "preferencias", c: "a", cambios: { avisos_hilos: false } }).misAvisos).toBeNull();
  });
  it("un tramo de antes va aparte: ni se mezcla con lo cargado ni mueve lo leído", () => {
    const s = tras(BASE, { t: "tramo", c: "a", mensajes: [msj(-50), msj(-49)] });
    expect(ids(s)).toEqual(["m1", "m2", "m3", "m4"]);
    expect(f(s)).toEqual(f(BASE));
    expect(tras(s, { t: "quitar", c: "a", id: "m-50" }).tramos.get("a")!.map((m) => m.id)).toEqual(["m-49"]);
    expect(tras(s, { t: "tramo", c: "a", mensajes: null }).tramos.has("a")).toBe(false);
  });
});

describe("restaurar lo que no salió", () => {
  const p = { id: "x", conversacion_id: "a", cuerpo: "hola", menciones: [], creado_en: ahora, codigo: null };
  const enHilo = { ...p, id: "r", hilo_de: "m2" };
  const primera = { t: "mensajes", c: "a", parte: "primera", mensajes: [msj(1), msj(2)], hayMas: true } as const;
  const alEntrar = (...fallidos: (typeof p)[]) => tras(estadoInicial("yo"), { t: "restaurar", fallidos }, { t: "resumen", filas: [fila("a", { ultimo_seq: 2, leido_hasta: 2 })] }, { t: "abrir", c: "a" }, { t: "cargando", c: "a", parte: "primera" });

  it("de la línea principal: sale como «no se envió»; al reintentar y confirmarse queda uno solo, con el mismo id", () => {
    const s = tras(alEntrar(p), primera);
    expect(s.hileras.get("a")).toMatchObject({ carga: "lista", pendientes: [{ id: "x", estado: "fallo" }] });
    const otra = tras(s, { t: "enviar", pendiente: s.hileras.get("a")!.pendientes[0] });
    expect(otra.hileras.get("a")!.pendientes).toMatchObject([{ id: "x", estado: "enviando" }]);
    const fin = tras(otra, { t: "confirmado", c: "a", id: "x", seq: 12, creado_en: ahora, autor_nombre: "Yo Mismo" }, { t: "mensajes", c: "a", parte: "nuevos", mensajes: [msj(12, { id: "x", autor_id: "yo" })] });
    expect(ids(fin)).toEqual(["m1", "m2", "x"]);
    expect(pendientesDe(fin)).toEqual([]);
  });
  it("de un hilo cerrado: no sale en la línea principal; al abrir el hilo sale en su panel, y ahí se reintenta", () => {
    const s = tras(alEntrar(enHilo), primera);
    expect(s.hileras.get("a")!.pendientes).toEqual([]);
    expect(pendientesDe(s).map((x) => x.id)).toEqual(["r"]);   // sigue guardado mientras espera
    const abierto = tras(s, { t: "hilo-abrir", c: "a", raiz: "m2" });
    expect(abierto.abiertos.get("m2")).toMatchObject({ carga: "cargando", pendientes: [{ id: "r", estado: "fallo" }] });
    const cargado = tras(abierto, { t: "hilo", raiz_id: "m2", raiz: msj(2), respuestas: [msj(5, { hilo_de: "m2" })] });
    expect(cargado.abiertos.get("m2")).toMatchObject({ carga: "lista", raiz: { id: "m2" }, pendientes: [{ id: "r" }] });
    // Cerrarlo y volver a abrirlo no lo pierde.
    expect(tras(cargado, { t: "hilo-cerrar", raiz: "m2" }, { t: "hilo-abrir", c: "a", raiz: "m2" }).abiertos.get("m2")!.pendientes).toMatchObject([{ id: "r", estado: "fallo" }]);
    const fin = tras(cargado, { t: "enviar", pendiente: cargado.abiertos.get("m2")!.pendientes[0] }, { t: "confirmado", c: "a", id: "r", seq: 9, creado_en: ahora, autor_nombre: "Yo Mismo" });
    expect(fin.abiertos.get("m2")).toMatchObject({ pendientes: [], respuestas: [{ id: "m5" }, { id: "r" }] });
    expect([ids(fin), pendientesDe(fin)]).toEqual([["m1", "m2"], []]);
  });
  it("si ya había llegado, desaparece al cargar la conversación o el hilo", () => {
    const s = tras(alEntrar(p, enHilo), { ...primera, mensajes: [msj(1), msj(2, { id: "x", autor_id: "yo" })] });
    expect([ids(s), pendientesDe(s).map((x) => x.id)]).toEqual([["m1", "x"], ["r"]]);
    expect(pendientesDe(tras(s, { t: "hilo-abrir", c: "a", raiz: "m2" }, { t: "hilo", raiz_id: "m2", raiz: msj(2), respuestas: [msj(5, { id: "r", hilo_de: "m2" })] }))).toEqual([]);
  });
  it("dos veces es lo mismo que una, y lo que ya está a la vista no se repite", () => {
    const uno = alEntrar(p, enHilo);
    expect(tras(uno, { t: "restaurar", fallidos: [p, enHilo] })).toBe(uno);
    expect(tras(BASE, { t: "restaurar", fallidos: [{ ...p, id: "m3" }] })).toBe(BASE);
  });
  it("si al reintentar resulta que llegó hace mucho, no se pone delante de lo cargado: saldrá con su página", () => {
    const s = tras(alEntrar(p), { ...primera, mensajes: [msj(100), msj(101)] }, { t: "enviar", pendiente: p }, { t: "confirmado", c: "a", id: "x", seq: 12, creado_en: ahora, autor_nombre: "Yo Mismo" });
    expect([ids(s), pendientesDe(s)]).toEqual([["m100", "m101"], []]);
    expect(ids(tras(s, { t: "mensajes", c: "a", parte: "antiguos", mensajes: [msj(12, { id: "x" }), msj(50)] }))).toEqual(["x", "m50", "m100", "m101"]);
  });
});
