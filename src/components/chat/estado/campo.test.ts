import { describe, expect, it } from "vitest";
import type { Persona } from "@/lib/chat/contrato";
import type { Marca } from "@/lib/chat/formato";
import { mencionesDelTexto } from "@/lib/chat/vista";
import { alElegir, alEscribir, alFormatear, alMoverCursor, alTeclear, alTerminarDeComponer, listaDe, type Contexto, type Elegida, type EstadoDeCampo, type Tecla } from "./campo";

const persona = (id: string, full_name: string, mas: Partial<Persona> = {}): Persona =>
  ({ id, full_name, store: null, role: "sales", title: null, avatar_url: null, left_at: null, ...mas });
const YO = persona("yo", "Yo Mismo"), CARLA = persona("carla", "Carla Muestra"), ANA = persona("ana", "Ana Prueba"), BETO = persona("beto", "Beto Ánimas");
const FUE = persona("fue", "Carla Ausente", { left_at: "2026-01-01T00:00:00Z" });
const GENTE = [YO, CARLA, ANA, BETO, FUE];

/** El campo de mentira: hace lo que haría el navegador con lo que le deja la pieza, y apunta lo que saldría. */
function monta(gente: readonly Persona[] = GENTE, mas: Partial<Contexto> = {}, texto = "", elegidas: Elegida[] = []) {
  const ctx: Contexto = { candidatos: gente, yo: "yo", telefono: false, ...mas };
  let e: EstadoDeCampo = { texto, cursor: texto.length, elegidas, i: 0, cerrada: null };
  const enviados: { texto: string; menciones: string[] }[] = [];
  const pon = (s: string, componiendo = false) => { e = alEscribir(e, e.texto.slice(0, e.cursor) + s + e.texto.slice(e.cursor), e.cursor + s.length, { ...ctx, componiendo }); };
  const c = {
    escribe(s: string) { for (const x of s) pon(x); return c; },
    pega(s: string) { pon(s); return c; },
    /** Selecciona este trozo. */
    marca(s: string) { const i = e.texto.indexOf(s); e = alMoverCursor(e, i, i + s.length); return c; },
    boton(m: Marca) { e = alFormatear(e, m); return c; },
    seleccionado: () => e.texto.slice(e.cursor, e.hasta ?? e.cursor),
    compone(s: string) { for (const x of s) pon(x, true); return c; },
    acaba() { e = alTerminarDeComponer(e, e.texto, e.cursor, ctx); return c; },
    borra(n = 1) { for (; n > 0; n--) e = alEscribir(e, e.texto.slice(0, e.cursor - 1) + e.texto.slice(e.cursor), e.cursor - 1, ctx); return c; },
    /** El cursor detrás de este trozo. */
    va(tras: string) { e = alMoverCursor(e, e.texto.indexOf(tras) + tras.length); return c; },
    alInicio() { e = alMoverCursor(e, 0); return c; },
    alFinal() { e = alMoverCursor(e, e.texto.length); return c; },
    elige(id: string) { e = alElegir(e, gente.find((p) => p.id === id)!); return c; },
    tecla(key: string, m: Omit<Tecla, "key"> = {}) {
      const r = alTeclear(e, { key, ...m }, ctx);
      e = r.estado;
      if (r.hace === "enviar") enviados.push({ texto: e.texto.trim(), menciones: c.menciones() });
      if (key === "Enter" && !r.previene) pon("\n");
      return { hace: r.hace, previene: r.previene, frena: r.frena };
    },
    lista: () => listaDe(e, ctx).gente.map((p) => p.id),
    cual: () => listaDe(e, ctx).cual,
    menciones: () => mencionesDelTexto(e.texto, e.elegidas),
    /** El texto con el cursor pintado. */
    ve: () => e.texto.slice(0, e.cursor) + "|" + e.texto.slice(e.cursor),
    enviados,
  };
  return c;
}
const ELIGE = { hace: "nada", previene: true, frena: false }, NADA = { hace: "nada", previene: false, frena: false }, ENVIA = { hace: "enviar", previene: true, frena: false };

