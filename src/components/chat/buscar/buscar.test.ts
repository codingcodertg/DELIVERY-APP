import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ErrorDeChat, type FuenteDelChat, type ResultadoDeBusqueda } from "@/lib/chat/contrato";
import { fuenteDeMemoria } from "@/lib/chat/fuente-memoria";
import { PrefsConIdioma } from "@/lib/prefs";
import { ProveedorDelEntorno, type Entorno } from "../Comunes";
import type { PropsDeBuscarMensajes } from "../HuecosDeLaParte2";
import { estadoInicial } from "../estado/reductor";
import { creaBuscador, ESPERA_AL_ESCRIBIR_MS, SIN_BUSCAR, type EstadoDeBusqueda } from "./buscador";
import { BuscarMensajes } from "./BuscarMensajes";

const r = (seq: number): ResultadoDeBusqueda => ({ mensaje_id: "m" + seq, conversacion_id: "c", seq, autor_id: "a", autor_nombre: "Ana Prueba", cuerpo: "piso " + seq, creado_en: "2026-12-26T18:00:00Z", hilo_de: null });

describe("cuándo se pregunta y qué respuesta vale", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  const pasa = (ms = ESPERA_AL_ESCRIBIR_MS) => vi.advanceTimersByTimeAsync(ms);
  function monta() {
    let e: EstadoDeBusqueda = SIN_BUSCAR;
    const van: { bien: (l: ResultadoDeBusqueda[]) => void; mal: (e: unknown) => void }[] = [];
    const busca = vi.fn((_q: string, _o: { conversacion_id?: string; antes?: number; limite: number }) => new Promise<ResultadoDeBusqueda[]>((bien, mal) => van.push({ bien, mal })));
    const b = creaBuscador({ busca, alCambiar: (x) => { e = x; }, porPagina: 2 });
    return { b, busca, van, e: () => e, ids: () => e.resultados.map((x) => x.seq) };
  }
  it("una sola vez al parar de escribir, no con cada tecla", async () => {
    const m = monta();
    for (const s of ["p", "pi", "pis", "piso"]) { m.b.escribe(s, null); await pasa(100); }
    expect(m.busca).not.toHaveBeenCalled();
    await pasa();
    expect(m.busca.mock.calls).toEqual([["piso", { limite: 2 }]]);
    m.b.escribe("Piso ", null); await pasa();   // la misma búsqueda
    expect(m.busca).toHaveBeenCalledTimes(1);
  });
  it("con menos de dos letras no se pregunta, y lo que venía de camino ya no vale", async () => {
    const m = monta();
    m.b.escribe("piso", null); await pasa();
    m.b.escribe("p", null);
    m.van[0].bien([r(1)]); await pasa();
    expect([m.e(), m.busca.mock.calls.length]).toEqual([SIN_BUSCAR, 1]);
  });
  it("una respuesta que llega tarde no pisa a la nueva", async () => {
    const m = monta();
    m.b.escribe("piso", null); await pasa();
    m.b.escribe("losa", "c"); await pasa();
    expect(m.busca.mock.calls[1]).toEqual(["losa", { conversacion_id: "c", limite: 2 }]);
    m.van[1].bien([r(9)]); await pasa(0);
    m.van[0].bien([r(1), r(2)]); await pasa(0);
    expect([m.ids(), m.e().de]).toEqual([[9], "losa"]);
  });
  it("por páginas: desde el seq del último, sin repetir, hasta una que no viene llena", async () => {
    const m = monta();
    m.b.escribe("piso", null); await pasa();
    m.van[0].bien([r(9), r(8)]); await pasa(0);
    expect(m.e().hayMas).toBe(true);
    m.b.mas(); m.b.mas();
    expect(m.busca.mock.calls.slice(1)).toEqual([["piso", { antes: 8, limite: 2 }]]);
    m.van[1].bien([r(8), r(7)]); await pasa(0);
    expect([m.ids(), m.e().hayMas]).toEqual([[9, 8, 7], true]);
    m.b.mas(); m.van[2].bien([r(5)]); await pasa(0);
    expect([m.ids(), m.e().hayMas, m.e().fase]).toEqual([[9, 8, 7, 5], false, "lista"]);
    m.b.mas();
    expect(m.busca).toHaveBeenCalledTimes(3);
  });
  it("un fallo se puede reintentar; el de una página no pierde lo que ya había", async () => {
    const m = monta();
    m.b.escribe("piso", null); await pasa();
    m.van[0].mal(new ErrorDeChat("no-disponible")); await pasa(0);
    expect([m.e().fase, m.e().codigo]).toEqual(["fallo", "no-disponible"]);
    m.b.reintenta(); m.van[1].bien([r(9), r(8)]); await pasa(0);
    m.b.mas(); m.van[2].mal(new Error("red")); await pasa(0);
    expect([m.e().fase, m.e().codigo, m.ids()]).toEqual(["fallo-mas", "sin-conexion", [9, 8]]);
    m.b.mas(); m.van[3].bien([r(7)]); await pasa(0);
    expect([m.e().fase, m.ids()]).toEqual(["lista", [9, 8, 7]]);
  });
  it("al cerrar no queda nada en marcha, y se puede volver a empezar con lo mismo", async () => {
    const m = monta();
    m.b.escribe("piso", null); m.b.cierra(); await pasa();
    expect(m.busca).not.toHaveBeenCalled();
    m.b.escribe("piso", null); await pasa();
    expect(m.busca).toHaveBeenCalledTimes(1);
  });
});

it("con la fuente del demo: encuentra sin acentos y se resalta lo mismo que encontró", async () => {
  const f = fuenteDeMemoria({});
  const general = (await f.resumen()).find((x) => x.es_general)!;
  await f.enviar({ id: crypto.randomUUID(), conversacion_id: general.conversacion_id, cuerpo: "La Zanahóriá ya llegó" });
  let e: EstadoDeBusqueda = SIN_BUSCAR;
  const b = creaBuscador({ busca: (q, o) => f.buscar(q, o), alCambiar: (x) => { e = x; }, porPagina: 30, espera: 0 });
  b.escribe("ZANAHORIA lleg", null);
  await vi.waitFor(() => expect(e.fase).toBe("lista"));
  expect(e.resultados.map((x) => x.cuerpo)).toEqual(["La Zanahóriá ya llegó"]);
});

describe("pintado", () => {
  const props: PropsDeBuscarMensajes = { consulta: "", conversacionId: "c", fuente: {} as FuenteDelChat, onIr: () => {}, onCerrar: () => {} };
  const pinta = (p: Partial<ComponentProps<typeof BuscarMensajes>> = {}, lang: "es" | "en" = "es") => renderToStaticMarkup(createElement(PrefsConIdioma, { lang } as ComponentProps<typeof PrefsConIdioma>,
    createElement(ProveedorDelEntorno, { value: { chat: { estado: estadoInicial("yo") } } as Entorno }, createElement(BuscarMensajes, { ...props, ...p }))));
  it("tarjeta con su diálogo, o panel sin él", () => {
    expect(pinta()).toContain('role="dialog"');
    expect(pinta({ forma: "panel" })).not.toContain('role="dialog"');
    for (const s of ["Escribe al menos 2 letras.", "Solo en esta conversación"]) expect(pinta()).toContain(s);
    expect(pinta({}, "en")).toContain("Type at least 2 letters.");
  });
  it("sin conversación abierta no se ofrece «solo en esta»; sin la capacidad, nada", () => {
    expect(pinta({ conversacionId: null })).not.toContain("Solo en esta");
    expect(pinta({ hay: false })).toBe("");
  });
});
