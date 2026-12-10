import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { etiquetaDeLaSO, facturaVacia, faltaParaAprobarLaSO, faltanEnLaSO, filasAlGuardar, OBLIGATORIOS_DE_LA_SO, pestanaVacia, todoLoQueFalta } from "./formulario-nuevo-borrador";
import { sinElPODeOficina, submitBlockers } from "./required";
import { COLUMNAS_OPCIONALES_DE_LA_LISTA } from "./columnas-de-la-lista";
import { porQueNoSeProgramaSinMaterial } from "./pendiente-de-material";
import { demoDeliveries, demoSettings } from "./demo-data";

const lee = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const REGLAS_PO = { Intertienda: { storeToStore: true, docRef: "po" as const, homeIsDestination: true }, Customer: { docRef: "invoice" as const } };
const REGLAS_ANY = { Intertienda: { storeToStore: true, docRef: "any" as const, homeIsDestination: true } };
const intertienda = { order_type: "Intertienda", store: "Weslaco", pickup_name: "Weslaco", pickup_address: "1 A St", delivery_name: "McAllen", delivery_address: "2 B St", delivery_date: "2026-12-20", delivery_windows: "0800-1000", est_pallets: 4 };

describe("SOP 2026-12-10 · la fecha de llegada de la SO la pone la oficina", () => {
  it("la SO ya no exige fecha al vendedor (ni PO)", () => {
    expect(OBLIGATORIOS_DE_LA_SO).not.toContain("delivery_date");
    expect(OBLIGATORIOS_DE_LA_SO).not.toContain("po2");
    const so = { ...pestanaVacia(), est_pallets: "3", so_num: "SO-1", store: "Weslaco", pickup_name: "Weslaco", pickup_address: "1 A St" };
    expect(faltanEnLaSO(so)).toEqual([]);
  });
  it("una SO guardada sin fecha nace sin fecha", () => {
    const so = { ...pestanaVacia(), est_pallets: "3", so_num: "SO-1", store: "Weslaco", pickup_name: "Weslaco", pickup_address: "1 A St" };
    const { ventas } = filasAlGuardar("customer_sales_order", facturaVacia(), [so], { me: { id: "u", full_name: "U", store: "McAllen" }, tiendas: [], tipoCliente: "Customer", tipoIntertienda: "Intertienda" });
    expect(ventas[0].delivery_date).toBeNull();
    expect(ventas[0].po2).toBeNull();
  });
});

