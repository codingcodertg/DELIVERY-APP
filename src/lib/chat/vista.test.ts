import { describe, expect, it } from "vitest";
import type { Conversacion, FilaDeResumen, Mensaje, Persona, ResumenDeHilo } from "./contrato";
import {
  cabenMas, conAlgoNuevo, contadoresConPuntero, contadoresTrasSenal, detalleDePersona, etiquetaDeDia, explicaElNivel, fallaElNombreDeCanal, filtraPersonas,
  formaDeCanal, mencionEnCurso, mencionesDelTexto, motivoSinEscribir, NIVELES_DE_AVISOS, nombreDeConversacion, nombreDelNivel, nombreEscritoAMano, numeroDe, ordenaBarra, ponMencion, primeroNuevo,
  renglones, saltos, textoDeError, tieneNuevo, tituloDeLaPestana, troceaCuerpo, ultimaRespuesta,
} from "./vista";

const t = (_en: string, es: string) => es;
const persona = (id: string, full_name: string, mas: Partial<Persona> = {}): Persona =>
  ({ id, full_name, store: null, role: "sales", title: null, avatar_url: null, left_at: null, ...mas });
const fila = (id: string, mas: Partial<FilaDeResumen> = {}): FilaDeResumen => ({
  conversacion_id: id, tipo: "canal", privado: false, nombre: id, tema: null, es_general: false, archivado: false, miembros: null,
  avisos: "predeterminado", silenciado: false, destacado: false, seccion: null, oculto: false, leido_hasta: 0, ultimo_seq: null, ultimo_en: null,
  sin_leer: 0, menciones: 0, ...mas,
});
const msj = (seq: number, mas: Partial<Mensaje> = {}): Mensaje => ({
  id: "m" + seq, seq, conversacion_id: "c", autor_id: "ana", autor_nombre: "Ana Prueba", cuerpo: "hola " + seq, hilo_de: null, tambien_al_canal: false,
  menciones: [], mencion_masiva: null, tipo: "normal", meta: {}, creado_en: "2026-12-26T18:00:00Z", editado_en: null, borrado_en: null, ...mas,
});
const GENTE = [persona("yo", "Yo Mismo"), persona("ana", "Ana Prueba", { store: "Tienda Norte" }), persona("ana2", "Ana Prueba", { store: "Tienda Sur" }),
  persona("beto", "Beto Ánimas"), persona("fue", "Se Fue", { left_at: "2026-01-01T00:00:00Z" })];
const personas = new Map(GENTE.map((p) => [p.id, p]));
const nombre = (f: FilaDeResumen) => nombreDeConversacion(f, "yo", personas, new Map(), t);

describe("nombres", () => {
  it("un directo se llama como la otra persona, un grupo como los demás, sin mí y en orden", () => {
    expect(nombre(fila("d", { tipo: "directo", nombre: null, miembros: ["yo", "beto"] }))).toBe("Beto Ánimas");
    expect(nombre(fila("g", { tipo: "grupo", nombre: null, miembros: ["beto", "yo", "ana"] }))).toBe("Ana Prueba, Beto Ánimas");
    expect(nombre(fila("ventas"))).toBe("ventas");
  });
  it("quien ya no está en la lista sale con el nombre que firmó; sin él, se dice", () => {
    const d = fila("d", { tipo: "directo", nombre: null, miembros: ["yo", "x9"] });
    expect(nombreDeConversacion(d, "yo", personas, new Map([["x9", "Persona Antigua"]]), t)).toBe("Persona Antigua");
    expect(nombreDeConversacion(d, "yo", personas, new Map(), t)).toBe("Persona que ya no está");
  });
});

