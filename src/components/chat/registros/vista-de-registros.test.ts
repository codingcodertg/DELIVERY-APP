import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { claveDeRegistro, claveDeRuta, metaDeRegistros, type Registro } from "@/lib/chat/registros";
import type { OrdenBreve, OrdenVista, ParadaBreve, ResumenDeRutaVista } from "@/lib/chat/registros-fuente";
import { PrefsConIdioma } from "@/lib/prefs";
import { TarjetasDelMensaje } from "./TarjetasDelMensaje";
import { alGuardarLaEdicion, creaLibreta, diaEnClaro, fichaDe, horasDeParada, palletsDeParada, type Leido } from "./vista-de-registros";

vi.mock("next/navigation", () => ({ usePathname: () => "/home/chat" }));

const id = (n: number) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const O = (n: number): Registro => ({ t: "orden", id: id(n) });
const RUTA = { t: "ruta" as const, chofer: id(90), dia: "2026-12-28" };
const en = (e: string) => e, es = (_: string, s: string) => s;
const HOY = "2026-12-27";
const breve = (n: number, mas: Partial<OrdenBreve> = {}): OrdenBreve => ({ id: id(n), numero: "DEMO-" + n, codigo: "#DM" + n, cliente: "Cliente Inventado", etapa: "ready", dia: HOY, anulada: false, ...mas });
const veo = (n: number): OrdenVista => ({ ve: true, orden: breve(n) });

describe("la libreta", () => {
  /** Una fuente que se contesta a mano, y un «luego» que corre cuando se le dice. */
  function monta() {
    const pedidos: { que: string; ids: string[]; da: (m: Map<string, never>) => void; falla: () => void }[] = [];
    const pide = (que: string, ids: string[]) => new Promise<Map<string, never>>((da, no) => { pedidos.push({ que, ids, da, falla: () => no(new Error("red")) }); });
    const tics: (() => void)[] = [];
    const l = creaLibreta({
      ordenes: (ids) => pide("ordenes", [...ids]) as Promise<Map<string, OrdenVista>>,
      rutas: (refs) => pide("rutas", refs.map((r) => claveDeRuta(r.chofer, r.dia))) as Promise<Map<string, ResumenDeRutaVista>>,
    }, (f) => tics.push(f));
    const pasa = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };
    return { l, pedidos, tic: () => { const x = tics.splice(0); x.forEach((f) => f()); return x.length; }, pasa, mira: (r: Registro) => l.mira(claveDeRegistro(r)) };
  }
  const contesta = (...ns: number[]) => new Map(ns.map((n) => [id(n), veo(n)])) as Map<string, never>;

  it("pide en un lote lo del mismo tic, y nunca dos veces lo mismo", async () => {
    const m = monta();
    for (const r of [O(1), O(2), O(1), RUTA]) m.l.apunta(r);
    expect(m.pedidos).toEqual([]);
    expect(m.tic()).toBe(1);
    expect(m.pedidos.map((p) => [p.que, p.ids])).toEqual([["ordenes", [id(1), id(2)]], ["rutas", [claveDeRuta(RUTA.chofer, RUTA.dia)]]]);
    m.l.apunta(O(1));
    expect(m.tic()).toBe(0);   // aún en camino
    m.pedidos[0].da(contesta(1)); await m.pasa();
    expect(m.mira(O(1))).toEqual({ es: "orden", vista: veo(1) });
    expect(m.mira(O(2))).toEqual({ es: "orden", vista: { ve: false } });   // lo que no viene, no está disponible
    expect(m.mira(RUTA).es).toBe("cargando");
    m.l.apunta(O(2));
    expect(m.tic()).toBe(0);
  });
  it("solo con órdenes no pide rutas", () => { const m = monta(); m.l.apunta(O(1)); m.tic(); expect(m.pedidos.map((p) => p.que)).toEqual(["ordenes"]); });
  it("sin red lo dice, y reintentar vuelve a pedir junto solo lo que falló", async () => {
    const m = monta(), oye = vi.fn();
    m.l.oye(oye);
    m.l.apunta(O(1)); m.tic(); m.pedidos[0].da(contesta(1)); await m.pasa();
    m.l.apunta(O(2)); m.l.apunta(O(3)); m.tic(); m.pedidos[1].falla(); await m.pasa();
    expect([m.mira(O(1)).es, m.mira(O(2)).es, m.mira(O(3)).es]).toEqual(["orden", "fallo", "fallo"]);
    expect(oye).toHaveBeenCalledTimes(2);
    m.l.apunta(O(2));
    expect(m.tic()).toBe(0);   // volver a pintarse no reintenta sola
    m.l.reintenta();
    expect(m.mira(O(2)).es).toBe("cargando");
    m.tic();
    expect(m.pedidos[2].ids).toEqual([id(2), id(3)]);
  });
  it("al releer se queda lo de antes hasta que llega, y también si no hay red", async () => {
    const m = monta();
    m.l.apunta(O(1)); m.tic(); m.pedidos[0].da(contesta(1)); await m.pasa();
    m.l.relee(O(1)); m.tic();
    expect(m.mira(O(1)).es).toBe("orden");
    m.pedidos[1].falla(); await m.pasa();
    expect(m.mira(O(1))).toEqual({ es: "orden", vista: veo(1) });
    m.l.relee(O(7));   // sin ficha en la pantalla
    expect(m.tic()).toBe(0);
  });
  it("una respuesta vieja que llega tarde no pisa a la nueva", async () => {
    const m = monta();
    m.l.apunta(O(1)); m.tic(); m.l.relee(O(1)); m.tic();
    m.pedidos[1].da(contesta()); await m.pasa();
    m.pedidos[0].da(contesta(1)); await m.pasa();
    expect(m.mira(O(1))).toEqual({ es: "orden", vista: { ve: false } });
  });
});

