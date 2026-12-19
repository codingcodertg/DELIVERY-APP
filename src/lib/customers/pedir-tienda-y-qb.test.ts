import { describe, expect, it } from "vitest";
import { almacenDemoNuevo, CLIENTES_DEMO } from "./demo";
import { etiquetaDeTienda } from "./reglas";
import { cuerpoDePeticionDeTienda, sinCapturarEnQb, solicitudDeLaBase } from "./solicitud-de-cliente";
import { accionesDeSolicitud, filaDeSolicitud } from "./revision-de-solicitud";

describe("pedir otra tienda como solicitud (429)", () => {
  it("el cuerpo: clase tienda, la fila, la tienda pedida en mayúsculas y la nota limpia", () => {
    expect(cuerpoDePeticionDeTienda({ id: 7 }, " mca ", "agregar", "  ")).toEqual({
      kind: "tienda", customer_id: 7, stores: ["MCA"], payload: { modo: "agregar" }, note: null,
    });
  });
  it("la base devuelve la clase tienda y la marca de QuickBooks", () => {
    const s = solicitudDeLaBase({ id: 1, kind: "tienda", customer_id: 7, stores: ["MCA"], payload: { modo: "agregar" }, status: "approved", qb_entered_at: "2026-12-19T10:00:00Z", qb_entered_by: "u1" });
    expect(s.kind).toBe("tienda");
    expect(s.qb_entered_at).toBe("2026-12-19T10:00:00Z");
    expect(sinCapturarEnQb(s)).toBe(false);
    expect(sinCapturarEnQb({ status: "approved", qb_entered_at: null })).toBe(true);
    expect(sinCapturarEnQb({ status: "pending", qb_entered_at: null })).toBe(false);
  });
  it("la tienda se lee con nombre y código", () => {
    expect(etiquetaDeTienda("mca")).toBe("RDZ McAllen (MCA)");
    expect(etiquetaDeTienda("ZZZ")).toBe("ZZZ");
    expect(etiquetaDeTienda(null)).toBe("—");
  });
  it("la tarjeta pinta la fila de origen", () => {
    const origen = CLIENTES_DEMO.find((c) => c.id === 3)!;
    const s = solicitudDeLaBase({ id: 1, kind: "tienda", customer_id: 3, stores: ["MCA"], payload: { modo: "agregar" }, status: "pending" });
    expect(filaDeSolicitud(s, origen).account).toBe(origen.account);
    expect(accionesDeSolicitud("pending", { esAdmin: true, revision: true }).aprobar).toBe(true);
    // Sin fila viva no se inventa la cuenta con lo que mandó el navegador.
    expect(filaDeSolicitud({ ...s, payload: { modo: "agregar", account: "FALSA" } }, null).account).toBe("");
  });
  it("demo: pedir, aprobar (copia a la tienda, misma empresa) y marcar en QuickBooks", async () => {
    const a = almacenDemoNuevo();
    const origen = CLIENTES_DEMO.find((c) => c.id === 3)!;
    const r = await a.solicitarTienda!(origen, "MCA", "agregar", "compra en McAllen");
    if (!r.ok) throw new Error(r.error);
    expect(r.valor.kind).toBe("tienda");
    const ap = await a.aprobarSolicitud(r.valor.id);
    if (!ap.ok) throw new Error(ap.error);
    const lista = await a.leer();
    if (!lista.ok) throw new Error(lista.error);
    const nueva = lista.valor.find((c) => c.id === ap.valor[0])!;
    expect(nueva.store).toBe("MCA");
    expect(nueva.account).toBe(origen.account);
    expect(nueva.company_id).toBe(origen.company_id);
    const m = await a.marcarCapturadaEnQb!(r.valor.id, true);
    expect(m.ok).toBe(true);
    const ss = await a.solicitudes();
    if (!ss.ok) throw new Error(ss.error);
    expect(sinCapturarEnQb(ss.valor.find((x) => x.id === r.valor.id)!)).toBe(false);
  });
  it("demo: no se marca una pendiente", async () => {
    const a = almacenDemoNuevo();
    const r = await a.solicitarTienda!(CLIENTES_DEMO[2], "EDG", "cambiar", "");
    if (!r.ok) throw new Error(r.error);
    expect((await a.marcarCapturadaEnQb!(r.valor.id, true)).ok).toBe(false);
  });
});
