import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SIN_PARTE_2, type FilaDeResumen } from "@/lib/chat/contrato";
import { claveDe, huella } from "@/lib/chat/secciones";
import { PrefsConIdioma } from "@/lib/prefs";
import { MenuDeFila } from "../AvisosPorCanal";
import { BarraLateral } from "../BarraLateral";
import { ProveedorDelEntorno, type Entorno } from "../Comunes";
import { estadoInicial, reductor } from "../estado/reductor";

vi.mock("next/navigation", () => ({ usePathname: () => "/home/chat" }));
afterEach(() => vi.unstubAllGlobals());

const fila = (id: string, mas: Partial<FilaDeResumen> = {}): FilaDeResumen => ({
  conversacion_id: id, tipo: "canal", privado: false, nombre: id, tema: null, es_general: false, archivado: false, miembros: null, avisos: "predeterminado", silenciado: false,
  destacado: false, seccion: null, oculto: false, leido_hasta: 0, ultimo_seq: 1, ultimo_en: null, sin_leer: 0, menciones: 0, ...mas,
});
const FILAS = [fila("general", { es_general: true }), fila("ventas", { destacado: true, seccion: "Obras", sin_leer: 2 }), fila("norte", { seccion: "Obras" }), fila("sur", { seccion: "Obras", sin_leer: 1 }), fila("ana", { tipo: "directo", seccion: "Clientes" })];
function pinta(que: React.ReactElement, telefono = false) {
  const estado = [{ t: "resumen", filas: FILAS } as const, { t: "capacidades", hay: { ...SIN_PARTE_2, hilos: true, reacciones: true, archivos: true, buscar: true } } as const].reduce(reductor, estadoInicial("yo"));
  const entorno = { chat: { estado, hace: {} }, yo: "yo", soyAdmin: false, vistaAdmin: false, telefono, nombreDe: (x: string) => x, nombreDeFila: (f: FilaDeResumen) => f.nombre } as unknown as Entorno;
  return renderToStaticMarkup(createElement(PrefsConIdioma, { lang: "es" } as ComponentProps<typeof PrefsConIdioma>, createElement(ProveedorDelEntorno, { value: entorno }, que)));
}
const enOrden = (html: string, xs: string[]) => { const donde = xs.map((x) => html.indexOf(x)); expect(donde).not.toContain(-1); expect(donde).toEqual([...donde].sort((a, b) => a - b)); };
const veces = (html: string, id: string) => html.split(`title="${id}" `).length - 1;

describe("la barra lateral, pintada", () => {
  it("Hilos, No leídos, Favoritos, mis secciones, Canales y Mensajes directos; cada conversación una sola vez", () => {
    const html = pinta(createElement(BarraLateral, { abierta: null }));
    enOrden(html, [">Hilos<", ">No leídos<", "Favoritos</h3>", ">Clientes<", ">Obras<", "Canales</h3>", "Mensajes directos</h3>"]);
    for (const f of FILAS) expect(veces(html, f.conversacion_id), f.conversacion_id).toBe(1);
    expect(html).toContain("2 conversaciones con algo nuevo");
    expect(html).not.toContain("Escríbele a alguien");   // el directo está, en su sección
    expect(html.split("Opciones de la sección ").length).toBeGreaterThan(2);
  });
  it("en el teléfono, «Sin leer» va entre No leídos y las secciones, y tampoco se repite nada", () => {
    const html = pinta(createElement(BarraLateral, { abierta: null }), true);
    enOrden(html, [">No leídos<", "Sin leer</h3>", ">Clientes<", ">Obras<", "Canales</h3>"]);
    expect(html).not.toContain("Favoritos</h3>");
    for (const f of FILAS) expect(veces(html, f.conversacion_id), f.conversacion_id).toBe(1);
  });
  it("«No leídos» se marca cuando es la vista abierta", () => {
    const enlace = (enNoLeidos: boolean) => /<a href="[^"]*v=noleidos"[^>]*>/.exec(pinta(createElement(BarraLateral, { abierta: null, enNoLeidos })))![0];
    expect(enlace(true)).toContain('aria-current="page"');
    expect(enlace(false)).not.toContain("aria-current");
  });
  it("plegada en este aparato: queda la cabecera y lo que tiene algo nuevo; con el almacén prohibido, todo abierto", () => {
    vi.stubGlobal("window", { localStorage: { getItem: (k: string) => (k === claveDe("yo") ? JSON.stringify({ v: 2, orden: [huella("obras")], plegadas: [huella("obras")] }) : null) } });
    const html = pinta(createElement(BarraLateral, { abierta: null }));
    enOrden(html, [">Obras<", ">Clientes<"]);
    expect([veces(html, "norte"), veces(html, "sur")]).toEqual([0, 1]);
    expect(html).toContain('aria-expanded="false" aria-controls=');
    vi.stubGlobal("window", { get localStorage() { throw new Error("prohibido"); } });
    expect(veces(pinta(createElement(BarraLateral, { abierta: null })), "norte")).toBe(1);
  });
  it("sin recordar (la página de piezas), al pintar no se toca el almacén; sin decir nada, se lee", () => {
    const toca = vi.fn(() => { throw new Error("no debía"); });
    vi.stubGlobal("window", { get localStorage() { return toca(); } });
    expect(veces(pinta(createElement(BarraLateral, { abierta: null, recuerda: false })), "norte")).toBe(1);
    expect(toca).not.toHaveBeenCalled();
    pinta(createElement(BarraLateral, { abierta: null }));
    expect(toca).toHaveBeenCalled();
  });
  it("el menú de la fila ofrece favoritos y sección, además de los avisos", () => {
    vi.stubGlobal("document", { activeElement: null, documentElement: { getAttribute: () => null } });
    const menu = (c: string) => pinta(createElement(MenuDeFila, { c, en: { x: 0, y: 0 }, onCerrar: () => {}, alMover: () => {} }));
    for (const x of ["Añadir a favoritos", "Mover a sección", "Silenciar"]) expect(menu("norte")).toContain(x);
    expect(menu("ventas")).toContain("Quitar de favoritos");
  });
});