describe("el día en claro", () => {
  it.each([
    [HOY, "today", "hoy"], ["2026-12-28", "tomorrow", "mañana"], ["2026-12-26", "yesterday", "ayer"], ["2026-12-30", "Wed, Dec 30", "mié 30 dic"], ["2027-01-04", "Mon, Jan 4, 2027", "lun 4 ene 2027"],
  ])("%s", (dia, ingles, espanol) => expect([diaEnClaro(dia, HOY, "en"), diaEnClaro(dia, HOY, "es")]).toEqual([ingles, espanol]));
});

describe("la ficha", () => {
  const ficha = (r: Registro, x: Leido, lang: "en" | "es" = "es") => fichaDe(r, x, { t: lang === "es" ? es : en, lang, hoy: HOY });
  const ruta = (paradas: number): Leido => ({ es: "ruta", vista: { ve: true, resumen: { chofer: { id: id(90), nombre: "Bruno Ejemplo" }, dia: "2026-12-28", paradas } } });
  it("una orden", () => {
    expect(ficha(O(1), { es: "orden", vista: veo(1) })).toEqual({ estado: "visible", titulo: "Orden DEMO-1", codigo: "#DM1", detalle: "Cliente Inventado · hoy", etapa: "ready" });
    expect(ficha(O(1), { es: "orden", vista: { ve: true, orden: breve(1, { cliente: null, dia: null, codigo: null, etapa: "canceled", anulada: true }) } }, "en"))
      .toEqual({ estado: "visible", titulo: "Order DEMO-1", codigo: null, detalle: "", etapa: "canceled" });
  });
  it("una ruta cuenta paradas; sin ninguna, no se encontró", () => {
    expect(ficha(RUTA, ruta(6))).toEqual({ estado: "visible", titulo: "Ruta · Bruno Ejemplo", detalle: "mañana · 6 paradas" });
    expect(ficha(RUTA, ruta(6), "en").detalle).toBe("tomorrow · 6 stops");
    expect(ficha(RUTA, ruta(0), "en")).toMatchObject({ estado: "visible", detalle: "tomorrow · Route not found" });
  });
  it("no disponible: el texto y nada más", () => {
    expect(ficha(O(1), { es: "orden", vista: { ve: false } }, "en")).toEqual({ estado: "no-disponible", titulo: "This order isn't available to you" });
    expect(ficha(RUTA, { es: "ruta", vista: { ve: false } })).toEqual({ estado: "no-disponible", titulo: "Esta ruta no está disponible para ti" });
  });
  it("cargando y sin red", () => {
    expect(ficha(O(1), { es: "cargando" })).toEqual({ estado: "cargando", titulo: "Cargando…" });
    expect(ficha(O(1), { es: "fallo" }, "en")).toEqual({ estado: "fallo", titulo: "Couldn't load", detalle: "Retry" });
  });
  it("fuera del chat no se pinta nada, y no revienta", () => {
    const pinta = createElement(PrefsConIdioma, { lang: "es" } as ComponentProps<typeof PrefsConIdioma>, createElement(TarjetasDelMensaje, { registros: [O(1)] }));
    expect(renderToStaticMarkup(pinta)).not.toContain("data-ficha");
  });
});

