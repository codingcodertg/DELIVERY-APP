import { createElement, type ComponentProps, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SIN_PARTE_2 } from "@/lib/chat/contrato";
import { esSoloRegistros, metaDeRegistros, validaRegistros, type Registro } from "@/lib/chat/registros";
import type { OrdenBreve } from "@/lib/chat/registros-fuente";
import { PrefsConIdioma } from "@/lib/prefs";
import { ProveedorDelEntorno, type Entorno } from "../Comunes";
import { CuadroDeEscribir, type Borrador } from "../CuadroDeEscribir";
import { agrega, alternaMarca, claveDeBusqueda, cuerpoQueSale, cupoDe, diaEnPalabras, entradasDelMas, etiquetaDeOrden, etiquetaDeRuta, etiquetaGenerica, etiquetaLeida, loQueVuelve, quita, type RegistroElegido } from "./elegidos";
import { ElegirOrden } from "./ElegirOrden";
import { ElegirRuta } from "./ElegirRuta";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const en = (x: string) => x, es = (_: string, x: string) => x;
const HOY = "2026-12-27";
const orden = (n: number): RegistroElegido => ({ registro: { t: "orden", id: id(n) }, etiqueta: "Orden " + n });
const ruta = (n: number, dia = HOY): RegistroElegido => ({ registro: { t: "ruta", chofer: id(n), dia }, etiqueta: "Ruta " + n });
const breve = (n: number): OrdenBreve => ({ id: id(n), numero: "DEMO-" + n, codigo: null, cliente: "Cliente Inventado", etapa: "approved", dia: HOY, anulada: false });

describe("lo elegido para un mensaje", () => {
  it("se añade hasta cinco entre órdenes y rutas, sin repetir; al quitar una vuelve a caber otra", () => {
    let l = agrega([], [orden(1), orden(2)]);
    l = agrega(l, [orden(2), ruta(1), ruta(1), ruta(1, "2026-12-28")]);
    expect([l.map((x) => x.etiqueta), cupoDe(l)]).toEqual([["Orden 1", "Orden 2", "Ruta 1", "Ruta 1"], 1]);
    l = agrega(l, [orden(3), orden(4)]);
    expect([l.length, cupoDe(l), l.at(-1)!.etiqueta]).toEqual([5, 0, "Orden 3"]);
    expect(agrega(l, [orden(5)])).toBe(l);
    l = quita(l, "ruta|" + id(1) + "|" + HOY);
    expect([l.length, l.some((x) => x.registro.t === "ruta" && x.registro.dia === HOY)]).toEqual([4, false]);
    l = agrega(l, [orden(5)]);
    expect(l.at(-1)!.etiqueta).toBe("Orden 5");
    // Lo que sale de aquí siempre lo acepta el servidor.
    expect(validaRegistros(l.map((x) => x.registro))).toHaveLength(5);
  });
  it("el mismo id en mayúsculas es el mismo", () => {
    const con = agrega([], [{ registro: { t: "orden", id: "ABCDEF00-0000-4000-8000-000000000001" }, etiqueta: "a" }]);
    expect(agrega(con, [{ registro: { t: "orden", id: "abcdef00-0000-4000-8000-000000000001" }, etiqueta: "b" }])).toBe(con);
  });
});

describe("marcar en la lista de órdenes", () => {
  it("se marca y se desmarca; con el cupo lleno solo se desmarca; la que ya va en el mensaje no se marca", () => {
    const ya = [orden(1), ruta(1), ruta(2)];   // quedan dos
    let m = alternaMarca([], breve(1), ya);
    expect(m).toEqual([]);
    m = alternaMarca(m, breve(2), ya); m = alternaMarca(m, breve(3), ya);
    expect(alternaMarca(m, breve(4), ya)).toBe(m);
    m = alternaMarca(m, breve(2), ya); m = alternaMarca(m, breve(4), ya);
    expect(m.map((x) => x.numero)).toEqual(["DEMO-3", "DEMO-4"]);
  });
  it("con menos de tres letras se piden las recientes, y el «#» no cuenta", () => {
    expect(["", "  ", "ab", "#12", " #ab "].map(claveDeBusqueda)).toEqual(["", "", "", "", ""]);
    expect(claveDeBusqueda("#DM101")).toBe(claveDeBusqueda(" DM101 "));
    expect(claveDeBusqueda("DM101")).not.toBe("");
  });
});

