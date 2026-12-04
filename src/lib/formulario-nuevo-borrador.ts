import type { Delivery, NamedLocation, Profile } from "./types";

/**
 * BORRADOR DEL FORMULARIO NUEVO DE ROBERTO (junta del 2026-12-03, migración 377 escrita y SIN aplicar).
 *
 * Roberto (admin) rediseñó la ficha de una orden nueva en Excel. Seis tipos: Customer Invoice, Customer Sales Order,
 * Transfer, Intertienda Stock, Supplier y Other. Transfer e Intertienda Stock (y por ahora Supplier y Other) se quedan
 * con la ficha de siempre; los dos de cliente tienen su ficha propia:
 *
 *   · CUSTOMER INVOICE: una entrega a cliente normal. La fecha NO tiene valor por defecto: sin fecha = «fecha pendiente».
 *   · CUSTOMER SALES ORDER: UNA orden en dos partes. Primero la FACTURA (el cliente, para atenderlo ya) y después las
 *     órdenes de venta (SO1, SO2…), una por tienda de donde viene el material, que se traen a la tienda del vendedor.
 *     La entrega al cliente NO se agenda hasta que TODAS sus SO estén entregadas en la tienda.
 *
 * Lo guardado: la factura es una orden de cliente (el tipo de cliente de Ajustes) y cada SO es una orden tienda-a-tienda
 * (el tipo Intertienda de Ajustes) con `sales_order_of` = la factura y `sales_order_tab` = 1, 2… (377). No se crean
 * tipos nuevos en Ajustes: «Customer Invoice» y «Customer Sales Order» son dos caras del mismo tipo de cliente.
 *
 * Este archivo es la regla sin pantalla (lo que se prueba); la pantalla es `FormularioNuevoBorrador.tsx`.
 */

export type Bilingue = { en: string; es: string };

export type TipoNuevo = "customer_invoice" | "customer_sales_order" | "transfer" | "intertienda_stock" | "supplier" | "other";

export const TIPOS_NUEVOS: readonly { valor: TipoNuevo; texto: Bilingue; fichaPropia: boolean }[] = [
  { valor: "customer_invoice", texto: { en: "Customer Invoice", es: "Customer Invoice" }, fichaPropia: true },
  { valor: "customer_sales_order", texto: { en: "Customer Sales Order", es: "Customer Sales Order" }, fichaPropia: true },
  { valor: "transfer", texto: { en: "Transfer", es: "Transfer" }, fichaPropia: false },
  { valor: "intertienda_stock", texto: { en: "Intertienda Stock", es: "Intertienda Stock" }, fichaPropia: false },
  { valor: "supplier", texto: { en: "Supplier", es: "Supplier" }, fichaPropia: false },
  { valor: "other", texto: { en: "Other", es: "Other" }, fichaPropia: false },
];

/** La parte FACTURA (Customer Invoice entera, o el primer bloque de Customer Sales Order). */
export type Factura = {
  invoice_num: string;
  delivery_date: string;          // "" = fecha pendiente
  delivery_windows: string;
  account: string;
  contact: string;
  delivery_phone: string;
  delivery_fee: string;           // texto del campo; "" = falta
  est_pallets: string;
  store: string;                  // vendido desde
  pickup_name: string;
  pickup_address: string;
  delivery_name: string;
  delivery_address: string;
  notes: string;
};

/** Una pestaña SO (SO1, SO2…): el material que viene de una tienda a la tienda del vendedor. */
export type PestanaSO = {
  delivery_date: string;
  est_pallets: string;
  so_num: string;
  po2: string;                    // lo pone la oficina después (Carlos Fuentes)
  invoice_num: string;            // lo pone la oficina después (Angel)
  store: string;
  pickup_name: string;
  pickup_address: string;
  notes: string;
};

export const facturaVacia = (): Factura => ({
  invoice_num: "", delivery_date: "", delivery_windows: "", account: "", contact: "", delivery_phone: "", delivery_fee: "",
  est_pallets: "", store: "", pickup_name: "", pickup_address: "", delivery_name: "", delivery_address: "", notes: "",
});
export const pestanaVacia = (): PestanaSO => ({ delivery_date: "", est_pallets: "", so_num: "", po2: "", invoice_num: "", store: "", pickup_name: "", pickup_address: "", notes: "" });