describe("las horas de una parada, con lo que son", () => {
  const p = (mas: Partial<ParadaBreve>) => horasDeParada({ clase: "entrega", ventana: null, llego_en: null, hecha: false, hecha_en: null, ...mas }, es).map((h) => h.texto);
  it("la ventana, la llegada y la entrega, en hora de la tienda", () => {
    expect(p({ ventana: "09:00-11:00", llego_en: "2026-12-27T14:05:00Z", hecha: true, hecha_en: "2026-12-27T16:40:00Z" })).toEqual(["Ventana 9:00–11:00", "Llegó 8:05", "Entregada 10:40"]);
    // De tarde, el mismo reloj que la ventana.
    expect(p({ ventana: "13:00-15:00", llego_en: "2026-12-27T19:12:00Z" })).toEqual(["Ventana 13:00–15:00", "Llegó 13:12"]);
    expect(p({ ventana: "08:00-10:00, 13:00-15:00" })).toEqual(["Ventana 8:00–10:00, 13:00–15:00"]);
  });
  it("hecha sin hora se dice igual; pendiente y sin nada, nada", () => {
    expect(p({ hecha: true })).toEqual(["Entregada"]);
    expect(p({ clase: "recogida", hecha: true })).toEqual(["Recogida"]);
    expect(p({})).toEqual([]);
  });
  it("los pallets, y lo que queda a bordo solo si se sabe", () => {
    expect(palletsDeParada({ pallets: 1, a_bordo_despues: 0 }, es)).toBe("1 pallet · a bordo después: 0");
    expect(palletsDeParada({ pallets: 1.5, a_bordo_despues: null }, en)).toBe("1.5 pallets");
  });
});

describe("qué se guarda al editar", () => {
  const meta = metaDeRegistros([O(1)]), solo = { cuerpo: "Shared an order", meta }, conTexto = { cuerpo: "¿Ya quedó esta?", meta }, normal = { cuerpo: "hola", meta: {} };
  it("sin registros, como siempre", () => {
    expect(alGuardarLaEdicion(normal, "  ", "es")).toEqual({ hace: "nada" });
    expect(alGuardarLaEdicion(normal, " hola ", "es")).toEqual({ hace: "cerrar" });
    expect(alGuardarLaEdicion(normal, " adiós ", "es")).toEqual({ hace: "guardar", cuerpo: "adiós" });
    expect(alGuardarLaEdicion({ cuerpo: "Shared an order", meta: {} }, "", "en")).toEqual({ hace: "nada" });
  });
  it("«solo registros»: vacío no cambia nada, tampoco en el otro idioma; con texto, el texto", () => {
    expect([alGuardarLaEdicion(solo, "", "en"), alGuardarLaEdicion(solo, " ", "es")]).toEqual([{ hace: "cerrar" }, { hace: "cerrar" }]);
    expect(alGuardarLaEdicion(solo, "Va esta", "es")).toEqual({ hace: "guardar", cuerpo: "Va esta" });
  });
  it("texto y registros que se queda sin texto: vuelve a la frase", () => {
    expect(alGuardarLaEdicion(conTexto, "", "es")).toEqual({ hace: "guardar", cuerpo: "Compartió una orden" });
    expect(alGuardarLaEdicion(conTexto, conTexto.cuerpo, "es")).toEqual({ hace: "cerrar" });
  });
});