describe("elegir y enviar", () => {
  it("escritorio: @car, Enter elige y cierra, Enter envía con la mención", () => {
    const c = monta().escribe("@car");
    expect(c.lista()).toEqual(["carla"]);
    expect(c.tecla("Enter")).toEqual(ELIGE);
    expect(c.ve()).toBe("@Carla Muestra |");
    expect(c.lista()).toEqual([]);
    expect(c.tecla("Enter")).toEqual(ENVIA);
    expect(c.enviados).toEqual([{ texto: "@Carla Muestra", menciones: ["carla"] }]);
  });
  it("teléfono: Enter elige; con la lista cerrada es un renglón nuevo y no envía", () => {
    const c = monta(GENTE, { telefono: true }).escribe("@car");
    expect(c.tecla("Enter")).toEqual(ELIGE);
    expect([c.ve(), c.lista(), c.menciones()]).toEqual(["@Carla Muestra |", [], ["carla"]]);
    expect(c.tecla("Enter")).toEqual(NADA);
    expect([c.ve(), c.lista(), c.menciones()]).toEqual(["@Carla Muestra \n|", [], ["carla"]]);
    expect(c.enviados).toEqual([]);
  });
  it("Tab elige; con la lista cerrada hace lo del navegador", () => {
    const c = monta().escribe("@car");
    expect(c.tecla("Tab")).toEqual(ELIGE);
    expect([c.ve(), c.lista(), c.menciones()]).toEqual(["@Carla Muestra |", [], ["carla"]]);
    expect(c.tecla("Tab")).toEqual(NADA);
  });
  it.each([false, true])("clic o toque elige y cierra (teléfono: %s)", (telefono) => {
    const c = monta(GENTE, { telefono }).escribe("oye @").elige("beto");
    expect([c.ve(), c.lista(), c.menciones()]).toEqual(["oye @Beto Ánimas |", [], ["beto"]]);
  });
  it("las flechas dan la vuelta y Enter elige la resaltada; al escribir se vuelve a la primera", () => {
    const c = monta().escribe("@");
    expect(c.lista()).toEqual(["ana", "beto", "carla"]);
    expect(c.tecla("ArrowUp")).toEqual(ELIGE);
    expect(c.cual()).toBe(2);
    c.tecla("ArrowDown"); expect(c.cual()).toBe(0);
    c.tecla("ArrowDown"); expect(c.cual()).toBe(1);
    c.escribe("a"); expect(c.cual()).toBe(0);
    c.borra().tecla("ArrowDown"); c.tecla("Enter");
    expect(c.menciones()).toEqual(["beto"]);
    expect(c.tecla("ArrowUp")).toEqual(NADA);
  });
  it("Shift+Enter es siempre un renglón nuevo, también con la lista abierta", () => {
    const c = monta().escribe("hola");
    expect(c.tecla("Enter", { shiftKey: true })).toEqual(NADA);
    c.escribe("@car");
    expect(c.tecla("Enter", { shiftKey: true })).toEqual(NADA);
    expect([c.ve(), c.lista(), c.enviados]).toEqual(["hola\n@car\n|", [], []]);
  });
  it("componiendo, ninguna tecla es nuestra", () => {
    const c = monta().escribe("@car");
    for (const k of ["Tab", "Escape", "ArrowDown", "Enter"]) {
      expect(c.lista()).toEqual(["carla"]);
      expect(c.tecla(k, { componiendo: true })).toEqual(NADA);
    }
    expect([c.menciones(), c.enviados]).toEqual([[], []]);
  });
});