describe("barra lateral", () => {
  it("general primero, canales por nombre, directos por lo más reciente; lo archivado y lo oculto no salen", () => {
    const filas = [fila("zeta"), fila("general", { es_general: true }), fila("almacen"), fila("viejo", { archivado: true }),
      fila("d1", { tipo: "directo", miembros: ["yo", "ana"], ultimo_seq: 5 }), fila("d2", { tipo: "directo", miembros: ["yo", "beto"], ultimo_seq: 9 }),
      fila("d3", { tipo: "directo", miembros: ["yo", "fue"], oculto: true, ultimo_seq: 20 })];
    const b = ordenaBarra(filas, { nombre });
    expect(b.canales.map((f) => f.conversacion_id)).toEqual(["general", "almacen", "zeta"]);
    expect(b.directos.map((f) => f.conversacion_id)).toEqual(["d2", "d1"]);
    expect(b.sinLeer).toEqual([]);
    expect(ordenaBarra(filas, { nombre, abierta: "viejo" }).canales.map((f) => f.conversacion_id)).toContain("viejo");
  });
  it("en el teléfono lo nuevo va arriba, primero lo que me toca, y no se repite abajo", () => {
    const b = ordenaBarra([fila("a", { sin_leer: 3, ultimo_seq: 9 }), fila("b", { sin_leer: 1, menciones: 1, ultimo_seq: 2 }), fila("c")], { nombre, noLeidosArriba: true });
    expect(b.sinLeer.map((f) => f.conversacion_id)).toEqual(["b", "a"]);
    expect(b.canales.map((f) => f.conversacion_id)).toEqual(["c"]);
  });
  it("número: directos sin leer y menciones de canal; una silenciada solo cuenta si me toca", () => {
    expect(numeroDe(fila("a", { sin_leer: 7, menciones: 2 }))).toBe(2);
    expect(numeroDe(fila("d", { tipo: "directo", sin_leer: 7 }))).toBe(7);
    expect(tieneNuevo(fila("a", { sin_leer: 7, silenciado: true }))).toBe(false);
    expect(tieneNuevo(fila("a", { sin_leer: 7, menciones: 1, silenciado: true }))).toBe(true);
    // Un directo silenciado tampoco lleva número ni suma al título, salvo que me mencionen.
    const callado = fila("d", { tipo: "directo", sin_leer: 7, silenciado: true });
    expect([numeroDe(callado), tieneNuevo(callado), conAlgoNuevo([callado])]).toEqual([0, false, 0]);
    expect([numeroDe({ ...callado, menciones: 1 }), tieneNuevo({ ...callado, menciones: 1 })]).toEqual([1, true]);
    const filas = [fila("a", { sin_leer: 7 }), fila("b"), fila("d", { tipo: "directo", sin_leer: 1 }), fila("e", { sin_leer: 1, archivado: true })];
    expect(conAlgoNuevo(filas)).toBe(2);
    expect(tituloDeLaPestana(filas)).toBe("(2) iFloor Chat");
    expect(tituloDeLaPestana([])).toBe("iFloor Chat");
  });
});

describe("contadores", () => {
  const s = (mas: object = {}) => ({ t: "mensaje" as const, c: "a", m: "m11", s: 11, a: "ana", ...mas });
  const a = { yo: "yo", mirando: false, ahora: "2026-12-26T19:00:00Z" };
  const f = fila("a", { ultimo_seq: 10, leido_hasta: 10, oculto: true });
  it("un mensaje de otro suma uno; si me menciona, también una mención; y la conversación oculta vuelve", () => {
    expect(contadoresTrasSenal(f, s(), a)).toMatchObject({ sin_leer: 1, menciones: 0, ultimo_seq: 11, ultimo_en: a.ahora, oculto: false });
    expect(contadoresTrasSenal(f, s({ x: 1 }), a)).toMatchObject({ sin_leer: 1, menciones: 1 });
  });
  it("lo mío, lo repetido y lo que estoy mirando no suman", () => {
    expect(contadoresTrasSenal(f, s({ a: "yo" }), a)).toMatchObject({ sin_leer: 0, ultimo_seq: 11 });
    expect(contadoresTrasSenal(f, s({ s: 10 }), a)).toBe(f);
    expect(contadoresTrasSenal(f, s(), { ...a, mirando: true })).toMatchObject({ sin_leer: 0, ultimo_seq: 11 });
  });
  it("una respuesta de hilo no es un mensaje sin leer del canal, salvo «también al canal»; si me menciona, cuenta la mención", () => {
    expect(contadoresTrasSenal(f, s({ h: "m1" }), a)).toBe(f);
    expect(contadoresTrasSenal(f, s({ h: "m1", k: 1 }), a)).toMatchObject({ sin_leer: 1, ultimo_seq: 11 });
    expect(contadoresTrasSenal(f, s({ h: "m1", x: 1 }), a)).toMatchObject({ sin_leer: 0, menciones: 1, ultimo_seq: 10 });
    expect(contadoresTrasSenal(f, s({ h: "m1", x: 1, a: "yo" }), a)).toBe(f);
  });
  it("al mover el puntero se cuenta sobre lo cargado: sin lo mío y sin lo borrado", () => {
    const ms = [msj(1), msj(2, { menciones: ["yo"] }), msj(3, { autor_id: "yo" }), msj(4, { borrado_en: "2026-12-26T18:01:00Z" }), msj(5)];
    expect(contadoresConPuntero(f, 1, ms, "yo")).toMatchObject({ leido_hasta: 1, sin_leer: 2, menciones: 1 });
    expect(contadoresConPuntero(f, 5, ms, "yo")).toMatchObject({ sin_leer: 0, menciones: 0 });
  });
});

