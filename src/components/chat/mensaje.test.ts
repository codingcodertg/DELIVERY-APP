import { createElement, type ComponentProps, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SIN_PARTE_2, type Mensaje } from "@/lib/chat/contrato";
import { metaDeRegistros, type Registro } from "@/lib/chat/registros";
import { PrefsConIdioma } from "@/lib/prefs";
import { ProveedorDelEntorno, type Entorno } from "./Comunes";
import { estadoInicial } from "./estado/reductor";
import { alMantener, Edicion, MensajeEnLista, puedoEditar, Saliendo, tragaElClic, ultimoEditable, type Acciones, type Dedo, type Permisos } from "./Mensaje";
import { ProveedorDeRegistros } from "./registros/useRegistros";

vi.mock("next/navigation", () => ({ usePathname: () => "/home/chat" }));

/** Un clic o un toque que llega a la ventana: ¿sigue su camino? */
function manda(w: EventTarget, tipo: string) {
  const e = new Event(tipo, { cancelable: true }), frena = vi.spyOn(e, "stopPropagation");
  w.dispatchEvent(e);
  return { prevenido: e.defaultPrevented, frenado: frena.mock.calls.length > 0 };
}
const TRAGADO = { prevenido: true, frenado: true }, PASA = { prevenido: false, frenado: false };

describe("el clic de soltar tras mantener pulsado", () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  it("se traga el primero y solo el primero", () => {
    const w = new EventTarget();
    tragaElClic(w as Window);
    expect([manda(w, "click"), manda(w, "click")]).toEqual([TRAGADO, PASA]);
  });
  it("tampoco pasa el «mousedown» de antes, que cerraría la hoja recién abierta por el velo; el del toque siguiente, sí", () => {
    const w = new EventTarget();
    tragaElClic(w as Window);
    expect([manda(w, "mousedown"), manda(w, "click"), manda(w, "mousedown")]).toEqual([TRAGADO, TRAGADO, PASA]);
  });
  it("si no llegó ninguno, el toque siguiente funciona normal", () => {
    const w = new EventTarget();
    tragaElClic(w as Window);
    expect([manda(w, "pointerdown"), manda(w, "click")]).toEqual([PASA, PASA]);
  });
  it("escucha en captura y no deja nada puesto", () => {
    const puestas = new Set<string>(), w = {
      addEventListener: (tipo: string, _f: unknown, o: { capture: boolean }) => { puestas.add(tipo + o.capture); },
      removeEventListener: (tipo: string, _f: unknown, o: { capture: boolean }) => { puestas.delete(tipo + o.capture); },
    };
    const pon = vi.spyOn(w, "addEventListener");
    tragaElClic(w as unknown as Window);
    expect([...puestas]).toEqual(["mousedowntrue", "clicktrue", "pointerdowntrue"]);
    (pon.mock.calls[1][1] as (e: Event) => void)(new Event("click"));
    expect(puestas.size).toBe(0);
  });

  function mantiene() {
    vi.useFakeTimers();
    const w = new EventTarget(), abre = vi.fn(), d: Dedo = { x: 0, y: 0 };
    vi.stubGlobal("window", w);
    const m = alMantener(d, abre);
    m.onPointerDown({ pointerType: "touch", target: { closest: () => null }, clientX: 5, clientY: 5 } as unknown as React.PointerEvent);
    return { w, abre, m };
  }
  it("mantener pulsado abre y se traga el clic de soltar", () => {
    const { w, abre, m } = mantiene();
    vi.runAllTimers(); m.onPointerUp();
    expect(abre).toHaveBeenCalledTimes(1);
    expect([manda(w, "click"), manda(w, "click")]).toEqual([TRAGADO, PASA]);
  });
  it("sobre un botón del mensaje no abre; sobre la ficha de una orden o una ruta, sí", () => {
    vi.useFakeTimers();
    const prueba = (esFicha: boolean) => {
      const w = new EventTarget(), abre = vi.fn();
      vi.stubGlobal("window", w);
      const boton = { matches: (s: string) => esFicha && s === "[data-ficha]" };
      alMantener({ x: 0, y: 0 }, abre).onPointerDown({ pointerType: "touch", target: { closest: () => boton }, clientX: 5, clientY: 5 } as unknown as React.PointerEvent);
      vi.runAllTimers();
      return { abre: abre.mock.calls.length, clic: manda(w, "click") };
    };
    expect(prueba(false)).toEqual({ abre: 0, clic: PASA });
    expect(prueba(true)).toEqual({ abre: 1, clic: TRAGADO });
  });
  it("un toque corto o rodar ni abre ni se traga nada", () => {
    for (const suelta of [(m: ReturnType<typeof alMantener>) => m.onPointerUp(), (m: ReturnType<typeof alMantener>) => m.onPointerMove({ clientX: 5, clientY: 40 } as React.PointerEvent)]) {
      const { w, abre, m } = mantiene();
      suelta(m); vi.runAllTimers();
      expect(abre).not.toHaveBeenCalled();
      expect(manda(w, "click")).toEqual(PASA);
    }
  });
});

