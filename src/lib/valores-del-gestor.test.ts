import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { blankDelivery } from "./blank-delivery";
import { etiquetaDelGestor, textoQueAbreLaOrden, valorDelGestor, type DeOrdenes } from "./valores-del-gestor";
import { COLUMNAS_DEL_GESTOR } from "./routes-columns";
import { ordenaFilas, filtraFilas } from "./orden-y-filtro";
import { fmtDate, fmtMoney } from "./utils";
import type { Delivery } from "./types";
import { valorDePrioridad } from "./prioridad";

/** Ordenar, filtrar y abrir la orden en las tablas del Gestor de Rutas (D-360). */

const mk = (over: Partial<Delivery>) => blankDelivery(over);

/**
 * Un catálogo de Órdenes de prueba con la FORMA del real: cada columna lee su campo, y la etapa depende del contexto (el
 * idioma), como en Órdenes. El real vive en un componente con JSX que vitest no carga; que la página pase ESE catálogo lo
 * fija la prueba de estructura de `routes-columns.test.ts`.
 */
type Ctx = { lang: "en" | "es" };
const ordenes: DeOrdenes<Ctx> = {
  ctx: { lang: "es" },
  catalogo: [
    { key: "stage", value: (d, c) => `${c.lang}:${d.stage}` },
    { key: "type", value: (d) => d.order_type },
    { key: "so", value: (d) => d.so_num },
    { key: "po", value: (d) => d.po2 },
    { key: "fee", value: (d) => d.delivery_fee, filterLabel: (v) => (v == null ? "—" : fmtMoney(Number(v))) },
    { key: "contact", value: (d) => d.contact },
    { key: "priority", value: (d) => valorDePrioridad(d, "es") },
    // Columnas de Órdenes que el Gestor pinta a su manera: su valor NO debe usarse aunque el catálogo lo tenga.
    { key: "invoice", value: () => "de-ordenes" },
    { key: "account", value: () => "de-ordenes" },
  ],
};