const lleno = (v: unknown) => String(v ?? "").trim().length > 0;
const numero = (v: string) => (lleno(v) ? Number(v) : NaN);

/**
 * Los campos en ROJO (obligatorios) de la parte factura, según la última captura del Excel (00-38-02):
 *   · Customer Invoice: Invoice #, Account, Contact, Phone, Delivery fee, Est pallets, Store sold from, Pickup warehouse,
 *     Dropoff name y las tres direcciones. (El tipo de orden también es rojo; aquí ya viene elegido.)
 *   · Customer Sales Order (bloque factura): lo mismo menos Dropoff name, que en su captura está en negro (la dirección sí).
 */
export function obligatoriosDeLaFactura(tipo: TipoNuevo): (keyof Factura)[] {
  const base: (keyof Factura)[] = ["invoice_num", "account", "contact", "delivery_phone", "delivery_fee", "est_pallets", "store", "pickup_name", "pickup_address", "delivery_address"];
  return tipo === "customer_invoice" ? [...base, "delivery_name"] : base;
}

/** En una pestaña SO: Delivery date, Est pallets, SO #, Store sold from y Pickup warehouse (y su dirección). PO e Invoice los pone la oficina. */
export const OBLIGATORIOS_DE_LA_SO: readonly (keyof PestanaSO)[] = ["delivery_date", "est_pallets", "so_num", "store", "pickup_name", "pickup_address"];

const TEXTO_DEL_CAMPO: Record<string, Bilingue> = {
  invoice_num: { en: "Invoice #", es: "Factura #" },
  account: { en: "Account", es: "Cuenta" },
  contact: { en: "Contact name", es: "Nombre de contacto" },
  delivery_phone: { en: "Phone number", es: "Teléfono" },
  delivery_fee: { en: "Delivery fee", es: "Costo de entrega" },
  est_pallets: { en: "Est. pallets", es: "Pallets estimadas" },
  store: { en: "Store sold from", es: "Vendido desde" },
  pickup_name: { en: "Pickup warehouse", es: "Almacén de recolección" },
  pickup_address: { en: "Pickup address", es: "Dirección de recolección" },
  delivery_name: { en: "Dropoff name", es: "Nombre de destino" },
  delivery_address: { en: "Dropoff address", es: "Dirección de destino" },
  delivery_date: { en: "Delivery date", es: "Fecha de entrega" },
  so_num: { en: "SO #", es: "SO #" },
};
export const textoDelCampo = (k: string): Bilingue => TEXTO_DEL_CAMPO[k] ?? { en: k, es: k };

/** Lo que falta en la parte factura. El teléfono vale con 7 dígitos o más; la tarifa 0 vale (entrega gratis); los pallets, más de 0. */
export function faltanEnLaFactura(f: Factura, tipo: TipoNuevo): (keyof Factura)[] {
  return obligatoriosDeLaFactura(tipo).filter((k) => {
    if (k === "delivery_phone") return String(f.delivery_phone).replace(/\D/g, "").length < 7;
    if (k === "delivery_fee") return !(numero(f.delivery_fee) >= 0);
    if (k === "est_pallets") return !(numero(f.est_pallets) > 0);
    return !lleno(f[k]);
  });
}

export function faltanEnLaSO(s: PestanaSO): (keyof PestanaSO)[] {
  return OBLIGATORIOS_DE_LA_SO.filter((k) => (k === "est_pallets" ? !(numero(s.est_pallets) > 0) : !lleno(s[k])));
}

/** Todo lo que falta, con el nombre de la parte: «Factura: Account», «SO2: SO #». Vacío = se puede guardar. */
export function todoLoQueFalta(tipo: TipoNuevo, f: Factura, pestanas: readonly PestanaSO[]): Bilingue[] {
  const out: Bilingue[] = faltanEnLaFactura(f, tipo).map((k) => ({ en: `Invoice: ${textoDelCampo(k).en}`, es: `Factura: ${textoDelCampo(k).es}` }));
  if (tipo === "customer_sales_order") {
    if (!pestanas.length) out.push({ en: "Add at least one sales order (SO1)", es: "Agregue al menos una orden de venta (SO1)" });
    pestanas.forEach((s, i) => faltanEnLaSO(s).forEach((k) => out.push({ en: `SO${i + 1}: ${textoDelCampo(k).en}`, es: `SO${i + 1}: ${textoDelCampo(k).es}` })));
  }
  return out;
}

