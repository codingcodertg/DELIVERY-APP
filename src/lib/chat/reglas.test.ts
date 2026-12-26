import { describe, expect, it } from "vitest";
import { LARGO_MAXIMO_DE_MENSAJE } from "./contrato";
import { LARGO_DEL_AVISO, MAXIMO_EN_UNA_LISTA, leeAccionDeConversacion, leeAccionDeMensaje, leeEnvio, textoDelAviso } from "./reglas";

const id = (n: number) => "00000000-0000-0000-0000-" + String(n).padStart(12, "0");
const C = id(1), M = id(2);

describe("el texto del aviso", () => {
  const base = { conversacion_id: C, mensaje_id: M, autor: "Ana Prueba", cuerpo: "Hola", tipo: "directo" as const, nombre: null, es: true };
  it("directo: quién y el principio; canal: además #canal; un grupo no lleva nombre", () => {
    expect(textoDelAviso(base, true)).toEqual({
      title: "Ana Prueba", body: "Hola", url: `/home/chat?c=${C}&m=${M}`, tag: "chat:" + C, data: { kind: "chat", c: C, m: M },
    });
    expect(textoDelAviso({ ...base, tipo: "canal", nombre: "ventas" }, true).title).toBe("Ana Prueba · #ventas");
    expect(textoDelAviso({ ...base, tipo: "grupo" }, true).title).toBe("Ana Prueba");
  });
  it("sin saltos de línea y con 140 caracteres como mucho, sin partir un emoji", () => {
    expect(textoDelAviso({ ...base, cuerpo: "uno\n\n  dos\ttres" }, true).body).toBe("uno dos tres");
    const largo = [...textoDelAviso({ ...base, cuerpo: "😀".repeat(300) }, true).body];
    expect(largo.length).toBe(LARGO_DEL_AVISO);
    expect(largo.slice(0, -1).every((x) => x === "😀")).toBe(true);
    expect(textoDelAviso({ ...base, cuerpo: "a".repeat(140) }, true).body).toBe("a".repeat(140));
  });
  it("con el texto apagado, ni una palabra del mensaje, en el idioma de quien lo recibe", () => {
    const es = textoDelAviso({ ...base, cuerpo: "secreto" }, false), en = textoDelAviso({ ...base, cuerpo: "secreto", es: false }, false);
    expect([es.body, en.body]).toEqual(["Mensaje nuevo", "New message"]);
    expect(JSON.stringify([es, en])).not.toContain("secreto");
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
  it("mensajes: solo editar y borrar", () => {
    expect(leeAccionDeMensaje({ accion: "borrar", id: M, cuerpo: "x" })).toEqual({ accion: "borrar", id: M });
    expect(leeAccionDeMensaje({ accion: "editar", id: M, cuerpo: " a ", menciones: [C] })).toEqual({ accion: "editar", id: M, cuerpo: "a", menciones: [C] });
    for (const mal of [{ accion: "editar", id: M, cuerpo: "" }, { accion: "editar", id: M, cuerpo: "a", menciones: ["x"] }, { accion: "restaurar", id: M }, { accion: "borrar", id: "x" }]) {
      expect(leeAccionDeMensaje(mal)).toBeNull();
    }
  });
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
