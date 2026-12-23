import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { avisoDeProblemas, avisoDeSOFallida, conSuMotivo, creaFacturaConSusSO, problemasDeLasSO } from "./alta-con-sus-so";
import { facturaVacia, filasAlGuardar, pestanaVacia, type PestanaSO } from "./formulario-nuevo-borrador";
import { avisoNoVaANingunSitio } from "./order-sites";
import { conflictosDeSitio } from "./required";
import type { Delivery, OrderTypeRule } from "./types";

// Las reglas y los nombres de tienda como en producción; las direcciones son inventadas.
const TIENDAS = [
  { name: "RDZ Pharr", address: "100 Demo Ave, Pharr TX" },
  { name: "RDZ McAllen", address: "200 Demo St, McAllen TX" },
  { name: "RDZ Mission", address: "300 Demo Rd, Mission TX" },
];
const REGLAS: Record<string, OrderTypeRule> = {
  Customer: { storeToStore: false, docRef: "invoice" },
  Intertienda: { storeToStore: true, docRef: "po", homeIsDestination: true },
};
const dir = (n: string) => TIENDAS.find((x) => x.name === n)?.address ?? "";
const so = (store: string, recoge: string, extra: Partial<PestanaSO> = {}): PestanaSO =>
  ({ ...pestanaVacia(), est_pallets: "2", so_num: "4401", store, pickup_name: recoge, pickup_address: dir(recoge), ...extra });
const ventas = (...ps: PestanaSO[]) => filasAlGuardar("customer_sales_order", facturaVacia(), ps, {
  me: { id: "u", full_name: "U", store: "RDZ Pharr" }, tiendas: TIENDAS, tipoCliente: "Customer", tipoIntertienda: "Intertienda",
}).ventas;
const MALA = so("RDZ Pharr", "RDZ McAllen");
const BUENA = so("RDZ McAllen", "RDZ McAllen");

/** Las escrituras de mentira: `falla` es el índice de la SO que la base rechaza. */
const escrituras = (falla = -1, borra = true) => {
  let n = 0;
  return {
    crearFactura: vi.fn(async () => ({ id: "madre", order_no: 7 }) as Delivery),
    crearSO: vi.fn(async (_v: Partial<Delivery>, _m: Delivery, alFallar: (m: string) => void) => {
      const i = n++;
      if (i === falla) { alFallar("Error: Failed to fetch"); return null; }
      return { id: "so" + i } as Delivery;
    }),
    borrar: vi.fn(async (_id: string) => borra),
  };
};
const alta = (vs: Partial<Delivery>[], e: ReturnType<typeof escrituras>) => creaFacturaConSusSO({ ventas: vs, reglas: REGLAS, tiendas: TIENDAS, ...e });

describe("una SO que no se podría crear se dice antes de escribir nada", () => {
  it("el caso real: vende RDZ Pharr, recoge en RDZ McAllen, va a RDZ Pharr", async () => {
    const e = escrituras();
    const r = await alta(ventas(MALA), e);
    expect(r).toMatchObject({ tipo: "rechazada", problemas: [{ indice: 0, campo: "store", choque: true }] });
    for (const f of [e.crearFactura, e.crearSO, e.borrar]) expect(f).not.toHaveBeenCalled();
  });

  it("dice cuál SO, por qué y qué hacer, en español y en inglés", () => {
    const p = problemasDeLasSO(ventas(MALA), REGLAS, TIENDAS);
    expect(avisoDeProblemas(p, "es")).toBe('SO1: "Vendido desde" no puede ser RDZ Pharr, porque el material va a RDZ Pharr. Elija la tienda que se lo vende.');
    expect(avisoDeProblemas(p, "en")).toBe('SO1: "Store sold from" can\'t be RDZ Pharr, because the material goes to RDZ Pharr. Choose the store that is selling it to you.');
  });

  it("el caso bueno: vende RDZ McAllen. Se crean la factura y la SO, y no se borra nada", async () => {
    const e = escrituras();
    expect(await alta(ventas(BUENA), e)).toMatchObject({ tipo: "creada", madre: { id: "madre" }, filasSO: [{ id: "so0" }] });
    expect(e.crearFactura).toHaveBeenCalledTimes(1);
    expect(e.crearSO).toHaveBeenCalledTimes(1);
    expect(e.borrar).not.toHaveBeenCalled();
  });

  it("dos SO y la segunda mala: tampoco se crea la primera, y señala la SO2", async () => {
    const e = escrituras();
    const r = await alta(ventas(BUENA, MALA), e);
    expect(r).toMatchObject({ tipo: "rechazada", problemas: [{ indice: 1, campo: "store" }] });
    if (r.tipo === "rechazada") {
      expect(avisoDeProblemas(r.problemas, "es")).toMatch(/^SO2: "Vendido desde"/);
      expect(avisoDeProblemas(r.problemas, "en")).toMatch(/^SO2: "Store sold from"/);
    }
    expect(e.crearFactura).not.toHaveBeenCalled();
    expect(e.crearSO).not.toHaveBeenCalled();
  });

  it("recoger en la tienda a la que va: el destino es automático, así que se marca la recogida", () => {
    const p = problemasDeLasSO(ventas(so("RDZ McAllen", "RDZ Pharr")), REGLAS, TIENDAS);
    expect(p.map((x) => x.campo)).toEqual(["pickup_name"]);
    expect(p[0].es).toContain('"Almacén de recolección" no puede ser RDZ Pharr');
    const tecleada = problemasDeLasSO(ventas(so("RDZ McAllen", "RDZ McAllen", { pickup_address: dir("RDZ Pharr") })), REGLAS, TIENDAS);
    expect(tecleada.map((x) => x.campo)).toEqual(["pickup_address"]);
  });

  it("una pestaña recién abierta no choca: solo le falta la tienda", () => {
    expect(problemasDeLasSO(ventas(pestanaVacia()), REGLAS, TIENDAS).filter((p) => p.choque)).toEqual([]);
  });

  it("un tipo que pidiera factura también se para antes, en su campo", () => {
    const p = problemasDeLasSO(ventas(BUENA), { ...REGLAS, Intertienda: { storeToStore: true, docRef: "invoice" } }, TIENDAS);
    expect(p).toMatchObject([{ indice: 0, campo: "invoice_num", choque: false }]);
  });
});

