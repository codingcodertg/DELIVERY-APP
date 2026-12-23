import { createElement } from "react";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Accion } from "@/app/leads/Leads";
import { PrefsProvider } from "@/lib/prefs";
import { almacenDeLaBase, COLUMNAS_EN_ORDEN } from "./almacen";
import { almacenDemo, PERSONAS_DEMO } from "./demo";
import { estadisticasDeUso, periodoDeDias, periodoPersonalizado } from "./estadisticas";
import { fecha, filtrar, type EventoLead } from "./reglas";

/* Los defectos de la revisión del 2026-12-22 en Leads (los que no piden migración). */
const L = readFileSync("src/app/leads/Leads.tsx", "utf8");
const pinta = (el: React.ReactElement) => renderToStaticMarkup(createElement(PrefsProvider, null, el));

describe("1 · lo que se cuenta también se lista y se busca (D-799)", () => {
  it("la lista sale de los mismos leads que se cuentan, no de otro filtro de pool", () => {
    const visibles = L.slice(L.indexOf("const visibles = useMemo("), L.indexOf("const sinNota = useMemo("));
    expect(visibles).toContain("filtrar(delPool,");
    expect(visibles).not.toContain("delBanco");
  });
  it("y ahí el buscador lo encuentra por el cliente con el que coincide, aunque su pool sea otra tienda", async () => {
    const r = await almacenDemo(() => PERSONAS_DEMO[2]!).leer();
    if (!r.ok) throw new Error("demo");
    const l = { ...r.valor.leads.find((x) => x.customer_match_id === 1)!, pool: "RDZ Edinburg" };
    const f = { pool: null, categoria: "todas" as const, tipo: "", ciudad: "", etapa: "" as const, buena: false, textoExtra: () => "Cliente Inventado" };
    expect(filtrar([l], { ...f, busca: "cliente inventado" })).toEqual([l]);
  });
});

describe("4 · un guardado que falla se dice dentro de la ventana, y la lista no se pierde", () => {
  it("la ventana de la nota enseña el error y dice que lo escrito sigue ahí", async () => {
    const r = await almacenDemo(() => PERSONAS_DEMO[2]!).leer();
    if (!r.ok) throw new Error("demo");
    const base = { dialogo: { tipo: "nota" as const, lead: r.valor.leads[0]! }, almacen: almacenDemo(() => PERSONAS_DEMO[2]!), onCerrar: () => {}, onHecho: async () => {} };
    expect(pinta(createElement(Accion, { ...base, error: null }))).not.toContain("data-nota-error");
    const html = pinta(createElement(Accion, { ...base, error: "No connection." }));
    expect(html).toMatch(/role="alert"[^>]*data-nota-error/);
    expect(html).toContain("No connection.");
    expect(html).toContain("still here");
  });
  it("una relectura que falla deja la lista y lo avisa; la primera que falla sí es el error de la pantalla", async () => {
    const { estadoTrasLeer } = await import("./lectura");
    const mal = { ok: false as const, sinTabla: false, motivo: null, error: "TypeError: Failed to fetch" };
    expect(estadoTrasLeer({ tipo: "listo" }, mal)).toEqual({ tipo: "listo", fallo: mal.error });
    expect(estadoTrasLeer({ tipo: "cargando" }, mal)).toEqual({ tipo: "error", texto: mal.error });
    expect(estadoTrasLeer({ tipo: "error", texto: "x" }, { ok: true })).toEqual({ tipo: "listo" });
    expect(estadoTrasLeer({ tipo: "cargando" }, { ...mal, sinTabla: true })).toEqual({ tipo: "sinTabla" });
  });
});