// ---- La regla de agendar ---------------------------------------------------------------------------------------------

type Pierna = Pick<Delivery, "id" | "stage"> & { sales_order_of?: string | null; sales_order_tab?: number | null; is_training?: boolean };

/** Las SO de una factura (las filas con `sales_order_of` = su id), en orden de pestaña. */
export function ordenesDeVentaDe<T extends Pierna>(todas: readonly T[], facturaId: string): T[] {
  return todas.filter((x) => x.sales_order_of === facturaId).sort((a, b) => (a.sales_order_tab ?? 0) - (b.sales_order_tab ?? 0));
}

/**
 * LA REGLA de Roberto: «they cannot program an invoice without this being delivered». La entrega al cliente (la factura)
 * no se agenda —no recibe fecha— mientras quede alguna de sus SO sin entregar en la tienda. Una SO anulada no cuenta
 * (ya no va a llegar nada por ella). `null` = se puede agendar (o no tiene SO). La base lo repite (377,
 * `guard_factura_espera_so`).
 */
export function porQueNoSeAgenda<T extends Pierna>(factura: Pick<Delivery, "id">, todas: readonly T[]): Bilingue | null {
  const faltan = ordenesDeVentaDe(todas, factura.id).filter((s) => s.stage !== "delivered" && s.stage !== "canceled");
  if (!faltan.length) return null;
  const cuales = faltan.map((s) => `SO${s.sales_order_tab ?? "?"}`).join(", ");
  return {
    en: `Not yet: the customer delivery stays on pending date until all its sales orders arrive at the store (missing: ${cuales}).`,
    es: `Todavía no: la entrega al cliente se queda con fecha pendiente hasta que lleguen a la tienda todas sus órdenes de venta (faltan: ${cuales}).`,
  };
}

/**
 * El dueño (2026-12-03): la ventana de entrega de una Sales Order se pide SOLO al agendarla (que solo se puede cuando ya
 * llegaron todas sus SO). Al ponerle fecha a una factura con SO, la ventana tiene que quedar puesta (la del cambio o la que
 * ya tenía). `null` = pasa (o no es una factura con SO).
 */
export function faltaVentanaAlAgendar<T extends Pierna>(
  factura: Pick<Delivery, "id"> & { delivery_windows?: string | null }, patch: Partial<Delivery>, todas: readonly T[],
): Bilingue | null {
  if (!lePoneFecha(patch) || !ordenesDeVentaDe(todas, factura.id).length) return null;
  const ventana = "delivery_windows" in patch ? patch.delivery_windows : factura.delivery_windows;
  if (lleno(ventana)) return null;
  return { en: "Pick the delivery time window when scheduling this customer delivery.", es: "Elija la ventana de entrega al agendar esta entrega al cliente." };
}

/** ¿Esta escritura le pone fecha a la orden? (Quitarla o no tocarla siempre pasa.) */
export const lePoneFecha = (patch: Partial<Delivery>): boolean => "delivery_date" in patch && lleno(patch.delivery_date);

// ---- Lo que se escribe ------------------------------------------------------------------------------------------------

export type Contexto = {
  me: Pick<Profile, "id" | "full_name" | "store">;
  /** Los usuarios (para hallar al supervisor de almacén de la tienda de recogida). Opcional en las pruebas viejas. */
  usuarios?: readonly Pick<Profile, "full_name" | "role" | "store" | "title" | "left_at">[];
  tiendas: readonly NamedLocation[];
  tipoCliente: string;      // el tipo de cliente de Ajustes
  tipoIntertienda: string;  // el tipo tienda-a-tienda que recibe (Intertienda) de Ajustes
};

const nulo = (v: string) => (lleno(v) ? v.trim() : null);
const direccionDeTienda = (nombre: string | null | undefined, tiendas: readonly NamedLocation[]) =>
  tiendas.find((t) => t.name.trim().toLowerCase() === String(nombre ?? "").trim().toLowerCase())?.address ?? null;

/**
 * Contacto AUTOMÁTICO de una SO (respuesta de Roberto, 2026-12-03): el supervisor de almacén de la tienda de RECOGIDA, con
 * su teléfono. No hay un campo «supervisor» en la app: es el usuario activo de rol almacén de esa tienda cuyo título dice
 * «supervisor». Ningún perfil guarda teléfono personal, así que el teléfono es la extensión de la tienda en el directorio
 * (`directory_ext`). Sin supervisor: contacto = el nombre de la tienda, con el mismo teléfono.
 */