describe("lista de mensajes", () => {
  it("agrupa por autor y minuto, separa los días y corta el grupo en la raya", () => {
    const ms = [msj(1, { creado_en: "2026-12-25T18:00:10Z" }), msj(2, { creado_en: "2026-12-25T18:00:50Z" }), msj(3, { creado_en: "2026-12-25T18:01:00Z" }),
      msj(4, { creado_en: "2026-12-26T18:00:00Z", autor_id: "yo", autor_nombre: "Yo Mismo" }), msj(5, { creado_en: "2026-12-26T18:00:05Z" }), msj(6, { creado_en: "2026-12-26T18:00:06Z" })];
    const r = renglones(ms, { raya: 5, yo: "yo" });
    expect(r.map((x) => (x.clase === "mensaje" ? x.mensaje.id + (x.cabeza ? "*" : "") : x.clase === "dia" ? x.dia : "NUEVOS")))
      .toEqual(["2026-12-25", "m1*", "m2", "m3*", "2026-12-26", "m4*", "m5*", "NUEVOS", "m6*"]);
  });
  it("el día es el de la empresa, no el de UTC", () => {
    expect(renglones([msj(1, { creado_en: "2026-12-26T03:00:00Z" })], { raya: null, yo: "yo" })[0]).toMatchObject({ dia: "2026-12-25" });
  });
  it("la raya va antes del primero de otra persona sin leer, nunca antes de lo mío ni de lo borrado", () => {
    const ms = [msj(1), msj(2, { autor_id: "yo" }), msj(3, { borrado_en: "x" }), msj(4)];
    expect(primeroNuevo(ms, 1, "yo")).toBe("m4");
    expect(primeroNuevo(ms, 4, "yo")).toBeNull();
    expect(primeroNuevo(ms, null, "yo")).toBeNull();
  });
  it("el primer mensaje de un hilo, borrado, deja su hueco en su sitio y en su día; sin respuestas o si aún está, nada", () => {
    const hueco = (seq: number, mas: Partial<ResumenDeHilo> = {}): ResumenDeHilo => ({ raiz_id: "m" + seq, conversacion_id: "c", raiz_seq: seq, raiz_creado_en: "2026-12-26T18:00:00Z", raiz_borrada: true, respuestas: 1, ultimo_seq: 9, ultima_en: "", autores: [], ...mas });
    const pinta = (ms: Mensaje[], borrados: ResumenDeHilo[]) => renglones(ms, { raya: null, yo: "yo", borrados }).map((x) => (x.clase === "mensaje" ? x.mensaje.id + (x.cabeza ? "*" : "") : x.clase === "dia" ? x.dia : x.clase === "borrado" ? "-" + x.hilo.raiz_id : "NUEVOS"));
    expect(pinta([msj(1), msj(2), msj(4)], [hueco(9), hueco(3), hueco(2), hueco(5, { respuestas: 0 }), hueco(6, { raiz_borrada: false })])).toEqual(["2026-12-26", "m1*", "m2", "-m3", "m4*", "-m9"]);
    expect(pinta([], [hueco(3)])).toEqual(["2026-12-26", "-m3"]);
    expect(pinta([msj(5)], [hueco(3, { raiz_creado_en: "2026-12-25T18:00:00Z" })])).toEqual(["2026-12-25", "-m3", "2026-12-26", "m5*"]);
  });
  it("la última respuesta: la hora si fue hoy, el día si no", () => {
    expect(ultimaRespuesta("2026-12-26T19:20:00Z", "2026-12-26", "es")).toMatch(/^última a la 1:20/);
    expect(ultimaRespuesta("2026-12-26T21:20:00Z", "2026-12-26", "es")).toMatch(/^última a las 3:20/);
    expect(ultimaRespuesta("2026-12-20T21:20:00Z", "2026-12-26", "en")).toBe("last on Dec 20");
  });
  it("Hoy, Ayer, el día, y el año si es otro", () => {
    expect(etiquetaDeDia("2026-12-26", "2026-12-26", "es")).toBe("Hoy");
    expect(etiquetaDeDia("2026-12-25", "2026-12-26", "en")).toBe("Yesterday");
    expect(etiquetaDeDia("2026-12-21", "2026-12-26", "es")).toMatch(/lunes.*21.*diciembre/);
    expect(etiquetaDeDia("2025-12-21", "2026-12-26", "en")).toContain("2025");
  });
});