describe("valorDelGestor", () => {
  it("cada columna de «Sin asignar» saca un valor de la orden (el ID ya no es columna desde D-408)", () => {
    const d = mk({
      order_no: 501, invoice_num: "88123", account: "Cuenta A", delivery_address: "1 Calle, Pharr TX", pickup_name: "Bodega N", pickup_address: "Calle 2",
      store: "T1", actual_pallets: 3, est_pallets: 5, delivery_date: "2026-09-22", delivery_windows: "9-12", stage: "approved",
      order_type: "Customer", so_num: "SO-1", po2: "PO-1", delivery_fee: 45, contact: "Persona",
    });
    const claves = COLUMNAS_DEL_GESTOR.filter((c) => c.tablas.includes("sinAsignar")).map((c) => c.key);
    for (const k of claves) expect(valorDelGestor(k, d, ordenes), k).not.toBeNull();
    expect(valorDelGestor("__id", d)).toBeNull();
    // La ciudad (D-408): ordena y filtra por lo que se ve, no por la calle.
    expect(valorDelGestor("address", d)).toBe("Pharr");
    expect(valorDelGestor("address", mk({ delivery_address: "123 Main St" }))).toBeNull();
    expect(valorDelGestor("address", mk({ delivery_address: null }))).toBeNull();
    // Sin comas (D-423): con las ciudades conocidas que le pasa la página, la ciudad que cierra la dirección.
    expect(valorDelGestor("address", mk({ delivery_address: "9 W Robles PUERTO SUR TX" }), undefined, ["Puerto Sur"])).toBe("PUERTO SUR");
    expect(valorDelGestor("address", mk({ delivery_address: "9 W Robles PUERTO SUR TX" }))).toBeNull();
    expect(valorDelGestor("pickup", d)).toBe("Bodega N");
    expect(valorDelGestor("pallets", d)).toBe(3);
  });
  it("sin recogida con nombre cae a la dirección; sin real, al estimado; una clave desconocida da nulo", () => {
    const d = mk({ pickup_name: null, pickup_address: "Calle 2", actual_pallets: null, est_pallets: 5 });
    expect(valorDelGestor("pickup", d)).toBe("Calle 2");
    expect(valorDelGestor("pallets", d)).toBe(5);
    expect(valorDelGestor("no_existe", d, ordenes)).toBeNull();
  });
  it("D-376: las que vienen de Órdenes toman el valor de SU columna de Órdenes, con el contexto que pasa la página", () => {
    const d = mk({ stage: "approved", order_type: "Intertienda", so_num: "SO-9", po2: "PO-9", delivery_fee: 0, contact: "Otra" });
    expect(valorDelGestor("status", d, ordenes)).toBe("es:approved");
    expect(valorDelGestor("status", d, { ...ordenes, ctx: { lang: "en" } })).toBe("en:approved");
    expect(valorDelGestor("type", d, ordenes)).toBe("Intertienda");
    expect(valorDelGestor("so", d, ordenes)).toBe("SO-9");
    expect(valorDelGestor("po", d, ordenes)).toBe("PO-9");
    // El $0 es un valor, no un «sin valor»: ordena y filtra como cero.
    expect(valorDelGestor("fee", d, ordenes)).toBe(0);
    expect(valorDelGestor("contact", d, ordenes)).toBe("Otra");
    // Las que el Gestor pinta a su manera siguen con su valor, aunque Órdenes tenga una columna con esa clave.
    expect(valorDelGestor("invoice", mk({ invoice_num: "77" }), ordenes)).toBe("77");
    expect(valorDelGestor("account", mk({ account: "Cuenta B" }), ordenes)).toBe("Cuenta B");
  });
  it("la fecha se lista formateada pero filtra por el ISO; el costo se lista como dinero, como en Órdenes", () => {
    expect(etiquetaDelGestor("date")!("2026-09-22")).toBe(fmtDate("2026-09-22"));
    expect(etiquetaDelGestor("date")!("2026-09-22")).not.toBe("2026-09-22");
    expect(valorDelGestor("date", mk({ delivery_date: "2026-09-22" }))).toBe("2026-09-22");
    expect(etiquetaDelGestor("account", ordenes)).toBeUndefined();
    expect(etiquetaDelGestor("fee", ordenes)!(45)).toBe(fmtMoney(45));
    expect(etiquetaDelGestor("fee", ordenes)!(null)).toBe("—");
  });
  it("con la librería: ordenar por costo deja las sin costo al final, y filtrar por tipo cruza con el valor real", () => {
    const filas = [mk({ id: "a", delivery_fee: 40, order_type: "Customer" }), mk({ id: "b", delivery_fee: null, order_type: "Transfer" }), mk({ id: "c", delivery_fee: 90, order_type: "Transfer" })];
    const valorDe = (k: string, d: Delivery) => valorDelGestor(k, d, ordenes);
    expect(ordenaFilas(filas, (d) => valorDe("fee", d), "desc").map((d) => d.id)).toEqual(["c", "a", "b"]);
    expect(ordenaFilas(filas, (d) => valorDe("fee", d), "asc").map((d) => d.id)).toEqual(["a", "c", "b"]);
    expect(filtraFilas(filas, { type: new Set(["Transfer"]) }, valorDe).map((d) => d.id)).toEqual(["b", "c"]);
  });
});