describe("los nombres", () => {
  it("el día cerca de hoy, en palabras; también al cambiar de mes", () => {
    expect([HOY, "2026-12-28", "2026-12-26"].map((d) => diaEnPalabras(d, HOY, es, "es"))).toEqual(["hoy", "mañana", "ayer"]);
    expect(diaEnPalabras("2027-01-01", "2026-12-31", en, "en")).toBe("tomorrow");
    expect(diaEnPalabras("2026-12-20", HOY, en, "en")).toBe("Dec 20");
  });
  it("la orden, la ruta y lo que no se sabe cómo se llamaba", () => {
    expect(etiquetaDeOrden("12345", es)).toBe("Orden 12345");
    expect(etiquetaDeRuta("Bruno Ejemplo", HOY, HOY, es, "es")).toBe("Ruta · Bruno Ejemplo · hoy");
    expect(etiquetaGenerica(orden(1).registro, HOY, en, "en")).toBe("Order");
    expect(etiquetaGenerica(ruta(1).registro, HOY, en, "en")).toBe("Route · today");
  });
});

describe("las entradas del «+»", () => {
  const claves = (o: Parameters<typeof entradasDelMas>[0]) => entradasDelMas(o).map((x) => x.clave + (x.activa ? "" : "!"));
  const lleno = [1, 2, 3, 4, 5].map(orden);
  it("los archivos, si los hay: una en la computadora, tres en el teléfono; orden y ruta, siempre", () => {
    expect(claves({ archivos: true, telefono: false, elegidos: [] })).toEqual(["archivo", "orden", "ruta"]);
    expect(claves({ archivos: true, telefono: true, elegidos: [] })).toEqual(["camara", "fotos", "archivos", "orden", "ruta"]);
    expect(claves({ archivos: false, telefono: true, elegidos: [] })).toEqual(["orden", "ruta"]);
  });
  it("con cinco elegidos se apagan orden y ruta, no los archivos; al quitar uno vuelven", () => {
    expect(claves({ archivos: true, telefono: false, elegidos: lleno })).toEqual(["archivo", "orden!", "ruta!"]);
    expect(claves({ archivos: true, telefono: false, elegidos: quita(lleno, "orden|" + id(3)) })).toEqual(["archivo", "orden", "ruta"]);
  });
});

describe("el cuerpo que sale", () => {
  const uno: Registro[] = [orden(1).registro];
  it("el texto si lo hay; la frase si solo hay registros; nada si solo hay archivos", () => {
    expect(cuerpoQueSale("  mira esto ", uno, "es")).toBe("mira esto");
    const solo = cuerpoQueSale(" \n", uno, "es");
    expect(esSoloRegistros({ cuerpo: solo, meta: metaDeRegistros(uno) })).toBe(true);
    expect(cuerpoQueSale("", uno, "en")).not.toBe(solo);
    expect(cuerpoQueSale("", [], "es")).toBe("");
  });
});

describe("lo que volvió de lo guardado", () => {
  it("toma su nombre al leerse; mientras no llega, si falla o si no la puede ver, se queda el neutro", () => {
    expect(etiquetaLeida({ es: "orden", vista: { ve: true, orden: breve(1) } }, HOY, es, "es")).toBe("Orden DEMO-1");
    expect(etiquetaLeida({ es: "ruta", vista: { ve: true, resumen: { chofer: { id: id(1), nombre: "Bruno Ejemplo" }, dia: HOY, paradas: 2 } } }, HOY, es, "es")).toBe("Ruta · Bruno Ejemplo · hoy");
    for (const x of [{ es: "cargando" }, { es: "fallo" }, { es: "orden", vista: { ve: false } }, { es: "ruta", vista: { ve: false } }] as const) expect(etiquetaLeida(x, HOY, es, "es")).toBeNull();
  });
});