describe("una mención terminada no se vuelve a abrir", () => {
  const elegida = () => { const c = monta().escribe("@car"); c.tecla("Enter"); return c; };
  it("ni al escribir detrás ni al borrarlo", () => {
    const c = elegida(), detras = "m hola, ¿vienes?";
    for (const x of detras) { c.escribe(x); expect(c.lista()).toEqual([]); }
    for (let n = detras.length; n > 0; n--) { c.borra(); expect(c.lista()).toEqual([]); }
    expect(c.ve()).toBe("@Carla Muestra |");
    c.borra(); expect([c.ve(), c.lista(), c.menciones()]).toEqual(["@Carla Muestra|", [], ["carla"]]);
    for (const x of [",", ".", ")", "\n"]) { c.escribe(x); expect([c.lista(), c.menciones()]).toEqual([[], ["carla"]]); c.borra(); }
  });
  it("ni con el cursor en cualquier sitio del nombre: ahí Enter envía", () => {
    const c = elegida().escribe("hola");
    for (const x of ["@", "@Ca", "@Carla", "@Carla ", "@Carla Mu", "@Carla Muestra"]) { c.va(x); expect([x, c.lista()]).toEqual([x, []]); }
    expect(c.va("@Carla").tecla("Enter")).toEqual(ENVIA);
  });
  it("borrar dentro del nombre la reabre, y al reelegir hay una sola mención", () => {
    const c = elegida().borra(2);
    expect([c.ve(), c.lista(), c.menciones()]).toEqual(["@Carla Muestr|", ["carla"], []]);
    c.tecla("Enter");
    expect([c.ve(), c.lista(), c.menciones()]).toEqual(["@Carla Muestra |", [], ["carla"]]);
    c.va("@Car").borra();
    expect([c.ve(), c.lista(), c.menciones()]).toEqual(["@Ca|la Muestra ", ["carla"], []]);
    c.escribe("r"); expect([c.ve(), c.lista(), c.menciones()]).toEqual(["@Car|la Muestra ", [], ["carla"]]);
  });
  it("borrarla entera quita la mención", () => {
    const c = elegida().borra("@Carla Muestra ".length).escribe("hola");
    expect([c.ve(), c.menciones()]).toEqual(["hola|", []]);
  });
  it("editar un mensaje que ya trae menciones no abre nada", () => {
    const c = monta(GENTE, { sale: true }, "hola @Carla Muestra y @Ana Prueba", [{ id: "carla", nombre: "Carla Muestra" }, { id: "ana", nombre: "Ana Prueba" }]);
    expect(c.lista()).toEqual([]);
    for (const x of ["@", "@Carla", "@Carla Muestra", "@Carla Muestra ", " y @", "@Ana", "@Ana Prueba"]) { c.va(x); expect([x, c.lista()]).toEqual([x, []]); }
    c.alFinal(); expect(c.tecla("Enter")).toEqual(ENVIA);
    expect(c.enviados[0].menciones.sort()).toEqual(["ana", "carla"]);
  });
});

describe("el nombre completo escrito a mano", () => {
  it.each(["@carla muestra ", "@Carla Muestra ", "@CARLA MUESTRA "])("«%s» se da por elegida", (s) => {
    const c = monta().escribe(s);
    expect([c.ve(), c.lista(), c.menciones()]).toEqual(["@Carla Muestra |", [], ["carla"]]);
    expect(c.tecla("Enter")).toEqual(ENVIA);
  });
  it("sin su acento también, y lo que lo cierra puede ser un renglón nuevo, un signo o el blanco que ya había detrás", () => {
    expect(monta().escribe("@beto animas ").ve()).toBe("@Beto Ánimas |");
    // La tilde como letra aparte: al ponerlo como es cambia el largo, y el cursor con él.
    expect(monta().escribe("@Beto A" + String.fromCharCode(0x301) + "nimas ").ve()).toBe("@Beto Ánimas |");
    const r = monta().escribe("@carla muestra"); r.tecla("Enter", { shiftKey: true });
    expect([r.ve(), r.menciones()]).toEqual(["@Carla Muestra\n|", ["carla"]]);
    const s = monta().escribe("(@carla muestra)");
    expect([s.ve(), s.menciones()]).toEqual(["(@Carla Muestra)|", ["carla"]]);
    const d = monta(GENTE, {}, " hola").alInicio().escribe("@carla muestra");
    expect([d.ve(), d.menciones()]).toEqual(["@Carla Muestra| hola", ["carla"]]);
  });
  it("pegado de una vez, también", () => {
    const c = monta().pega("@carla muestra, ¿vienes?");
    expect([c.ve(), c.menciones()]).toEqual(["@Carla Muestra, ¿vienes?|", ["carla"]]);
  });
  it("dos con el mismo nombre completo: sigue abierta con las dos y elige quien escribe", () => {
    const c = monta([...GENTE, persona("carla2", "Carla Muestra", { store: "Tienda Sur" })]).escribe("@carla muestra ");
    expect([c.lista(), c.menciones()]).toEqual([["carla", "carla2"], []]);
    c.tecla("ArrowDown"); c.tecla("Enter");
    expect([c.ve(), c.lista(), c.menciones()]).toEqual(["@Carla Muestra |", [], ["carla2"]]);
  });
  it("un nombre que es el principio de otro no se elige solo; el largo sí", () => {
    const gente = [YO, persona("a", "Ana"), persona("al", "Ana López")];
    const c = monta(gente).escribe("@ana ");
    expect([c.lista(), c.menciones()]).toEqual([["a", "al"], []]);
    c.escribe("lopez ");
    expect([c.ve(), c.lista(), c.menciones()]).toEqual(["@Ana López |", [], ["al"]]);
    const d = monta(gente).escribe("@ana "); d.tecla("Enter");
    expect([d.ve(), d.lista(), d.menciones()]).toEqual(["@Ana |", [], ["a"]]);
    // Con «Ana» ya elegida antes, el nombre largo escrito entero sigue siendo la otra.
    d.escribe("y @Ana López ");
    expect([d.lista(), d.menciones().sort()]).toEqual([[], ["a", "al"]]);
    expect(monta(gente).escribe("@ana,").menciones()).toEqual(["a"]);
  });
  it("ni yo ni quien ya no está", () => {
    for (const s of ["@yo mismo ", "@carla ausente "]) { const c = monta().escribe(s); expect([c.ve(), c.lista(), c.menciones()]).toEqual([s + "|", [], []]); }
  });
  it("un nombre suelto que ya estaba en el mensaje no se vuelve mención por escribir detrás", () => {
    const c = monta(GENTE, {}, "@Carla Muestra ya").escribe(" vino ");
    expect(c.menciones()).toEqual([]);
  });
  it("componiendo no se toca el texto; al terminar de componer, sí", () => {
    const c = monta().compone("@carla muestra ");
    expect([c.ve(), c.lista(), c.menciones()]).toEqual(["@carla muestra |", ["carla"], []]);
    c.acaba(); expect([c.ve(), c.lista(), c.menciones()]).toEqual(["@Carla Muestra |", [], ["carla"]]);
  });
});