describe("6 · las estadísticas dicen la verdad", () => {
  const p = periodoPersonalizado("2026-12-01", "2026-12-07")!;
  const ev = (x: Partial<EventoLead>): EventoLead => ({ id: 1, lead_id: "l", at: "2026-12-02T18:00:00Z", kind: "progress", outcome: null, note: "n", action: null, actor: "a", actor_name: "Ana Demo", subject: null, subject_name: null, ...x });
  it("quien solo llamó sale en la tabla, por su nombre en la app; lo que no es de nadie se queda aparte", () => {
    const r = estadisticasDeUso([ev({})], p, [{ rep_name: "ana demo", llamadas: 2 }, { rep_name: "Béto  Demo", llamadas: 3 }, { rep_name: "Otra Persona", llamadas: 4 }, { rep_name: null, llamadas: 1 }], 10,
      [{ id: "a", full_name: "Ana Demo" }, { id: "b", full_name: "Beto Demo" }]);
    expect(r.filas.map((f) => [f.id, f.nombre, f.notas, f.llamadas, f.ultima])).toEqual([["a", "Ana Demo", 1, 2, "2026-12-02T18:00:00Z"], ["b", "Beto Demo", 0, 3, null]]);
    expect(r.llamadasSinVendedor).toBe(5);
    expect(r.totales.llamadas).toBe(5);
  });
  it("quien se cambió de nombre no sale dos veces, y un nombre repetido no se le da a nadie", () => {
    const r = estadisticasDeUso([ev({})], p, [{ rep_name: "Ana Nueva", llamadas: 2 }, { rep_name: "Juan Igual", llamadas: 3 }], 5,
      [{ id: "a", full_name: "Ana Nueva" }, { id: "x", full_name: "Juan Igual" }, { id: "y", full_name: "Juan Igual" }]);
    expect(r.filas.map((f) => [f.id, f.llamadas])).toEqual([["a", 2]]);
    expect(r.llamadasSinVendedor).toBe(3);
  });
  it("si las llamadas no se pudieron leer no son 0: no se saben", () => {
    const r = estadisticasDeUso([ev({})], p, null, 0);
    expect(r.filas[0]!.llamadas).toBeNull();
    expect(r.totales.llamadas).toBeNull();
    expect(r.llamadasSinVendedor).toBe(0);
  });
  it("«Actualizar» relee también el historial y las llamadas; un cambio de la lista por sí solo, no", () => {
    const E = readFileSync("src/app/leads/Estadisticas.tsx", "utf8");
    expect(E).toContain("}, [almacen, vuelta]);");
    expect(E).toContain("}, [almacen, periodo, vuelta]);");
    expect(L).toContain("vuelta={vuelta}");
    expect(L).toMatch(/onClick=\{refresca\}/);
  });
});

describe("7 · un fallo no se pinta como vacío", () => {
  it("el historial que no se pudo leer lleva su error; y la respuesta de un lead ya cerrado no pisa la del abierto", async () => {
    const { trasLeerPanel } = await import("./lectura");
    const abierto = { id: "b", filas: null };
    const mal = { ok: false as const, sinTabla: false, motivo: null, error: "boom" };
    expect(trasLeerPanel(abierto, "b", mal)).toEqual({ id: "b", filas: null, fallo: "boom" });
    expect(trasLeerPanel(abierto, "b", { ok: true, valor: [1] })).toEqual({ id: "b", filas: [1] });
    expect(trasLeerPanel(abierto, "a", { ok: true, valor: [1] })).toBe(abierto);
    expect(trasLeerPanel(null, "a", mal)).toBeNull();
    // Las llamadas: a quien la base se las niega se le deja la lista vacía (lo dice el almacén desde la 337).
    expect(trasLeerPanel(abierto, "b", { ...mal, motivo: "sin_permiso" as const }, ["sin_permiso", "no_existe"])).toEqual({ id: "b", filas: [] });
  });
  it("la pestaña Admin no cuenta un historial que no llegó como cero", () => {
    const admin = L.slice(L.indexOf("function Admin("));
    expect(admin).toContain("data-historial-no-leido");
    expect(admin).toContain("eventos === null ? null : p.cotizadosAlgunaVez");
  });
});

