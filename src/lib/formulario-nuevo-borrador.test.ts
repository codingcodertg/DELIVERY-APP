import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  estadoDeLlegada, faltaFacturaAlAgendar, faltaParaAgendarAlLlegar, tipoDeLaFichaDeSiempre,
  contactoDeLaSO, facturaVacia, faltaVentanaAlAgendar, faltanEnLaFactura, faltanEnLaSO, filasAlGuardar, lePoneFecha, ordenesDeVentaDe, pestanaVacia, porQueNoSeAgenda,
  TIPOS_NUEVOS, todoLoQueFalta, veElBorrador, type Factura, type PestanaSO,
} from "./formulario-nuevo-borrador";

// Borrador del formulario nuevo de Roberto (junta 2026-12-03, 377 sin aplicar).

const facturaLlena = (): Factura => ({
  ...facturaVacia(), invoice_num: "INV-1", account: "ACME", contact: "Ana", delivery_phone: "(956) 555-1234", delivery_fee: "0",
  est_pallets: "3", store: "RDZ Pharr", pickup_name: "RDZ Pharr", pickup_address: "1 Main", delivery_name: "Obra", delivery_address: "2 Elm",
});
const soLlena = (): PestanaSO => ({ ...pestanaVacia(), delivery_date: "2026-12-04", est_pallets: "3", so_num: "SO-9", store: "RDZ McAllen", pickup_name: "RDZ McAllen", pickup_address: "3 Oak" });

describe("tipos de orden", () => {
  it("son los seis de Roberto; solo los dos de cliente tienen ficha propia", () => {
    expect(TIPOS_NUEVOS.map((x) => x.texto.en)).toEqual(["Customer Invoice", "Sales Order for Delivery", "Sales Order for Customer Pickup", "For Stock from Store", "Transfer", "Supplier", "Other"]);
    expect(TIPOS_NUEVOS.filter((x) => x.fichaPropia).map((x) => x.valor)).toEqual(["customer_invoice", "customer_sales_order", "customer_pickup"]);
  });
});

describe("obligatorios por tipo", () => {
  it("Customer Invoice: todo lo rojo (el Dropoff name ya no: opcional desde 2026-12-10); la fecha NO es obligatoria (vacía = fecha pendiente)", () => {
    expect(faltanEnLaFactura(facturaVacia(), "customer_invoice")).toEqual(["invoice_num", "account", "contact", "delivery_phone", "delivery_fee", "est_pallets", "store", "pickup_name", "pickup_address", "delivery_address"]);
    expect(faltanEnLaFactura(facturaLlena(), "customer_invoice")).toEqual([]);
  });
  it("Sales Order: el Invoice # es opcional al empezar (junta 2026-12-04)", () => {
    expect(faltanEnLaFactura({ ...facturaLlena(), invoice_num: "" }, "customer_sales_order")).toEqual([]);
    expect(faltanEnLaFactura({ ...facturaLlena(), invoice_num: "" }, "customer_invoice")).toEqual(["invoice_num"]);
  });
  it("ni la Sales Order ni la Customer Invoice piden Dropoff name (Roberto, 2026-12-10)", () => {
    expect(faltanEnLaFactura({ ...facturaLlena(), delivery_name: "" }, "customer_sales_order")).toEqual([]);
    expect(faltanEnLaFactura({ ...facturaLlena(), delivery_name: "" }, "customer_invoice")).toEqual([]);
  });
  it("teléfono de 7+ dígitos, tarifa 0 vale, pallets más de 0", () => {
    expect(faltanEnLaFactura({ ...facturaLlena(), delivery_phone: "12-34", delivery_fee: "", est_pallets: "0" }, "customer_invoice")).toEqual(["delivery_phone", "delivery_fee", "est_pallets"]);
  });
  it("cada SO pide pallets, SO #, vendido desde y recogida; fecha de llegada, PO e Invoice no (los pone la oficina, SOP 2026-12-10)", () => {
    expect(faltanEnLaSO(pestanaVacia())).toEqual(["est_pallets", "so_num", "store", "pickup_name", "pickup_address"]);
    expect(faltanEnLaSO(soLlena())).toEqual([]);
  });
  it("todoLoQueFalta nombra la pestaña y exige al menos una SO", () => {
    expect(todoLoQueFalta("customer_sales_order", facturaLlena(), []).map((x) => x.en)).toEqual(["Add at least one sales order (SO1)"]);
    expect(todoLoQueFalta("customer_sales_order", facturaLlena(), [soLlena(), { ...soLlena(), so_num: "" }]).map((x) => x.en)).toEqual(["SO2: SO #"]);
    expect(todoLoQueFalta("customer_invoice", facturaLlena(), [])).toEqual([]);
  });
});