describe("si falla por otra causa, el motivo se conserva", () => {
  it("la segunda SO falla: se borra todo lo creado y el aviso dice el motivo", async () => {
    const e = escrituras(1);
    const r = await alta(ventas(BUENA, BUENA), e);
    expect(e.borrar.mock.calls.map((c) => c[0])).toEqual(["so0", "madre"]);
    expect(r).toMatchObject({ tipo: "so-fallida", indice: 1, motivo: "Error: Failed to fetch", deshecho: true });
    if (r.tipo !== "so-fallida") return;
    expect(avisoDeSOFallida(r, "7", "es")).toBe("No se pudo crear la SO2. No se guardó nada.\nMotivo: Failed to fetch");
    expect(avisoDeSOFallida(r, "7", "en")).toBe("Could not create SO2. Nothing was saved.\nReason: Failed to fetch");
  });

  it("si el borrado no pasa, no dice «No se guardó nada»", async () => {
    const r = await alta(ventas(BUENA), escrituras(0, false));
    expect(r).toMatchObject({ tipo: "so-fallida", deshecho: false });
    if (r.tipo === "so-fallida") expect(avisoDeSOFallida(r, "7", "es")).not.toContain("No se guardó nada");
  });

  it("«se guardó como borrador» no lleva detrás un «No se guardó»", () => {
    const misma = conflictosDeSitio({ order_type: "Customer", pickup_address: "1 Demo", delivery_address: "1 Demo" }, REGLAS, TIENDAS);
    expect(misma).toHaveLength(1);
    expect(conSuMotivo("Quedó como borrador.", avisoNoVaANingunSitio(misma, "es"), "es")).toMatch(/^Quedó como borrador\.\nMotivo: la orden va a su propio sitio\./);
    expect(conSuMotivo("Saved as a draft.", avisoNoVaANingunSitio(misma, "en"), "en")).not.toContain("Not saved");
  });

  it("sin motivo no inventa uno", () => {
    expect(conSuMotivo("No se pudo.", null, "es")).toBe("No se pudo.");
  });
});

describe("el cableado", () => {
  const lee = (f: string) => readFileSync(join(process.cwd(), f), "utf8");
  const tramo = (src: string, nombre: string) => {
    const ini = src.indexOf(`useCallback<DataState["${nombre}"]>`);
    return src.slice(ini, src.indexOf("useCallback<DataState[", ini + 10));
  };

  it("el formulario no crea nada por su cuenta y ya no tiene el aviso genérico", () => {
    const form = lee("src/components/FormularioNuevoBorrador.tsx");
    expect(form).toContain("await creaFacturaConSusSO({");
    expect(form).not.toContain("await addDelivery({ ...v");
    expect(form).not.toContain("No se pudieron crear las órdenes de venta");
  });

  for (const f of ["src/lib/data-provider.tsx", "src/lib/local-data-provider.tsx"]) {
    it(`${f}: addDelivery y setStage dan su motivo`, () => {
      const src = lee(f);
      expect(tramo(src, "addDelivery")).toContain("const notify = avisaTambienA(opts?.alFallar);");
      expect(tramo(src, "setStage")).toContain("const notify = avisaTambienA(opciones?.alFallar);");
    });

    it(`${f}: las guardas de crear son las que se revisan antes (si se añade una, este archivo la necesita)`, () => {
      const guardas = [...tramo(lee(f), "addDelivery").matchAll(/(\w+)\(undefined, d,/g)].map((m) => m[1]).sort();
      const revisadas = [...lee("src/lib/alta-con-sus-so.ts").matchAll(/(\w+)\(undefined, fila,/g)].map((m) => m[1]).sort();
      expect(guardas.length).toBeGreaterThan(0);
      expect(revisadas).toEqual(guardas);
    });
  }
});