describe("a quién ofrece y qué sustituye", () => {
  it("dos con el mismo nombre de pila: el blanco no cierra y el apellido filtra", () => {
    const c = monta([...GENTE, persona("carlo", "Carla Otra")]).escribe("@Carla ");
    expect(c.lista()).toEqual(["carla", "carlo"]);
    expect(c.escribe("M").lista()).toEqual(["carla"]);
  });
  it("dos con el mismo nombre completo: al reelegir manda la última", () => {
    const c = monta([...GENTE, persona("carla2", "Carla Muestra")]);
    for (const id of ["carla", "carla2", "carla"]) {
      c.borra(c.ve().length - 1).escribe("@car").elige(id);
      expect([c.ve(), c.menciones()]).toEqual(["@Carla Muestra |", [id]]);
    }
  });
  it.each([
    ["@carla", "@car", "@Carla Muestra |"],
    ["di @carla hola", "@car", "di @Carla Muestra |hola"],
    ["(@carla), hola", "@car", "(@Carla Muestra |), hola"],
    ["@carl@ana", "@ca", "@Carla Muestra |@ana"],
    ["@Cala Muestra hola", "@Ca", "@Carla Muestra |hola"],
    ["@Carla Muestr hola", "@Carla M", "@Carla Muestra |hola"],
    ["@carla hola", "@carla ", "@Carla Muestra |hola"],
  ])("elegir a mitad de lo escrito no deja cola: «%s»", (texto, tras, queda) => {
    const c = monta(GENTE, {}, texto).va(tras);
    expect(c.lista()).toEqual(["carla"]);
    c.tecla("Enter");
    expect([c.ve(), c.lista(), c.menciones()]).toEqual([queda, [], ["carla"]]);
  });
  it.each([
    ["@carrevisa esto", "@car", "@Carla Muestra |revisa esto"],
    ["oye @carmira esto", "@car", "oye @Carla Muestra |mira esto"],
    ["@car, revisa", "@car", "@Carla Muestra |, revisa"],
    ["@car.revisa", "@car", "@Carla Muestra |.revisa"],
    ["@carta para ti", "@car", "@Carla Muestra |ta para ti"],
    ["@Cala para ti", "@Ca", "@Carla Muestra |la para ti"],
  ])("elegir delante de un texto que no es el nombre no lo borra: «%s»", (texto, tras, queda) => {
    const c = monta(GENTE, {}, texto).va(tras);
    expect(c.lista()).toEqual(["carla"]);
    c.tecla("Enter");
    expect([c.ve(), c.lista(), c.menciones()]).toEqual([queda, [], ["carla"]]);
  });
  it("escribir una mención delante de un mensaje ya escrito lo deja entero", () => {
    const c = monta(GENTE, {}, "revisa esto, por favor").alInicio().escribe("@car");
    expect(c.lista()).toEqual(["carla"]);
    c.tecla("Enter");
    expect([c.ve(), c.menciones()]).toEqual(["@Carla Muestra |revisa esto, por favor", ["carla"]]);
    const d = monta(GENTE, {}, "revisa esto").va("revisa ").escribe("@an");
    d.elige("ana");
    expect([d.ve(), d.menciones()]).toEqual(["revisa @Ana Prueba |esto", ["ana"]]);
  });
  it("una segunda mención, y una en medio de un texto largo", () => {
    const c = monta().escribe("@car"); c.tecla("Enter");
    c.escribe("y @an"); expect(c.lista()).toEqual(["ana", "beto"]);
    c.tecla("Enter");
    expect([c.ve(), c.lista(), c.menciones().sort()]).toEqual(["@Carla Muestra y @Ana Prueba |", [], ["ana", "carla"]]);
    const largo = "palabra ".repeat(40);
    const d = monta(GENTE, {}, largo + "FIN  " + largo).va("FIN ").escribe("@bet");
    expect(d.lista()).toEqual(["beto"]);
    d.tecla("Tab");
    expect([d.ve(), d.menciones()]).toEqual([largo + "FIN @Beto Ánimas |" + largo, ["beto"]]);
  });
  it("acentos, varias palabras y guion", () => {
    const gente = [YO, persona("j", "José Ñandú-Prueba de la Muestra"), persona("m", "María-José Ejemplo")];
    const c = monta(gente).escribe("@jose nandu-p");
    expect(c.lista()).toEqual(["j"]);
    c.tecla("Enter");
    expect([c.ve(), c.lista(), c.menciones()]).toEqual(["@José Ñandú-Prueba de la Muestra |", [], ["j"]]);
    const d = monta(gente).escribe("@maria-jose ejemplo ");
    expect([d.ve(), d.menciones()]).toEqual(["@María-José Ejemplo |", ["m"]]);
  });
  it("un correo no es una mención, y el «@» no se busca a más de 60 letras", () => {
    const c = monta().escribe("correo@car");
    expect(c.lista()).toEqual([]);
    expect(c.tecla("Enter")).toEqual(ENVIA);
    const gente = [YO, persona("x", "x".repeat(80))];
    expect(monta(gente).escribe("@" + "x".repeat(59)).lista()).toEqual(["x"]);
    expect(monta(gente).escribe("@" + "x".repeat(60)).lista()).toEqual([]);
  });
  it("un nombre guardado con blancos alrededor cuenta igual", () => {
    const c = monta([YO, persona("c", " Carla Muestra ")]).escribe("@car"); c.tecla("Enter");
    expect([c.escribe("hola").ve(), c.menciones()]).toEqual(["@Carla Muestra hola|", ["c"]]);
  });
});