describe("el texto de un mensaje", () => {
  const ana = { id: "ana", nombre: "Ana Prueba" };
  const pega = (x: ReturnType<typeof troceaCuerpo>) => x.map((y) => y.texto).join("");
  it("solo http y https se vuelven enlace, sin la puntuación de la frase", () => {
    const x = troceaCuerpo("mira (https://ejemplo.test/a_(b)) y https://ejemplo.test/x. fin", [], "yo");
    expect(x.filter((y) => y.clase === "enlace").map((y) => y.texto)).toEqual(["https://ejemplo.test/a_(b))", "https://ejemplo.test/x"]);
    expect(troceaCuerpo("(https://ejemplo.test/a)", [], "yo").find((y) => y.clase === "enlace")?.texto).toBe("https://ejemplo.test/a");
  });
  it("nada peligroso se vuelve enlace, y el HTML se queda como texto", () => {
    for (const malo of ["javascript:alert(1)", "data:text/html,<b>x</b>", "file:///c:/x", "ftp://ejemplo.test", "//ejemplo.test", "https://", "<img src=x onerror=alert(1)>", "<a href='javascript:1'>x</a>"]) {
      expect(troceaCuerpo(malo, [], "yo"), malo).toEqual([{ clase: "texto", texto: malo }]);
    }
    const x = troceaCuerpo('<a href="https://ejemplo.test/"><b>', [], "yo");
    expect(x.map((y) => y.clase)).toEqual(["texto", "enlace", "texto"]);
  });
  it("resalta el @Nombre de los ids mencionados y de nadie más, y no se pierde ni una letra", () => {
    const cuerpo = "Hola @Ana Prueba, y @Beto Ánimas. correo@Ana Prueba @Ana Pruebas";
    const x = troceaCuerpo(cuerpo, [ana], "yo");
    expect(x.filter((y) => y.clase === "mencion")).toEqual([{ clase: "mencion", texto: "@Ana Prueba", id: "ana", yo: false }]);
    expect(pega(x)).toBe(cuerpo);
    expect(troceaCuerpo("@Yo Mismo ven", [{ id: "yo", nombre: "Yo Mismo" }], "yo")[0]).toMatchObject({ clase: "mencion", yo: true });
  });
  it("un nombre dentro de otro: gana el largo", () => {
    const x = troceaCuerpo("@Ana Prueba Dos", [ana, { id: "ana3", nombre: "Ana Prueba Dos" }], "yo");
    expect(x).toEqual([{ clase: "mencion", texto: "@Ana Prueba Dos", id: "ana3", yo: false }]);
  });
  it("10.000 letras difíciles se trocean al momento", () => {
    for (const c of ["https://ejemplo.test/" + ")".repeat(9979), "@".repeat(10000), "https://".repeat(1250)]) {
      const t0 = performance.now();
      expect(pega(troceaCuerpo(c, [ana], "yo"))).toBe(c);
      expect(performance.now() - t0).toBeLessThan(500);
    }
  });
});