describe("el Gestor de Rutas usa el menú en «Sin asignar» y abre la orden desde el ID y la factura (D-360)", () => {
  const pagina = readFileSync(join(process.cwd(), "src/app/(app)/routes/page.tsx"), "utf8").split("\r\n").join("\n");
  const entre = (desde: string, hasta: string) => {
    const i = pagina.indexOf(desde);
    expect(i, desde).toBeGreaterThan(-1);
    const j = pagina.indexOf(hasta, i);
    expect(j, hasta).toBeGreaterThan(i);
    return pagina.slice(i, j);
  };
  // Puesto al día por D-462: la tabla de «Sin asignar» y la de «Todas» son UNA (`tablaDeOrdenes`), que recibe en `vista.orden`
  // el estado de cada una; `ordenSinAsignar` sigue siendo el de «Sin asignar», y se lo pasa.
  const sinAsignar = () => entre("const tablaDeOrdenes = (vista: VistaDeOrdenes, opciones?: { sinRecuadroDeReparto?: boolean; plegado?: { abierta: boolean; alternar: () => void } }) => {", "const vistaDeSinAsignar: VistaDeOrdenes = {");

  it("un estado sobre las filas que la tabla ya tenía", () => {
    expect(pagina).toContain("const ordenSinAsignar = useOrdenYFiltro(unassignedShown, valorDelGestorAqui);");
    expect(pagina).toContain("filas: filasDelChip, conBusqueda: unassignedShown, orden: ordenSinAsignar,");
  });
  it("la tabla pinta SUS filas visibles, sus cabeceras con menú, su menú abierto y su barra de filtros", () => {
    const tramo = sinAsignar();
    expect(tramo).toContain("{orden.visibles.map(fila)}");
    expect(tramo).not.toContain("col={COL_ID}");
    expect(tramo).toContain("<CabeceraConMenu estado={orden} col={c}");
    expect(tramo).toContain("<MenuDeColumnaAbierto estado={orden}");
    expect(tramo).toContain("<FiltrosPuestos estado={orden}");
    expect(tramo).not.toContain("conBusqueda.map(");
  });
  it("la factura abre la orden con el mismo gesto que la tabla de paradas, parando el clic (y el ID, hasta D-408)", () => {
    // Puesto al día por D-481: en «Ruta de hoy» (solo lectura) la orden solo se abre si la persona ya puede leerla.
    const gesto = entre("const abreLaOrden = (d: Delivery)", "const facturaConSuId");
    // Nota D-544: con `{ teaching }`, porque la regla es ahora `puedeAbrirLaOrden` (sin cortes en el sandbox).
    expect(gesto).toContain("const legible = soloLectura ? ordenLegible(d.id, deliveriesLeidas, me, { teaching }) : d;");
    expect(gesto).toContain("onClick: (e: React.MouseEvent) => { e.stopPropagation(); setOpenOrder(legible); }");
    expect(gesto).toContain('textDecorationStyle: "dotted"');
    expect(gesto).toContain('title: t("Open this order", "Abrir esta orden")');
    const tramo = sinAsignar();
    expect(tramo).not.toContain('<td className="ordno" {...abreLaOrden(d)}>');
    // Nota D-548: la factura de «Sin asignar» se pinta como la de paradas (`facturaConSuId`, que usa el mismo gesto).
    // Nota D-574: la celda de la factura se parte en varias líneas (lleva el 📅 de Reprogramar en línea).
    expect(tramo).toContain('if (c.key === "invoice") return (');
    expect(tramo).toMatch(/<td key=\{c\.key\} className="ordno">\s*\{facturaConSuId\(d\)\}/);
  });
  it("en «Sin asignar», seleccionar todo es lo que se ve con los filtros puestos", () => {
    // Puesto al día por D-462: lo que se ve Y se puede marcar (`marcables`: lo visible menos lo ya hecho, que solo hay en «Todas»).
    const casilla = entre('aria-label={t("Select all", "Seleccionar todo")}', "/>");
    expect(casilla).toContain("marcables.every((d) => selectedOrders.has(d.id))");
    expect(casilla).not.toContain("conBusqueda.every");
    expect(pagina).toContain("const marcables = orden.visibles.filter((d) => !ETAPAS_HECHAS.has(d.stage));");
  });
});

describe("D-408: lo que se lee en el enlace que abre la orden", () => {
  it("la factura, tal cual; sin factura (o solo espacios), el código de la orden, marcado como no-factura", () => {
    expect(textoQueAbreLaOrden(mk({ order_no: 501, invoice_num: "INV-3013" }))).toEqual({ texto: "INV-3013", esFactura: true });
    expect(textoQueAbreLaOrden(mk({ order_no: 501, invoice_num: " 177987, 177986 " }))).toEqual({ texto: "177987, 177986", esFactura: true });
    expect(textoQueAbreLaOrden(mk({ order_no: 501, invoice_num: null }))).toEqual({ texto: "#501", esFactura: false });
    expect(textoQueAbreLaOrden(mk({ order_no: 501, invoice_num: "   " }))).toEqual({ texto: "#501", esFactura: false });
    expect(textoQueAbreLaOrden(mk({ order_no: 7, order_code: "MC-7", order_suffix: "-R", invoice_num: "" }))).toEqual({ texto: "#MC-7-R", esFactura: false });
  });
});