describe("flecha arriba con el campo vacío: editar mi último mensaje", () => {
  const EDITA = { hace: "editar-ultimo", previene: true, frena: false }, CUADRO = { editaUltimo: true };
  it("recién abierto, tras borrar todo lo escrito y tras cerrar una lista con Esc y borrarla", () => {
    expect(monta(GENTE, CUADRO).tecla("ArrowUp")).toEqual(EDITA);
    const c = monta(GENTE, CUADRO).escribe("hola");
    expect(c.tecla("ArrowUp")).toEqual(NADA);
    c.borra(3); expect(c.tecla("ArrowUp")).toEqual(NADA);
    c.borra(); expect([c.ve(), c.tecla("ArrowUp")]).toEqual(["|", EDITA]);
    c.escribe("@"); c.tecla("Escape");
    expect(c.tecla("ArrowUp")).toEqual(NADA);
    expect(c.borra().tecla("ArrowUp")).toEqual(EDITA);
  });
  it("con algo escrito, aunque sean blancos o el cursor esté al principio, mueve el cursor", () => {
    for (const s of ["hola", " ", "\n", "hola\nadiós"]) {
      const c = monta(GENTE, CUADRO, s);
      expect([s, c.tecla("ArrowUp")]).toEqual([s, NADA]);
      expect([s, c.alInicio().tecla("ArrowUp")]).toEqual([s, NADA]);
    }
  });
  it("con la lista de menciones abierta, elige en la lista", () => {
    const c = monta(GENTE, CUADRO).escribe("@");
    expect([c.tecla("ArrowUp"), c.cual()]).toEqual([ELIGE, 2]);
  });
  it.each(["shiftKey", "ctrlKey", "altKey", "metaKey", "componiendo"])("con %s, no", (m) => {
    expect(monta(GENTE, CUADRO).tecla("ArrowUp", { [m]: true })).toEqual(NADA);
  });
  it("en el teléfono, con archivos, órdenes o rutas por enviar, o donde no se ofrece (al editar), no; y otras teclas tampoco", () => {
    for (const mas of [{ ...CUADRO, telefono: true }, { ...CUADRO, conArchivos: true }, { ...CUADRO, conRegistros: true }, {}, { sale: true }]) expect(monta(GENTE, mas).tecla("ArrowUp")).toEqual(NADA);
    for (const k of ["ArrowDown", "ArrowLeft", "Home"]) expect(monta(GENTE, CUADRO).tecla(k)).toEqual(NADA);
  });
});

