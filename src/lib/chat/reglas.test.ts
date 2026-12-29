import { describe, expect, it } from "vitest";
import { ARCHIVOS_POR_MENSAJE, LARGO_MAXIMO_DE_MENSAJE, REACCIONES_RAPIDAS, TAMANO_MAXIMO_DE_ARCHIVO, TIPOS_DE_ARCHIVO } from "./contrato";
import { GRUPOS_DE_EMOJI } from "./reacciones";
import { DETALLE_DEL_AVISO, LARGO_DEL_AVISO, MAXIMO_EN_UNA_LISTA, leeAccionDeConversacion, leeAccionDeMensaje, leeEnvio, textoDelAviso } from "./reglas";

const id = (n: number) => "00000000-0000-0000-0000-" + String(n).padStart(12, "0");
const C = id(1), M = id(2);

describe("el texto del aviso", () => {
  const base = { conversacion_id: C, mensaje_id: M, autor: "Ana Prueba", cuerpo: "Hola", tipo: "directo" as const, nombre: null, privado: true, es: true };
  const canal = { ...base, tipo: "canal" as const, nombre: "ventas" };
  const ids = { url: `/home/chat?c=${C}&m=${M}`, tag: "chat:" + C, data: { kind: "chat", c: C, m: M } };

  const neutro = { title: "iFloor Chat", body: "Mensaje nuevo en iFloor Chat" };
  it("enseña el mensaje (el dueño, 2026-12-27)", () => {
    expect(DETALLE_DEL_AVISO).toBe("texto");
    expect(textoDelAviso(base)).toEqual({ title: "Ana Prueba", body: "Hola", neutro, ...ids });
  });
  it("texto: lleva al lado el neutro de siempre, sin una palabra del mensaje, para los teléfonos de antes", () => {
    for (const d of [base, canal, { ...canal, privado: false }, { ...base, es: false }]) {
      const { title, body } = textoDelAviso(d, "neutro");
      expect(textoDelAviso(d, "texto").neutro).toEqual({ title, body });
      expect(textoDelAviso(d, "neutro")).not.toHaveProperty("neutro");
    }
  });
  it("texto: un mensaje de solo archivos lo dice, en el idioma de quien lo recibe", () => {
    for (const cuerpo of ["", "  \n"]) {
      expect(textoDelAviso({ ...base, cuerpo })).toMatchObject({ title: "Ana Prueba", body: "Envió un archivo" });
      expect(textoDelAviso({ ...base, cuerpo, es: false }).body).toBe("Sent a file");
    }
  });
  it("neutro: directo, grupo y canal privado dicen solo que hay un mensaje, en el idioma de quien lo recibe", () => {
    for (const d of [base, { ...base, tipo: "grupo" as const }, canal]) {
      expect(textoDelAviso(d, "neutro")).toEqual({ title: "iFloor Chat", body: "Mensaje nuevo en iFloor Chat", ...ids });
      expect(textoDelAviso({ ...d, es: false }, "neutro").body).toBe("New message in iFloor Chat");
    }
  });
  it("neutro: un canal público dice cuál es; si no se sabe si es privado, no", () => {
    expect(textoDelAviso({ ...canal, privado: false }, "neutro")).toEqual({ title: "#ventas", body: "Mensaje nuevo", ...ids });
    expect(textoDelAviso({ ...canal, privado: false, es: false }, "neutro").body).toBe("New message");
    for (const privado of [null, undefined]) expect(textoDelAviso({ ...canal, privado }, "neutro").title).toBe("iFloor Chat");
  });
  it("neutro: en el aviso entero no aparece el autor, ni un canal privado, ni una palabra del mensaje", () => {
    const d = { autor: "Zutana Inventada", cuerpo: "despido confidencial mañana", nombre: "recorte-secreto" };
    for (const es of [true, false]) {
      for (const x of [{ ...base, ...d }, { ...base, ...d, tipo: "grupo" as const }, { ...canal, ...d }, { ...canal, ...d, privado: undefined }, { ...canal, ...d, privado: false, nombre: "ventas" }]) {
        const todo = JSON.stringify(textoDelAviso({ ...x, es }, "neutro")).toLowerCase();
        for (const palabra of ["zutana", "inventada", "recorte", "secreto", "despido", "confidencial", "mañana"]) expect(todo).not.toContain(palabra);
      }
    }
  });
  it("texto: quién y el principio; en un canal, además #canal; un grupo no lleva nombre", () => {
    expect(textoDelAviso(base, "texto")).toEqual({ title: "Ana Prueba", body: "Hola", neutro, ...ids });
    expect(textoDelAviso(canal, "texto").title).toBe("Ana Prueba · #ventas");
    expect(textoDelAviso({ ...base, tipo: "grupo" }, "texto").title).toBe("Ana Prueba");
  });
  it("texto: sin saltos de línea y con 140 caracteres como mucho, sin partir un emoji", () => {
    expect(textoDelAviso({ ...base, cuerpo: "uno\n\n  dos\ttres" }, "texto").body).toBe("uno dos tres");
    const largo = [...textoDelAviso({ ...base, cuerpo: "😀".repeat(300) }, "texto").body];
    expect(largo.length).toBe(LARGO_DEL_AVISO);
    expect(largo.slice(0, -1).every((x) => x === "😀")).toBe(true);
    expect(textoDelAviso({ ...base, cuerpo: "a".repeat(140) }, "texto").body).toBe("a".repeat(140));
  });
  it("texto, pero sin autor o sin mensaje que enseñar: sale neutro", () => {
    expect(textoDelAviso({ ...base, autor: undefined }, "texto").title).toBe("iFloor Chat");
    expect(textoDelAviso({ ...base, cuerpo: undefined }, "texto").title).toBe("iFloor Chat");
  });
});