describe("SOP · fecha tentativa", () => {
  const ctx = { me: { id: "u", full_name: "U", store: "McAllen" }, tiendas: [], tipoCliente: "Customer", tipoIntertienda: "Intertienda" };
  it("la Sales Order la guarda; la Customer Invoice no", () => {
    const f = { ...facturaVacia(), tentative_date: "2026-12-24" };
    expect(filasAlGuardar("customer_sales_order", f, [], ctx).factura.tentative_date).toBe("2026-12-24");
    expect(filasAlGuardar("customer_sales_order", f, [], ctx).factura.delivery_date).toBeNull();
    expect(filasAlGuardar("customer_invoice", f, [], ctx).factura.tentative_date).toBeNull();
  });
  it("no es obligatoria", () => {
    expect(todoLoQueFalta("customer_sales_order", facturaVacia(), [pestanaVacia()]).some((x) => /tentat/i.test(x.en))).toBe(false);
  });
  it("NO programa: en PEND MAT se puede poner (solo la fecha real está bloqueada)", () => {
    expect(porQueNoSeProgramaSinMaterial({ stage: "pending_material" }, { tentative_date: "2026-12-24" })).toBeNull();
    expect(porQueNoSeProgramaSinMaterial({ stage: "pending_material" }, { delivery_date: "2026-12-24" })).not.toBeNull();
  });
  it("cupo, rutas y programación no la leen", () => {
    for (const f of ["src/lib/cupo-del-dia.ts", "src/lib/rutas-del-dia.ts", "src/lib/aprobacion-por-hora-y-cupo.ts", "src/lib/reprogramar-intertiendas.ts"]) {
      expect(lee(f), f).not.toContain("tentative_date");
    }
  });
  it("la lista la pide como opcional (sin la 392 la lista sigue llegando) y la 392 crea la columna", () => {
    expect(COLUMNAS_OPCIONALES_DE_LA_LISTA).toContain("tentative_date");
    const m = lee("supabase/migrations/392_pendiente_de_material.sql");
    expect(m).toContain("alter table public.deliveries add column if not exists tentative_date date;");
    expect(m).not.toMatch(/tentative_date[^\n]*then raise exception 'PEND_MAT/);
  });
  it("el alta no manda la columna (se escribe aparte, después)", () => {
    const c = lee("src/components/FormularioNuevoBorrador.tsx");
    expect(c).toContain("const { tentative_date: tentativa, ...sinTentativa } = factura;");
    expect(c).toContain("addDelivery({ ...sinTentativa, stage: \"draft\" }");
  });
});

describe("SOP · la Intertienda la hace la oficina (PO)", () => {
  for (const [nombre, reglas] of [["po", REGLAS_PO], ["any", REGLAS_ANY]] as const) {
    it(`docRef ${nombre}: ventas envía una Intertienda sin PO (va a PEND APPR); oficina no`, () => {
      expect(submitBlockers(intertienda, reglas, [], "sales").map((m) => m.key)).toEqual([]);
      expect(submitBlockers(intertienda, reglas, [], "driver").map((m) => m.key)).toEqual([]);
      for (const rol of ["manager", "accounting", "logistics", "admin"]) {
        expect(submitBlockers(intertienda, reglas, [], rol).length, rol).toBeGreaterThan(0);
      }
      // Sin rol: como antes.
      expect(submitBlockers(intertienda, reglas, []).length).toBeGreaterThan(0);
    });
  }
  it("una orden de cliente sigue pidiendo su factura a ventas", () => {
    const lista = sinElPODeOficina([{ key: "invoice_num", en: "", es: "" }, { key: "po2", en: "", es: "" }], { order_type: "Customer" }, REGLAS_PO, "sales");
    expect(lista.map((m) => m.key)).toEqual(["invoice_num", "po2"]);
  });
  it("la ficha pasa el rol a submitBlockers y quita el PO de lo que se le pide a ventas", () => {
    const om = lee("src/components/OrderModal.tsx");
    expect(om).toContain("submitBlockers(draft, settings.order_type_rules, settings.stores, me.role)");
    expect(om).toContain("sinElPODeOficina(missingFields(draft, settings.order_type_rules), draft, settings.order_type_rules, me.role)");
  });
});

describe("SOP · aprobar una SO pide PO y fecha de llegada", () => {
  const so = { stage: "pending" as const, po2: null, delivery_date: null, sales_order_of: "f1" };
  it("sin PO ni fecha no se aprueba; dice qué falta", () => {
    const m = faltaParaAprobarLaSO(so, "approved");
    expect(m?.es).toContain("PO #");
    expect(m?.es).toContain("fecha de llegada");
  });
  it("con los dos (o traídos en el mismo cambio) pasa", () => {
    expect(faltaParaAprobarLaSO({ ...so, po2: "PO-1", delivery_date: "2026-12-20" }, "approved")).toBeNull();
    expect(faltaParaAprobarLaSO(so, "approved", { po2: "PO-1", delivery_date: "2026-12-20" })).toBeNull();
  });
  it("no toca otras etapas ni órdenes que no son SO", () => {
    expect(faltaParaAprobarLaSO(so, "canceled")).toBeNull();
    expect(faltaParaAprobarLaSO({ ...so, sales_order_of: null }, "approved")).toBeNull();
  });
  it("los dos proveedores lo aplican", () => {
    expect(lee("src/lib/data-provider.tsx")).toContain("faltaParaAprobarLaSO(current, stage, extra)");
    expect(lee("src/lib/local-data-provider.tsx")).toContain("faltaParaAprobarLaSO(cur, stage, extra)");
  });
});

describe("SOP · «SO de factura 12345»", () => {
  const todas = [{ id: "f1", invoice_num: "12345", order_no: 1098, order_code: "FV1098" }, { id: "f2", invoice_num: null, order_no: 1096, order_code: "FV1096" }];
  it("con factura, sin factura todavía y sin la factura a la vista", () => {
    expect(etiquetaDeLaSO({ sales_order_of: "f1", sales_order_tab: 1 }, todas)?.es).toBe("SO1 de factura 12345");
    expect(etiquetaDeLaSO({ sales_order_of: "f1", sales_order_tab: 2 }, todas)?.en).toBe("SO2 of invoice 12345");
    expect(etiquetaDeLaSO({ sales_order_of: "f2", sales_order_tab: 1 }, todas)?.es).toBe("SO1 de #FV1096 (sin factura aún)");
    expect(etiquetaDeLaSO({ sales_order_of: "zz", sales_order_tab: 1 }, todas)?.es).toBe("SO1 de una orden de cliente");
    expect(etiquetaDeLaSO({ sales_order_of: null }, todas)).toBeNull();
  });
  it("la demo trae una SO de la factura 12345 esperando a la oficina (sin PO ni fecha)", () => {
    const deliveries = demoDeliveries(demoSettings());
    const so = deliveries.find((d) => d.so_num === "SO-7790")!;
    expect(so.stage).toBe("pending");
    expect(so.po2).toBeNull();
    expect(etiquetaDeLaSO(so, deliveries)?.es).toBe("SO1 de factura 12345");
  });
});