describe("no se agenda hasta que lleguen todas las SO", () => {
  const f = { id: "F" };
  const so = (id: string, tab: number, stage: string) => ({ id, stage, sales_order_of: "F", sales_order_tab: tab });
  it("bloquea mientras quede una SO viva y dice cuáles", () => {
    const m = porQueNoSeAgenda(f, [so("a", 1, "delivered"), so("b", 2, "approved")] as never);
    expect(m?.en).toContain("SO2");
    expect(m?.en).not.toContain("SO1");
  });
  it("pasa con todas entregadas (o anuladas), y sin SO", () => {
    expect(porQueNoSeAgenda(f, [so("a", 1, "delivered"), so("b", 2, "canceled")] as never)).toBeNull();
    expect(porQueNoSeAgenda(f, [])).toBeNull();
  });
  it("ordenesDeVentaDe va por pestaña", () => {
    expect(ordenesDeVentaDe([so("b", 2, "x"), so("a", 1, "x"), { id: "z", stage: "x" }] as never, "F").map((x: { id: string }) => x.id)).toEqual(["a", "b"]);
  });
  it("solo PONER fecha cuenta; quitarla no", () => {
    expect(lePoneFecha({ delivery_date: "2026-12-05" })).toBe(true);
    expect(lePoneFecha({ delivery_date: null })).toBe(false);
    expect(lePoneFecha({ account: "x" })).toBe(false);
  });
  it("updateDelivery y reprogramarOrden la aplican; la 377 la repite en la base", () => {
    const dp = readFileSync(join(__dirname, "data-provider.tsx"), "utf8");
    expect(dp.match(/porQueNoSeAgenda\(/g)?.length).toBe(2);
    const sql = readFileSync(join(__dirname, "../../supabase/migrations/377_orden_de_venta_borrador.sql"), "utf8");
    expect(sql).toContain("SO_PENDIENTE");
  });
});

describe("lo que se escribe", () => {
  const ctx = { me: { id: "u1", full_name: "Mari", store: "RDZ Pharr" }, tiendas: [{ name: "RDZ Pharr", address: "1 Main" }] as never, tipoCliente: "Customer", tipoIntertienda: "Intertienda" };
  it("Sales Order: la factura nace SIN fecha; cada SO va a la tienda del vendedor con cuenta/contacto/vendedor automáticos", () => {
    const { factura, ventas } = filasAlGuardar("customer_sales_order", { ...facturaLlena(), delivery_date: "2026-12-09" }, [soLlena(), soLlena()], ctx);
    expect(factura.delivery_date).toBeNull();
    expect(factura.order_type).toBe("Customer");
    expect(factura.assigned_sales_rep).toBe("u1");
    expect(ventas.map((v) => v.sales_order_tab)).toEqual([1, 2]);
    expect(ventas[0]).toMatchObject({ order_type: "Intertienda", delivery_name: "RDZ Pharr", delivery_address: "1 Main", account: "RDZ Pharr", so_num: "SO-9", po2: null });
    // Como Intertienda Stock: sin contacto ni teléfono (Roberto, 2026-12-04).
    expect(ventas[0]).not.toHaveProperty("contact");
    expect(ventas[0]).not.toHaveProperty("delivery_phone");
  });
  it("Customer Invoice: sin SO, y la fecha vacía queda pendiente", () => {
    const { factura, ventas } = filasAlGuardar("customer_invoice", facturaLlena(), [soLlena()], ctx);
    expect(ventas).toEqual([]);
    expect(factura.delivery_date).toBeNull();
    expect(filasAlGuardar("customer_invoice", { ...facturaLlena(), delivery_date: "2026-12-09" }, [], ctx).factura.delivery_date).toBe("2026-12-09");
  });
});

describe("el interruptor", () => {
  it("todos menos el admin: siempre el formulario nuevo, sin casilla ni ?nuevo=0", () => {
    for (const rol of ["sales", "manager", "accounting", "logistics", "driver", null]) {
      expect(veElBorrador(rol, "")).toEqual({ casilla: false, encendido: true });
      expect(veElBorrador(rol, "?nuevo=0")).toEqual({ casilla: false, encendido: true });
    }
  });
  it("el admin (rol real) conserva la casilla, marcada por defecto; ?nuevo=0 la abre desmarcada", () => {
    expect(veElBorrador("admin", "")).toEqual({ casilla: true, encendido: true });
    expect(veElBorrador("admin", "?nuevo=1")).toEqual({ casilla: true, encendido: true });
    expect(veElBorrador("admin", "?nuevo=0")).toEqual({ casilla: true, encendido: false });
  });
  it("la casilla solo se pinta si casilla; la ficha vieja de cliente no es alcanzable en un alta con el formulario nuevo", () => {
    const om = readFileSync(join(__dirname, "../components/OrderModal.tsx"), "utf8");
    expect(om).not.toContain("borradorNuevo.puede");
    expect(om.match(/borradorNuevo\.casilla &&/g)?.length).toBe(2);
    // Elegir un tipo sin ficha propia ya no apaga el formulario nuevo (no vuelve la lista vieja en la primera pantalla).
    expect(om).not.toContain('setTipoNuevo(""); setNuevoFormulario(false);');
    // En la ficha de siempre de un alta, el tipo de cliente regresa a la primera pantalla y no se ofrece «Intertienda · Customer».
    expect(om).toContain("on={eligeTipoEnLaFicha}");
    expect(om).toContain("altaConFormularioNuevo && tipoCliente && v === tipoCliente");
  });
  it("la ficha arranca con la casilla marcada (el valor de veElBorrador, no false)", () => {
    const om = readFileSync(join(__dirname, "../components/OrderModal.tsx"), "utf8");
    expect(om).toContain("useState(borradorNuevo.encendido)");
  });
  it("la ficha lo usa con el rol REAL (no el de «ver como»)", () => {
    const om = readFileSync(join(__dirname, "../components/OrderModal.tsx"), "utf8");
    expect(om).toContain("veElBorrador(realRole");
  });
});

describe("respuestas del dueño (2026-12-03)", () => {
  const so = (stage: string) => ({ id: "s", stage, sales_order_of: "F", sales_order_tab: 1 });
  it("al agendar una factura con SO se exige la ventana (la del cambio o la que ya tenía)", () => {
    expect(faltaVentanaAlAgendar({ id: "F" }, { delivery_date: "2026-12-09" }, [so("delivered")] as never)).not.toBeNull();
    expect(faltaVentanaAlAgendar({ id: "F" }, { delivery_date: "2026-12-09", delivery_windows: "8-12" }, [so("delivered")] as never)).toBeNull();
    expect(faltaVentanaAlAgendar({ id: "F", delivery_windows: "8-12" }, { delivery_date: "2026-12-09" }, [so("delivered")] as never)).toBeNull();
    expect(faltaVentanaAlAgendar({ id: "F" }, { delivery_date: "2026-12-09" }, [])).toBeNull();
  });
  it("la Sales Order no pide ventana al crearse; la etapa de las SO la decide `aprueba-la-oficina`", () => {
    const ctx = { me: { id: "u", full_name: "M", store: "P" }, tiendas: [] as never, tipoCliente: "Customer", tipoIntertienda: "Intertienda" };
    expect(filasAlGuardar("customer_sales_order", { ...facturaVacia(), delivery_windows: "8-12" }, [], ctx).factura.delivery_windows).toBeNull();
    const comp = readFileSync(join(__dirname, "../components/FormularioNuevoBorrador.tsx"), "utf8");
    expect(comp).toContain("...aprobacionDeLaSOAlCrear(me, v, de.id, settings.accounts, new Date().toISOString()), sales_order_of: de.id");
    expect(comp).toContain("{!esSO && (");
    // La parte SO ya no pregunta el tipo de orden (está arriba).
    expect(comp.slice(comp.indexOf('data-bloque="ordenes-de-venta"'), comp.indexOf("data-espera-so"))).not.toMatch(/Order type|Tipo de orden/);
  });
});

describe("contacto de la SO = supervisor de almacén de la tienda de recogida", () => {
  const tiendas = [{ name: "RDZ McAllen", address: "x", directory_ext: "105" }, { name: "RDZ Edinburg", address: "y" }] as never;
  const usuarios = [
    { full_name: "Beto", role: "warehouse", store: "RDZ McAllen", title: "Warehouse Supervisor", left_at: null },
    { full_name: "Otro", role: "warehouse", store: "RDZ Edinburg", title: "Loader", left_at: null },
  ] as never;
  it("con supervisor: su nombre y la extensión de la tienda", () => {
    expect(contactoDeLaSO("RDZ McAllen", { tiendas, usuarios })).toEqual({ contact: "Beto", delivery_phone: "105", conSupervisor: true });
  });
  it("sin supervisor: el nombre de la tienda", () => {
    expect(contactoDeLaSO("RDZ Edinburg", { tiendas, usuarios })).toEqual({ contact: "RDZ Edinburg", delivery_phone: null, conSupervisor: false });
  });
});

describe("junta 2026-12-04 (D-1269)", () => {
  const so = (id: string, tab: number, stage: string) => ({ id, stage, sales_order_of: "F", sales_order_tab: tab });
  it("«Arrived»: todas las SO vivas entregadas en la tienda; una anulada no cuenta", () => {
    expect(estadoDeLlegada({ id: "F" }, [so("a", 1, "delivered"), so("b", 2, "approved")] as never)).toMatchObject({ tieneSO: true, llegaron: false, llegadas: 1, total: 2 });
    expect(estadoDeLlegada({ id: "F" }, [so("a", 1, "delivered"), so("b", 2, "canceled")] as never)).toMatchObject({ llegaron: true, llegadas: 1, total: 1 });
    expect(estadoDeLlegada({ id: "F" }, []).tieneSO).toBe(false);
  });
  it("el tercer paso pide Invoice #, fecha y ventana", () => {
    expect(faltaParaAgendarAlLlegar({}).map((x) => x.en)).toEqual(["Invoice #", "Delivery date", "Delivery time window"]);
    expect(faltaParaAgendarAlLlegar({ invoice_num: "1", delivery_date: "2026-12-09", delivery_windows: "8-12" })).toEqual([]);
  });
  it("agendar una factura con SO exige su Invoice # (el del cambio o el que ya tiene)", () => {
    expect(faltaFacturaAlAgendar({ id: "F" }, { delivery_date: "2026-12-09" }, [so("a", 1, "delivered")] as never)).not.toBeNull();
    expect(faltaFacturaAlAgendar({ id: "F" }, { delivery_date: "2026-12-09", invoice_num: "9" }, [so("a", 1, "delivered")] as never)).toBeNull();
    expect(faltaFacturaAlAgendar({ id: "F", invoice_num: "9" }, { delivery_date: "2026-12-09" }, [so("a", 1, "delivered")] as never)).toBeNull();
    expect(faltaFacturaAlAgendar({ id: "F" }, { delivery_date: "2026-12-09" }, [])).toBeNull();
    const dp = readFileSync(join(__dirname, "data-provider.tsx"), "utf8");
    expect(dp.match(/faltaFacturaAlAgendar\(/g)?.length).toBe(2);
  });
  it("los tipos sin ficha propia vuelven a la de siempre con su tipo", () => {
    const tipos = ["Customer", "Intertienda", "Transfer", "Proveedor"];
    expect(tipoDeLaFichaDeSiempre("intertienda_stock", tipos, "Intertienda")).toBe("Intertienda");
    expect(tipoDeLaFichaDeSiempre("transfer", tipos, "Intertienda")).toBe("Transfer");
    expect(tipoDeLaFichaDeSiempre("supplier", tipos, "Intertienda")).toBe("Proveedor");
    expect(tipoDeLaFichaDeSiempre("other", tipos, "Intertienda")).toBeNull();
  });
  it("la factura guarda pin, millas, descuento y tipo de cliente del primer paso", () => {
    const ctx = { me: { id: "u", full_name: "M", store: "P" }, tiendas: [] as never, tipoCliente: "Customer", tipoIntertienda: "Intertienda" };
    const { factura } = filasAlGuardar("customer_invoice", { ...facturaLlena(), pin: [26.2, -98.2], pin_source: "manual", route_miles: 12, fee_discounted: true }, [], ctx);
    expect(factura).toMatchObject({ delivery_lat: 26.2, delivery_lng: -98.2, delivery_pin_source: "manual", route_miles: 12, fee_discounted: true });
  });
  it("la primera pantalla se queda: el formulario nuevo sale después de «Siguiente»", () => {
    const om = readFileSync(join(__dirname, "../components/OrderModal.tsx"), "utf8");
    expect(om).toContain("nuevoFormulario && fichaNueva && showFullForm");
  });
});