export function contactoDeLaSO(tienda: string | null | undefined, c: Pick<Contexto, "tiendas" | "usuarios">): { contact: string | null; delivery_phone: string | null; conSupervisor: boolean } {
  const n = String(tienda ?? "").trim().toLowerCase();
  if (!n) return { contact: null, delivery_phone: null, conSupervisor: false };
  const sup = (c.usuarios ?? []).find((u) => u.role === "warehouse" && !u.left_at && String(u.store ?? "").trim().toLowerCase() === n && /supervis/i.test(u.title ?? ""));
  const fila = c.tiendas.find((t) => t.name.trim().toLowerCase() === n);
  const tel = (fila?.directory_ext ?? "").trim() || null;
  return sup ? { contact: sup.full_name, delivery_phone: tel, conSupervisor: true } : { contact: fila?.name ?? String(tienda).trim(), delivery_phone: tel, conSupervisor: false };
}

/**
 * Las filas a crear. La factura nace SIN fecha si es una Sales Order (no se puede agendar hasta que lleguen las SO) o si
 * se dejó vacía (fecha pendiente). Cada SO va de su tienda a la tienda del vendedor; cuenta, contacto y destino son
 * AUTOMÁTICOS (cuenta = la tienda del vendedor; contacto y teléfono = el supervisor de almacén de la tienda de recogida,
 * `contactoDeLaSO`), igual que el vendedor: quien está conectado.
 */
export function filasAlGuardar(tipo: TipoNuevo, f: Factura, pestanas: readonly PestanaSO[], c: Contexto): { factura: Partial<Delivery>; ventas: Partial<Delivery>[] } {
  const esSO = tipo === "customer_sales_order";
  const miTienda = (c.me.store ?? "").trim();
  const factura: Partial<Delivery> = {
    order_type: c.tipoCliente,
    invoice_num: nulo(f.invoice_num),
    delivery_date: esSO ? null : nulo(f.delivery_date),
    delivery_windows: esSO ? null : nulo(f.delivery_windows),
    account: nulo(f.account), contact: nulo(f.contact), delivery_phone: nulo(f.delivery_phone),
    delivery_fee: lleno(f.delivery_fee) ? Number(f.delivery_fee) : null,
    est_pallets: lleno(f.est_pallets) ? Number(f.est_pallets) : null,
    store: nulo(f.store),
    pickup_name: nulo(f.pickup_name), pickup_address: nulo(f.pickup_address),
    delivery_name: nulo(f.delivery_name), delivery_address: nulo(f.delivery_address),
    delivery_notes: nulo(f.notes),
    assigned_sales_rep: c.me.id,
  };
  const ventas: Partial<Delivery>[] = esSO
    ? pestanas.map((s, i) => ({
      order_type: c.tipoIntertienda,
      sales_order_tab: i + 1,
      delivery_date: nulo(s.delivery_date),
      est_pallets: lleno(s.est_pallets) ? Number(s.est_pallets) : null,
      so_num: nulo(s.so_num), po2: nulo(s.po2), invoice_num: nulo(s.invoice_num),
      store: nulo(s.store),
      pickup_name: nulo(s.pickup_name), pickup_address: nulo(s.pickup_address),
      // Automático: la tienda del vendedor (con su dirección), su cuenta y el vendedor como contacto.
      delivery_name: miTienda || null, delivery_address: direccionDeTienda(miTienda, c.tiendas),
      account: miTienda || null,
      ...(({ contact, delivery_phone }) => ({ contact, delivery_phone }))(contactoDeLaSO(s.pickup_name, c)),
      delivery_notes: nulo(s.notes),
      assigned_sales_rep: c.me.id,
    }))
    : [];
  return { factura, ventas };
}

/** «Nuevo formulario (borrador)»: solo el admin de verdad (no el que mira como otro rol lo pierde) y apagado por defecto. */
export function veElBorrador(rolReal: string | null | undefined, search: string): { puede: boolean; encendidoPorEnlace: boolean } {
  const puede = rolReal === "admin";
  return { puede, encendidoPorEnlace: puede && new URLSearchParams(search).get("nuevo") === "1" };
}