describe("enviar y deshacer", () => {
  const nombre = (r: Registro) => "de " + r.t;
  it("de solo registros vuelven los registros y el cuadro sin texto, nunca la frase", () => {
    const elegidos = [orden(1), ruta(1)], registros = elegidos.map((x) => x.registro);
    const vuelve = loQueVuelve({ cuerpo: cuerpoQueSale("", registros, "es"), registros }, [], nombre);
    expect(vuelve).toEqual({ texto: "", registros: [{ registro: registros[0], etiqueta: "de orden" }, { registro: registros[1], etiqueta: "de ruta" }] });
    // Se envía otra vez igual.
    expect(cuerpoQueSale(vuelve.texto, vuelve.registros.map((x) => x.registro), "es")).toBe(cuerpoQueSale("", registros, "es"));
  });
  it("con texto vuelve el texto; quien escribió la frase a mano, sin registros, la recupera", () => {
    expect(loQueVuelve({ cuerpo: "mira", registros: [orden(1).registro] }, [], nombre).texto).toBe("mira");
    expect(loQueVuelve({ cuerpo: "Compartió una orden" }, [], nombre)).toEqual({ texto: "Compartió una orden", registros: [] });
  });
  it("lo que ya se estaba eligiendo se queda, sin repetir y sin pasar del tope", () => {
    const ahora = [1, 2, 3, 4].map(orden);
    const { registros } = loQueVuelve({ cuerpo: "x", registros: [orden(4).registro, orden(5).registro, orden(6).registro] }, ahora, nombre);
    expect(registros.map((x) => x.etiqueta)).toEqual(["Orden 1", "Orden 2", "Orden 3", "Orden 4", "de orden"]);
  });
});

describe("pintado", () => {
  const entorno = { telefono: false, yo: "yo", chat: { estado: { capacidades: SIN_PARTE_2, personas: new Map() } } } as unknown as Entorno;
  const pinta = (x: ReactNode) => renderToStaticMarkup(createElement(PrefsConIdioma, { lang: "es" } as ComponentProps<typeof PrefsConIdioma>, createElement(ProveedorDelEntorno, { value: entorno }, x)));
  const cuadro = (inicial: Borrador) => pinta(createElement(CuadroDeEscribir, { c: "c", inicial, onCambia: () => {}, candidatos: [], etiqueta: "Mensaje", onEnviar: () => {} }));
  it("el cuadro con solo una orden se puede enviar y cuenta como algo sin guardar; vacío, no", () => {
    const con = cuadro({ texto: "", elegidas: [], registros: [orden(1)] });
    expect(con).toContain('data-registro="orden|' + id(1) + '"');
    expect(con).toContain('aria-label="Quitar Orden 1"');
    expect(con).toContain("data-unsaved");
    expect(con).not.toMatch(/class="chat-enviar" disabled/);
    const sin = cuadro({ texto: "", elegidas: [] });
    expect(sin).not.toMatch(/data-unsaved|data-registro/);
    expect(sin).toMatch(/class="chat-enviar" disabled/);
    expect(sin).toContain('aria-label="Añadir al mensaje"');   // también sin la capacidad de archivos
  });
  it("los selectores, recién abiertos: el foco en su sitio, «Cerrar», y nada que añadir todavía", () => {
    const props = { elegidos: [], onAnade: () => {}, onCerrar: () => {} };
    for (const x of [ElegirOrden, ElegirRuta]) {
      const html = pinta(createElement(x, props));
      for (const y of ["data-foco", 'aria-label="Cerrar"']) expect(html).toContain(y);
      expect(html).toMatch(/data-anadir="true" disabled=""/);
      expect(html).not.toContain("<form");
    }
  });
});