describe("Esc", () => {
  const CIERRA = { hace: "nada", previene: true, frena: true };
  it("el primero cierra la lista y el segundo sale, si hay a dónde; si no, es de quien esté por encima", () => {
    const c = monta(GENTE, { sale: true }).escribe("@car");
    expect(c.tecla("Escape")).toEqual(CIERRA);
    expect(c.lista()).toEqual([]);
    expect(c.tecla("Escape")).toEqual({ hace: "salir", previene: true, frena: true });
    const d = monta().escribe("@car"); d.tecla("Escape");
    expect(d.tecla("Escape")).toEqual(NADA);
    expect(d.tecla("Tab")).toEqual(NADA);
    expect(d.tecla("Enter")).toEqual(ENVIA);
    expect(d.enviados).toEqual([{ texto: "@car", menciones: [] }]);
  });
  it("sigue cerrada al mover el cursor, al escribir antes y con un blanco detrás; al cambiar la mención vuelve", () => {
    const c = monta().escribe("@car"); c.tecla("Escape");
    expect(c.va("@c").lista()).toEqual([]);
    c.alInicio().escribe("oye ").alFinal();
    expect([c.ve(), c.lista()]).toEqual(["oye @car|", []]);
    expect(c.escribe(" ").lista()).toEqual([]);
    expect(c.borra().lista()).toEqual([]);
    expect(c.escribe("l").lista()).toEqual(["carla"]);
  });
  it("cierra la de esa mención, no la de otra", () => {
    const c = monta().escribe("@car"); c.tecla("Escape");
    expect(c.escribe("\n@an").lista()).toEqual(["ana", "beto"]);
    expect(c.va("@car").lista()).toEqual([]);
  });
});