describe("mi último mensaje editable", () => {
  const msj = (seq: number, mas: Partial<Mensaje> = {}): Mensaje => ({
    id: "m" + seq, seq, conversacion_id: "c", autor_id: "yo", autor_nombre: "Ana Prueba", cuerpo: "hola " + seq, hilo_de: null, tambien_al_canal: false,
    menciones: [], mencion_masiva: null, tipo: "normal", meta: {}, creado_en: "2026-12-26T12:00:00Z", editado_en: null, borrado_en: null, ...mas,
  });
  const P: Permisos = { archivada: false, puedoPublicar: true, soyMiembro: true, puedoResponder: true };
  const ultimo = (de: Mensaje[], p: Partial<Permisos> = {}) => ultimoEditable(de, "yo", { ...P, ...p })?.id;
  it("el más nuevo mío, saltando los de otros y los del sistema", () => {
    expect(ultimo([msj(1), msj(2), msj(3, { autor_id: "carla" }), msj(4, { tipo: "sistema" })])).toBe("m2");
    expect(ultimo([msj(1, { autor_id: "carla" })])).toBeUndefined();
    expect(ultimo([])).toBeUndefined();
  });
  it("en un hilo: mi última respuesta, o la raíz si es mía y no hay otra", () => {
    const deOtra = msj(2, { hilo_de: "m1", autor_id: "carla" });
    expect(ultimo([msj(1), deOtra])).toBe("m1");
    expect(ultimo([msj(1), msj(3, { hilo_de: "m1" }), deOtra])).toBe("m3");
  });
  it("archivada o sin ser miembro, ninguno; sin poder publicar, solo lo que no salió en la línea principal", () => {
    expect([ultimo([msj(1)], { archivada: true }), ultimo([msj(1)], { soyMiembro: false })]).toEqual([undefined, undefined]);
    const de = [msj(1), msj(2, { hilo_de: "m1" }), msj(3, { hilo_de: "m1", tambien_al_canal: true })];
    expect(ultimo(de, { puedoPublicar: false })).toBe("m2");
    expect(puedoEditar(de[0], "yo", { ...P, puedoPublicar: false })).toBe(false);
  });
});

describe("un mensaje con órdenes o rutas", () => {
  const REGISTROS: Registro[] = [{ t: "orden", id: "00000000-0000-4000-8000-000000000001" }, { t: "ruta", chofer: "00000000-0000-4000-8000-000000000002", dia: "2026-12-27" }];
  const FRASE = "Compartió registros del hub";
  const m = (cuerpo: string, meta: Record<string, unknown> = metaDeRegistros(REGISTROS)): Mensaje => ({
    id: "m1", seq: 1, conversacion_id: "c", autor_id: "yo", autor_nombre: "Ana Prueba", cuerpo, hilo_de: null, tambien_al_canal: false,
    menciones: [], mencion_masiva: null, tipo: "normal", meta, creado_en: "2026-12-26T12:00:00Z", editado_en: null, borrado_en: null,
  });
  const entorno = { chat: { estado: { ...estadoInicial("yo"), capacidades: SIN_PARTE_2 }, hace: {} }, yo: "yo", telefono: false, nombreDe: () => "Ana Prueba" } as unknown as Entorno;
  const pinta = (que: ReactNode) => renderToStaticMarkup(createElement(PrefsConIdioma, { lang: "es" } as ComponentProps<typeof PrefsConIdioma>,
    createElement(ProveedorDelEntorno, { value: entorno }, createElement(ProveedorDeRegistros, null, que))));
  const enLista = (x: Mensaje) => pinta(createElement(MensajeEnLista, { m: x, cabeza: true, resaltado: false, conTab: true, a: { acciones: () => [], reacciono: false } as unknown as Acciones }));
  const fichas = (html: string) => [...html.matchAll(/data-ficha="(\w+)" data-estado="([\w-]+)"/g)].map((x) => x[1] + " " + x[2]);

  it("solo registros: las fichas, sin la frase", () => {
    const html = enLista(m(FRASE));
    expect(fichas(html)).toEqual(["orden cargando", "ruta cargando"]);
    expect(html).not.toContain(FRASE);
  });
  it("con texto, el texto y las fichas; la frase sin registros es un mensaje normal; de meta no sale nada más", () => {
    const html = enLista(m("¿Ya quedó?", { ...metaDeRegistros(REGISTROS.slice(0, 1)), otra: "no-debe-salir" }));
    expect(html).toContain("¿Ya quedó?");
    expect(fichas(html)).toEqual(["orden cargando"]);
    expect(html).not.toContain("no-debe-salir");
    expect(enLista(m(FRASE, {}))).toContain(FRASE);
  });
  it("también mientras sale y si no salió", () => {
    for (const estado of ["enviando", "fallo"] as const) {
      const html = pinta(createElement(Saliendo, { p: { id: "p", conversacion_id: "c", cuerpo: FRASE, menciones: [], creado_en: "2026-12-26T12:00:00Z", estado, codigo: null, registros: REGISTROS } }));
      expect(fichas(html)).toHaveLength(2);
      expect(html).not.toContain(FRASE);
    }
  });
  it("editar uno de solo registros empieza en blanco, y se puede guardar así", () => {
    const html = pinta(createElement(Edicion, { m: m(FRASE), candidatos: [], onCerrar: () => {} }));
    expect(html).toMatch(/<textarea[^>]*><\/textarea>/);
    expect(html).not.toContain("disabled");
  });
});