describe("la entrada", () => {
  const envio = { conversacion_id: C, id: M, cuerpo: "Hola" };
  it("un envío: normaliza el texto, cuenta por caracteres y no pasa claves desconocidas", () => {
    expect(leeEnvio({ ...envio, cuerpo: "  a\r\nb \n", autor_id: C })).toEqual({ ...envio, cuerpo: "a\nb" });
    expect(leeEnvio({ ...envio, menciones: [C] })).toEqual({ ...envio, menciones: [C] });
    expect(leeEnvio({ ...envio, cuerpo: "😀".repeat(LARGO_MAXIMO_DE_MENSAJE) })).not.toBeNull();
    expect(leeEnvio({ ...envio, menciones: Array(MAXIMO_EN_UNA_LISTA).fill(C) })).not.toBeNull();
  });
  it.each([
    ["vacío", { cuerpo: " \n " }], ["largo", { cuerpo: "a".repeat(LARGO_MAXIMO_DE_MENSAJE + 1) }], ["con un carácter nulo", { cuerpo: "a" + String.fromCharCode(0) + "b" }],
    ["sin texto", { cuerpo: undefined }], ["con texto que no es texto", { cuerpo: ["a"] }],
    ["sin id", { id: undefined }], ["id malo", { id: "x" }], ["id con algo detrás", { id: M + "\n" }], ["conversación mala", { conversacion_id: "1 or 1=1" }],
    ["demasiadas menciones", { menciones: Array(MAXIMO_EN_UNA_LISTA + 1).fill(C) }], ["mención que no es un id", { menciones: ["todos"] }],
    ["menciones que no son lista", { menciones: C }], ["menciones nulas", { menciones: null }],
  ])("rechaza un envío %s", (_n, mal) => expect(leeEnvio({ ...envio, ...mal })).toBeNull());
  it.each([[null], [undefined], ["x"], [7], [[]], [{}]])("los tres rechazan %o", (x) => {
    expect([leeEnvio(x), leeAccionDeMensaje(x), leeAccionDeConversacion(x)]).toEqual([null, null, null]);
  });
  it("mensajes: editar y borrar; otra acción, no", () => {
    expect(leeAccionDeMensaje({ accion: "borrar", id: M, cuerpo: "x" })).toEqual({ accion: "borrar", id: M });
    expect(leeAccionDeMensaje({ accion: "editar", id: M, cuerpo: " a ", menciones: [C] })).toEqual({ accion: "editar", id: M, cuerpo: "a", menciones: [C] });
    for (const mal of [{ accion: "editar", id: M, cuerpo: "" }, { accion: "editar", id: M, cuerpo: "a", menciones: ["x"] }, { accion: "restaurar", id: M }, { accion: "borrar", id: "x" }]) {
      expect(leeAccionDeMensaje(mal)).toBeNull();
    }
  });
  it("un envío de la parte 1 sale con las mismas claves de siempre, aunque lo nuevo venga vacío", () => {
    for (const nada of [{}, { hilo_de: null }, { tambien_al_canal: false }, { adjuntos: [] }, { hilo_de: null, tambien_al_canal: false, adjuntos: [] }]) {
      expect(Object.keys(leeEnvio({ ...envio, ...nada }) ?? {})).toEqual(["conversacion_id", "id", "cuerpo"]);
    }
  });
  it("una respuesta de hilo; «también al canal» solo con hilo", () => {
    expect(leeEnvio({ ...envio, hilo_de: id(9) })).toEqual({ ...envio, hilo_de: id(9) });
    expect(leeEnvio({ ...envio, hilo_de: id(9), tambien_al_canal: true })).toEqual({ ...envio, hilo_de: id(9), tambien_al_canal: true });
    for (const mal of [{ hilo_de: "x" }, { hilo_de: 7 }, { hilo_de: "" }, { tambien_al_canal: true }, { hilo_de: null, tambien_al_canal: true }, { hilo_de: id(9), tambien_al_canal: 1 }, { hilo_de: id(9), tambien_al_canal: null }]) {
      expect(leeEnvio({ ...envio, ...mal }), JSON.stringify(mal)).toBeNull();
    }
  });
  const archivo = { ruta: `${C}/${id(50)}.pdf`, nombre: "plano.pdf", tipo: "application/pdf", tamano: 10 };
  it("con archivos el texto puede ir vacío; sin ellos, no", () => {
    expect(leeEnvio({ ...envio, cuerpo: " ", adjuntos: [{ ...archivo, subido_por: M }] })).toEqual({ ...envio, cuerpo: "", adjuntos: [archivo] });
    expect(leeEnvio({ ...envio, cuerpo: "", adjuntos: [] })).toBeNull();
    expect(leeEnvio({ ...envio, cuerpo: undefined, adjuntos: [archivo] })).toBeNull();
    expect(leeEnvio({ ...envio, cuerpo: "a".repeat(LARGO_MAXIMO_DE_MENSAJE + 1), adjuntos: [archivo] })).toBeNull();
  });
  it("las medidas de una imagen pasan si sirven, y si no hay no aparecen", () => {
    const de = (mas: object) => leeEnvio({ ...envio, adjuntos: [{ ...archivo, ...mas }] })?.adjuntos?.[0];
    expect(de({ ancho: 800, alto: 600 })).toEqual({ ...archivo, ancho: 800, alto: 600 });
    expect(de({ ancho: null, alto: undefined })).toEqual(archivo);
    for (const ancho of [0, -1, 1.5, "800", 100_000]) expect(de({ ancho }), String(ancho)).toBeUndefined();
  });
  it("de 1 a 10 archivos, todos distintos y de cualquier tipo admitido", () => {
    const n = (k: number) => Array.from({ length: k }, (_, i) => ({ ...archivo, ruta: `${C}/${id(100 + i)}.pdf` }));
    expect(leeEnvio({ ...envio, adjuntos: n(ARCHIVOS_POR_MENSAJE) })?.adjuntos).toHaveLength(ARCHIVOS_POR_MENSAJE);
    expect(leeEnvio({ ...envio, adjuntos: n(ARCHIVOS_POR_MENSAJE + 1) })).toBeNull();
    expect(leeEnvio({ ...envio, adjuntos: [archivo, archivo] })).toBeNull();
    for (const tipo of TIPOS_DE_ARCHIVO) expect(leeEnvio({ ...envio, adjuntos: [{ ...archivo, tipo, tamano: TAMANO_MAXIMO_DE_ARCHIVO }] }), tipo).not.toBeNull();
  });
  it.each<[string, unknown]>([
    ["que no es lista", { 0: archivo }], ["nula", null], ["con algo que no es un archivo", ["x"]],
    ...([
      ["de otra conversación", { ruta: `${M}/${id(50)}.pdf` }], ["con ..", { ruta: `${C}/../${M}/${id(50)}.pdf` }], ["sin carpeta", { ruta: id(50) + ".pdf" }],
      ["con otra carpeta dentro", { ruta: `${C}/x/${id(50)}.pdf` }], ["sin extensión", { ruta: `${C}/${id(50)}` }], ["con un nombre que no es un id", { ruta: C + "/plano.pdf" }],
      ["con una dirección", { ruta: "https://x.test/a.pdf" }], ["con ruta que no es texto", { ruta: 7 }],
      ["sin nombre", { nombre: " " }], ["con nombre de 201", { nombre: "a".repeat(201) }], ["con un nulo en el nombre", { nombre: "a" + String.fromCharCode(0) }],
      ["html", { tipo: "text/html" }], ["svg", { tipo: "image/svg+xml" }], ["sin tipo", { tipo: undefined }],
      ["vacío", { tamano: 0 }], ["demasiado grande", { tamano: TAMANO_MAXIMO_DE_ARCHIVO + 1 }], ["con tamaño de texto", { tamano: "10" }], ["con medio byte", { tamano: 1.5 }],
    ] as [string, object][]).map(([n, mal]): [string, unknown] => [n, [{ ...archivo, ...mal }]]),
  ])("rechaza una lista de archivos %s", (_n, adjuntos) => expect(leeEnvio({ ...envio, adjuntos })).toBeNull());

  it("órdenes y rutas compartidas: solo tipo e ids; el texto sigue haciendo falta; una mal formada tira el envío entero", () => {
    const registros = [{ t: "orden", id: id(60) }, { t: "ruta", chofer: id(61), dia: "2026-12-27" }];
    expect(leeEnvio({ ...envio, registros: registros.map((r) => ({ ...r, cliente: "x" })) })).toEqual({ ...envio, registros });
    expect(Object.keys(leeEnvio({ ...envio, registros: [] }) ?? {})).toEqual(["conversacion_id", "id", "cuerpo"]);
    expect(leeEnvio({ ...envio, cuerpo: " ", registros })).toBeNull();
    for (const mal of [null, "x", [{ t: "orden", id: "x" }], [...registros, registros[0]], [registros[0], { t: "ruta", chofer: id(61), dia: "2026-02-30" }]]) {
      expect(leeEnvio({ ...envio, registros: mal }), JSON.stringify(mal)).toBeNull();
    }
  });

  it("reaccionar: un emoji, también compuesto; todo lo que ofrece el selector pasa", () => {
    const del = GRUPOS_DE_EMOJI.flatMap((g) => g.emoji.map(([e]) => e));
    for (const emoji of [...REACCIONES_RAPIDAS, ...del, "👍🏽", "👩🏽‍💻", "👨‍👩‍👧‍👦", "❤️‍🔥", "🏳️‍🌈", "🇲🇽", "1️⃣", "🏴󠁧󠁢󠁥󠁮󠁧󠁿", "❤"]) {
      expect(leeAccionDeMensaje({ accion: "reaccionar", id: M, emoji, cuerpo: "x" }), emoji).toEqual({ accion: "reaccionar", id: M, emoji });
    }
  });
  it.each(["", " ", "a", "7", "#", "ok", "👍 ", " 👍", "👍a", "👍👎", "<b>", "🇲", "👩‍", "😀".repeat(33), "👨" + "‍👨".repeat(20), null, undefined, 7, ["👍"]])(
    "reaccionar rechaza %j", (emoji) => expect(leeAccionDeMensaje({ accion: "reaccionar", id: M, emoji })).toBeNull());
  it("fijar: sí o no, claro, y solo con sus claves", () => {
    for (const fijar of [true, false]) expect(leeAccionDeMensaje({ accion: "fijar", id: M, fijar, c: C })).toEqual({ accion: "fijar", id: M, fijar });
    for (const mal of [{}, { fijar: "true" }, { fijar: 1 }, { fijar: null }, { fijar: true, id: "x" }]) expect(leeAccionDeMensaje({ accion: "fijar", id: M, ...mal })).toBeNull();
  });
  it("reaccionar pide un mensaje", () => expect(leeAccionDeMensaje({ accion: "reaccionar", id: "x", emoji: "👍" })).toBeNull());
  it("abrir un directo: de 1 a 8 personas más", () => {
    const abre = (n: number) => leeAccionDeConversacion({ accion: "abrir_directo", otros: Array.from({ length: n }, (_, i) => id(i)) }) !== null;
    expect([abre(0), abre(1), abre(8), abre(9)]).toEqual([false, true, true, false]);
  });
  it("crear un canal: nombre en minúsculas y válido, y lo que falta, relleno", () => {
    const crea = (mas: object) => leeAccionDeConversacion({ accion: "crear_canal", nombre: " Ventas ", privado: false, ...mas });
    expect(crea({ es_general: true })).toEqual({ accion: "crear_canal", nombre: "ventas", privado: false, descripcion: null, miembros: [] });
    for (const mal of [{ nombre: "con espacios" }, { nombre: "a".repeat(81) }, { nombre: 7 }, { privado: "false" }, { privado: undefined }, { descripcion: "a".repeat(251) }, { miembros: ["x"] }]) {
      expect(crea(mal), JSON.stringify(mal)).toBeNull();
    }
  });
  it("editar un canal: los cambios se arman solo con lo conocido, y alguno tiene que haber", () => {
    const cambia = (cambios: unknown) => { const a = leeAccionDeConversacion({ accion: "editar_canal", conversacion_id: C, cambios }); return a?.accion === "editar_canal" ? a.cambios : null; };
    expect(cambia({ nombre: "Ventas", tema: null, descripcion: "x", privado: true, solo_admin_publica: false, archivado: false, es_general: true, clave: "x" }))
      .toEqual({ nombre: "ventas", tema: null, descripcion: "x", privado: true, solo_admin_publica: false, archivado: false });
    for (const mal of [null, [], {}, { es_general: true }, { privado: "no" }, { archivado: 1 }, { privado: null }, { nombre: null }, { tema: "a".repeat(251) }, { tema: 7 }]) {
      expect(cambia(mal), JSON.stringify(mal)).toBeNull();
    }
  });
  it("miembros, unirse y salir", () => {
    const m = { accion: "miembros", conversacion_id: C };
    expect(leeAccionDeConversacion({ ...m, agregar: [M] })).toEqual({ ...m, agregar: [M], quitar: [] });
    expect(leeAccionDeConversacion({ ...m, quitar: Array(MAXIMO_EN_UNA_LISTA + 1).fill(M) })).toBeNull();
    expect(leeAccionDeConversacion({ accion: "unirse", conversacion_id: C, user_id: M })).toEqual({ accion: "unirse", conversacion_id: C });
    expect(leeAccionDeConversacion({ accion: "salir", conversacion_id: "x" })).toBeNull();
    expect(leeAccionDeConversacion({ accion: "borrar", conversacion_id: C })).toBeNull();
  });
});