describe("formato: los botones, los atajos y las listas", () => {
  const CON = { formato: true }, NUESTRA = { hace: "nada", previene: true, frena: false }, ctrl = { ctrlKey: true }, conMayus = { ctrlKey: true, shiftKey: true };
  it("seleccionar y Ctrl+B: la marca, con lo mismo seleccionado; otra vez la quita, y al escribir se sustituye lo seleccionado", () => {
    const c = monta(GENTE, CON, "un par de cosas").marca("par");
    expect(c.tecla("b", ctrl)).toEqual(NUESTRA);
    expect([c.alFinal().ve(), c.marca("par").seleccionado()]).toEqual(["un *par* de cosas|", "par"]);
    c.tecla("B", { metaKey: true });
    expect([c.seleccionado(), c.alFinal().ve()]).toEqual(["par", "un par de cosas|"]);
  });
  it("abrir la marca, escribir dentro y salir con el mismo atajo; Enter envía el texto con sus marcas", () => {
    const c = monta(GENTE, CON).escribe("hola "); c.tecla("b", ctrl);
    c.escribe("ya"); expect(c.ve()).toBe("hola *ya|*");
    c.tecla("b", ctrl); c.escribe(" voy"); expect(c.ve()).toBe("hola *ya* voy|");
    expect(c.tecla("Enter")).toEqual(ENVIA);
    expect(c.enviados).toEqual([{ texto: "hola *ya* voy", menciones: [] }]);
  });
  it.each([
    ["i", ctrl, "_x_"], ["X", conMayus, "~x~"], ["e", ctrl, "`x`"], ["U", conMayus, "[x](https://)"], ["/", { ...conMayus, code: "Digit7" }, "1. x"], ["(", { ...conMayus, code: "Digit8" }, "- x"], ["9", { ...conMayus, code: "Digit9" }, "> x"],
  ])("Ctrl con «%s»", (k, m, r) => { const c = monta(GENTE, CON, "x").marca("x"); expect(c.tecla(k, m)).toEqual(NUESTRA); expect(c.ve().replace("|", "")).toBe(r); });
  it("no pisa lo que ya hay: Ctrl+K, AltGr, sin Ctrl, componiendo; y sin formato ningún atajo es nuestro", () => {
    const c = monta(GENTE, CON, "x").marca("x");
    for (const [k, m] of [["k", ctrl], ["K", conMayus], ["e", { ctrlKey: true, altKey: true }], ["b", {}], ["B", { shiftKey: true }], ["b", { ctrlKey: true, componiendo: true }], ["B", conMayus], ["7", { ...ctrl, code: "Digit7" }]] as const) expect([k, c.tecla(k, m)]).toEqual([k, NADA]);
    const d = monta(GENTE, {}, "x").marca("x");
    expect(d.tecla("b", ctrl)).toEqual(NADA);
    expect(d.ve()).toBe("|x");
  });
  it("marcar una mención la envuelve entera y sigue siendo una mención", () => {
    const c = monta(GENTE, CON).escribe("@car"); c.tecla("Enter");
    c.marca("Carla").boton("negrita");
    expect([c.alFinal().ve(), c.lista(), c.menciones()]).toEqual(["*@Carla Muestra* |", [], ["carla"]]);
  });
  it("ninguna marca hace perder una mención al enviar", () => {
    for (const m of ["negrita", "cursiva", "tachado", "lista", "numerada", "cita"] as const) {
      const c = monta(GENTE, CON).escribe("@car"); c.tecla("Enter");
      c.marca("@Carla Muestra").boton(m);
      expect([m, c.menciones()]).toEqual([m, ["carla"]]);
    }
  });
  it("lista en el teléfono: Enter la sigue y en un punto vacío la termina", () => {
    const c = monta(GENTE, { ...CON, telefono: true }).boton("lista").escribe("uno");
    expect(c.tecla("Enter")).toEqual(NADA); expect(c.ve()).toBe("- uno\n- |");
    c.escribe("dos"); c.tecla("Enter"); c.tecla("Enter");
    expect(c.ve()).toBe("- uno\n- dos\n|");
    c.tecla("Enter"); expect(c.ve()).toBe("- uno\n- dos\n\n|");
  });
  it("en la computadora la sigue Mayús+Enter; Enter envía, también en una lista", () => {
    const c = monta(GENTE, CON).escribe("1. uno");
    c.tecla("Enter", { shiftKey: true }); expect(c.ve()).toBe("1. uno\n2. |");
    c.escribe("@carla muestra"); c.tecla("Enter", { shiftKey: true });
    expect([c.ve(), c.menciones()]).toEqual(["1. uno\n2. @Carla Muestra\n3. |", ["carla"]]);
    c.escribe("fin"); expect(c.tecla("Enter")).toEqual(ENVIA);
  });
  it("ni al borrar, ni al pegar varios renglones, ni componiendo, ni sin formato se añade una viñeta", () => {
    expect(monta(GENTE, CON, "- uno\nx").borra().ve()).toBe("- uno\n|");
    expect(monta(GENTE, CON, "- uno").pega("\ndos").ve()).toBe("- uno\ndos|");
    expect(monta(GENTE, CON, "- uno").compone("\n").ve()).toBe("- uno\n|");
    const c = monta(GENTE, { telefono: true }, "- uno"); c.tecla("Enter");
    expect(c.ve()).toBe("- uno\n|");
  });
});