describe("@ al escribir", () => {
  it("encuentra la mención en curso, y no confunde un correo", () => {
    expect(mencionEnCurso("hola @ana p", 11)).toEqual({ desde: 5, consulta: "ana p" });
    expect(mencionEnCurso("@", 1)).toEqual({ desde: 0, consulta: "" });
    expect(mencionEnCurso("correo@ejemplo", 14)).toBeNull();
    expect(mencionEnCurso("@ana\notra", 9)).toBeNull();
    expect(mencionEnCurso("sin nada", 8)).toBeNull();
  });
  it("una mención terminada no está en curso, esté donde esté el cursor", () => {
    const una = [{ id: "ana", nombre: "Ana" }, { id: "ap", nombre: "Ana Prueba" }];
    for (const s of ["@Ana Prueba", "@Ana Prueba ", "@Ana Prueba m", "@Ana Prueba, hola"]) {
      for (let n = 0; n <= s.length; n++) expect(mencionEnCurso(s, n, una)).toBeNull();
    }
    expect(mencionEnCurso("@Ana Pruebas", 12, una.slice(1))).toEqual({ desde: 0, consulta: "Ana Pruebas" });
    expect(mencionEnCurso("@Ana Prueb", 10, una.slice(1))).toEqual({ desde: 0, consulta: "Ana Prueb" });
  });
  it("un nombre escrito a mano es de alguien solo si no hay duda", () => {
    expect(nombreEscritoAMano("@beto animas ", 13, [], GENTE, "yo")).toMatchObject({ desde: 0, hasta: 12, persona: { id: "beto" } });
    expect(nombreEscritoAMano("@beto animas", 12, [], GENTE, "yo")).toBeNull();
    expect(nombreEscritoAMano("@ana prueba ", 12, [], GENTE, "yo")).toBeNull();
    expect(nombreEscritoAMano("a@beto animas ", 14, [], GENTE, "yo")).toBeNull();
  });
  it("filtra sin acentos, sin mí y sin quien se fue; los repetidos salen los dos, con su tienda", () => {
    expect(filtraPersonas("ana", GENTE, { yo: "yo" }).map(detalleDePersona)).toEqual(["Tienda Norte", "Tienda Sur"]);
    expect(filtraPersonas("animas", GENTE, { yo: "yo" }).map((p) => p.id)).toEqual(["beto"]);
    expect(filtraPersonas("", GENTE, { yo: "yo" }).map((p) => p.id)).toEqual(["ana", "ana2", "beto"]);
    expect(filtraPersonas("fue", GENTE, { yo: "yo" })).toEqual([]);
    expect(filtraPersonas("ana", GENTE, { yo: "yo", sin: ["ana"] }).map((p) => p.id)).toEqual(["ana2"]);
  });
  it("pone el nombre en su sitio y solo manda los ids que siguen escritos", () => {
    const r = ponMencion("oye @an mira", 4, 7, "Ana Prueba");
    expect(r).toEqual({ texto: "oye @Ana Prueba mira", cursor: 16 });
    // Lo que sigue al cursor y no es del nombre se queda: nunca se borra texto de quien escribe.
    expect(ponMencion("oye @anita mira", 4, 7, "Ana Prueba").texto).toBe("oye @Ana Prueba ita mira");
    expect(ponMencion("oye @ana mira", 4, 7, "Ana Prueba")).toEqual(r);
    const elegidas = [{ id: "ana", nombre: "Ana Prueba" }, { id: "beto", nombre: "Beto Ánimas" }];
    expect(mencionesDelTexto(r.texto, elegidas)).toEqual(["ana"]);
    expect(mencionesDelTexto("nada", elegidas)).toEqual([]);
  });
  it("dos personas con el mismo nombre: van tantas como veces esté escrito, la última elegida primero", () => {
    const dos = [{ id: "ana", nombre: "Ana Prueba" }, { id: "ana2", nombre: "Ana Prueba" }];
    expect(mencionesDelTexto("@Ana Prueba", dos)).toEqual(["ana2"]);
    expect(mencionesDelTexto("@Ana Prueba y @Ana Prueba", dos)).toEqual(["ana", "ana2"]);
  });
});