describe("8 · las fechas son de Texas, no de Londres", () => {
  it("un instante de la noche cae en su día de aquí, en invierno y en verano; una fecha sin hora no se mueve", () => {
    expect(fecha("2026-12-02T03:30:00+00:00")).toBe("12/01/2026");
    expect(fecha("2026-07-02T04:30:00Z")).toBe("07/01/2026");
    expect(fecha("2026-07-02T05:30:00Z")).toBe("07/02/2026");
    expect(fecha("2026-12-02")).toBe("12/02/2026");
    expect(fecha("no es fecha")).toBe("—");
  });
});

describe("3 · releer solo lo que cambió", () => {
  it("pide las filas tocadas desde esa hora y cuántas ve ahora, con las mismas columnas de respaldo", async () => {
    const pedidas: unknown[][] = [];
    const sb = { from: (tabla: string) => ({ select: (cols: string, op?: unknown) => {
      if (op) { pedidas.push([tabla, cols, op]); return Promise.resolve({ count: 7, error: null }); }
      return { gte: (c: string, v: string) => ({ order: () => ({ range: (a: number, b: number) => {
        pedidas.push([tabla, cols, c, v, a, b]);
        return Promise.resolve(cols === COLUMNAS_EN_ORDEN[0] ? { data: null, error: { code: "42703", message: "x" } } : { data: [{ id: "1", updated_at: "2026-12-02T10:00:00Z" }], error: null });
      } }) }) };
    } }) };
    const r = await almacenDeLaBase(sb as never).cambiados!("2026-12-02T00:00:00.000Z");
    expect(r.ok && [r.valor.filas.map((l) => [l.id, l.updated_at]), r.valor.total, r.valor.completa]).toEqual([[["1", "2026-12-02T10:00:00Z"]], 7, true]);
    expect(pedidas.find((x) => x[1] === "id")).toEqual(["leads", "id", { count: "exact", head: true }]);
    expect(pedidas.filter((x) => x[2] === "updated_at").map((x) => x[1])).toEqual([COLUMNAS_EN_ORDEN[0], COLUMNAS_EN_ORDEN[1]]);
  });
});

describe("8 · los periodos de las estadísticas son días de Texas, esté donde esté la PC", () => {
  it("a las 11 PM de aquí «hoy» sigue siendo hoy, y un día empieza a su medianoche, en invierno y en verano", () => {
    const p = periodoDeDias(7, new Date("2026-12-08T05:00:00Z"));
    expect([p.desde.toISOString(), p.hasta.toISOString()]).toEqual(["2026-12-01T06:00:00.000Z", "2026-12-08T06:00:00.000Z"]);
    const v = periodoPersonalizado("2026-07-01", "2026-07-01")!;
    expect([v.desde.toISOString(), v.hasta.toISOString()]).toEqual(["2026-07-01T05:00:00.000Z", "2026-07-02T05:00:00.000Z"]);
  });
});

describe("4 y 7 · el fallo se dice una vez y en su sitio", () => {
  const src = readFileSync("src/app/leads/Leads.tsx", "utf8").split("\r\n").join("\n");
  it("la ventana de la nota no deja además un aviso rojo detrás; el teléfono, sin ventana, sí", () => {
    expect(src).toContain("tras(id, r, texto, true)");
    expect(src).toContain('setAviso(enSuVentana ? null : { tono: "rojo"');
    expect(src).toMatch(/return tras\(l\.id, r, telefono \? [^\n]*"Teléfono quitado\."\)\);/);
  });
  it("si no se leen los clientes cruzados se dice que pueden faltar leads, con «Reintentar»", () => {
    expect(src).toContain("setFalloDeCruzados(r.ok ? null : r.error)");
    expect(src).toContain("data-cruzados-no-leidos onReintentar");
  });
});