describe("Ctrl+K", () => {
  const publico = (id: string, mas: Partial<Conversacion> = {}): Conversacion => ({ id, tipo: "canal", privado: false, nombre: id, tema: null, descripcion: null, es_general: false, solo_admin_publica: false, creado_en: "", archivado_en: null, ...mas });
  const a = {
    filas: [fila("ventas", { ultimo_seq: 3 }), fila("bodega", { ultimo_seq: 1, sin_leer: 1 }), fila("d1", { tipo: "directo", nombre: null, miembros: ["yo", "beto"], ultimo_seq: 9 }), fila("viejo", { archivado: true })],
    publicos: [publico("ventas"), publico("ventas-sur"), publico("ventas-cerrado", { archivado_en: "x" })], personas: GENTE, yo: "yo", nombre,
  };
  it("sin escribir: lo nuevo y después lo reciente", () => {
    expect(saltos("", a).map((s) => s.id)).toEqual(["bodega", "d1", "ventas"]);
  });
  it("escribiendo: canales míos, los que puedo ver y personas sin directo, sin repetir", () => {
    expect(saltos("ven", a).map((s) => s.clase + ":" + s.id)).toEqual(["conversacion:ventas", "canal:ventas-sur"]);
    expect(saltos("#sur", a).map((s) => s.id)).toEqual(["ventas-sur"]);
    expect(saltos("beto", a).map((s) => s.clase)).toEqual(["conversacion"]);
    expect(saltos("ana", a).map((s) => s.clase + ":" + s.id)).toEqual(["persona:ana", "persona:ana2"]);
    expect(saltos("zzz", a)).toEqual([]);
  });
});

describe("canales y permisos de pantalla", () => {
  it("el nombre se pone en su forma al teclear y dice qué falla", () => {
    expect(formaDeCanal(" Ventas  Norte")).toBe("ventas-norte");
    expect(fallaElNombreDeCanal("ventas-norte")).toBeNull();
    expect(fallaElNombreDeCanal("")).toBe("vacio");
    expect(fallaElNombreDeCanal("a".repeat(81))).toBe("largo");
    expect(fallaElNombreDeCanal("a".repeat(80))).toBeNull();
    expect(fallaElNombreDeCanal("ventas!")).toBe("letras");
    expect(fallaElNombreDeCanal("-ventas")).toBe("letras");
    expect(fallaElNombreDeCanal("ventas", ["ventas"])).toBe("repetido");
  });
  it("en un grupo caben ocho personas más", () => { expect([cabenMas(0), cabenMas(8), cabenMas(20)]).toEqual([8, 0, 0]); });
  it("por qué no sale el cuadro de escribir", () => {
    const m = (f: FilaDeResumen | null, ficha: { archivado_en: string | null; solo_admin_publica: boolean } | null, soyAdmin = false) => motivoSinEscribir({ ficha, fila: f, soyAdmin, yo: "yo", personas });
    expect(m(fila("a"), { archivado_en: null, solo_admin_publica: false })).toBeNull();
    expect(m(fila("a"), { archivado_en: null, solo_admin_publica: true })).toBe("anuncios");
    expect(m(fila("a"), { archivado_en: null, solo_admin_publica: true }, true)).toBeNull();
    expect(m(fila("a", { archivado: true }), null)).toBe("archivado");
    expect(m(null, { archivado_en: null, solo_admin_publica: false })).toBe("no-miembro");
    expect(m(fila("d", { tipo: "directo", miembros: ["yo", "fue"] }), null)).toBe("sin-personas");
    expect(m(fila("d", { tipo: "directo", miembros: ["yo", "ana"] }), null)).toBeNull();
  });
  it("cada nivel de avisos se dice en los dos idiomas, y «predeterminado» explica qué es según la conversación", () => {
    for (const n of NIVELES_DE_AVISOS) {
      expect(nombreDelNivel(n, (en) => en)).not.toBe(nombreDelNivel(n, t));
      expect(explicaElNivel(n, "canal", (en) => en)).not.toBe(explicaElNivel(n, "canal", t));
    }
    expect(explicaElNivel("predeterminado", "canal", t)).toMatch(/^En los canales.*solo cuando te mencionan/);
    expect(explicaElNivel("predeterminado", "directo", t)).toMatch(/^En los mensajes directos.*todos los mensajes/);
  });
  it("cada código de error se dice en los dos idiomas", () => {
    // Una base sin la 448 todavía lo contesta: no hay nada que aceptar, así que el texto no puede mandarlo.
    for (const lang of ["es", "en"] as const) expect(textoDeError("falta-aviso", (en, es) => (lang === "es" ? es : en))).not.toMatch(/acept|accept|aviso|notice/i);
    for (const c of ["sin-permiso", "falta-aviso", "no-disponible", "no-valido", "ya-existe", "muy-seguido", "sin-conexion"] as const) {
      expect(textoDeError(c, (en) => en)).not.toBe(textoDeError(c, t));
    }
  });
});
