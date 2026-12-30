import type { Delivery, NamedLocation, Profile } from "./types";
import { tipoDeClientePorDefecto } from "./customer-type";
import { ordersLikeOfficeManager, WEEKDAY_ALL_DAY_WINDOW } from "./constants";

/**
 * BORRADOR DEL FORMULARIO NUEVO DE ROBERTO (junta del 2026-12-03, migración 377 aplicada; revisado en la junta del
 * 2026-12-04, D-1269: factura opcional al empezar una Sales Order, sin tipo de orden en la parte SO, SO sin cuenta/contacto/
 * teléfono —como Intertienda Stock—, y el TERCER paso «al llegar»: con todas las SO en la tienda, la factura pide su número,
 * la fecha y la ventana, y solo entonces se agenda la entrega al cliente).
 *
 * Roberto (admin) rediseñó la ficha de una orden nueva en Excel. Seis tipos: Customer Invoice, Customer Sales Order,
 * Transfer, Intertienda Stock, Supplier y Other. Transfer e Intertienda Stock (y por ahora Supplier y Other) se quedan
 * con la ficha de siempre; los dos de cliente tienen su ficha propia:
 *
 *   · CUSTOMER INVOICE: una entrega a cliente normal. La fecha NO tiene valor por defecto: sin fecha = «fecha pendiente».
 *   · CUSTOMER SALES ORDER (se lee «Sales Order for Delivery» desde el 2026-12-30): UNA orden en dos partes. Primero la FACTURA (el cliente, para atenderlo ya) y después las
 *     órdenes de venta (SO1, SO2…), una por tienda de donde viene el material, que se traen a la tienda del vendedor.
 *     La entrega al cliente NO se agenda hasta que TODAS sus SO estén entregadas en la tienda.
 *   · SALES ORDER FOR CUSTOMER PICKUP (2026-12-30): lo mismo, pero el cliente la recoge en la tienda: sin dirección, fecha,
 *     ventana, tarifa ni pin (`recogida-del-cliente.ts`, columna `customer_pickup` de la 474).
 *
 * Lo guardado: la factura es una orden de cliente (el tipo de cliente de Ajustes) y cada SO es una orden tienda-a-tienda
 * (el tipo Intertienda de Ajustes) con `sales_order_of` = la factura y `sales_order_tab` = 1, 2… (377). No se crean
 * tipos nuevos en Ajustes: «Customer Invoice» y «Customer Sales Order» son dos caras del mismo tipo de cliente.
 *
 * Este archivo es la regla sin pantalla (lo que se prueba); la pantalla es `FormularioNuevoBorrador.tsx`.
 */

export type Bilingue = { en: string; es: string };

export type TipoNuevo = "customer_invoice" | "customer_sales_order" | "customer_pickup" | "transfer" | "intertienda_stock" | "supplier" | "other";

export const TIPOS_NUEVOS: readonly { valor: TipoNuevo; texto: Bilingue; fichaPropia: boolean }[] = [
  { valor: "customer_invoice", texto: { en: "Customer Invoice", es: "Customer Invoice" }, fichaPropia: true },
  // Los nombres, del dueño (2026-12-30). El valor guardado y la clave interna siguen siendo los de siempre.
  { valor: "customer_sales_order", texto: { en: "Sales Order for Delivery", es: "Sales Order for Delivery" }, fichaPropia: true },
  { valor: "customer_pickup", texto: { en: "Sales Order for Customer Pickup", es: "Sales Order for Customer Pickup" }, fichaPropia: true },
  { valor: "intertienda_stock", texto: { en: "For Stock from Store", es: "Stock para tienda" }, fichaPropia: false },
  { valor: "transfer", texto: { en: "Transfer", es: "Transfer" }, fichaPropia: false },
  { valor: "supplier", texto: { en: "Supplier", es: "Supplier" }, fichaPropia: false },
  { valor: "other", texto: { en: "Other", es: "Other" }, fichaPropia: false },
];

/**
 * El tipo que ya viene elegido al abrir una orden NUEVA (D-NEXT, 2026-12-28; cambia D-084, que abría en Intertienda): Office
 * (`accounting`) y Office Manager (`manager`) en Customer Sales Order, y lo pueden cambiar. Los demás eligen, como siempre.
 */
export function tipoNuevoAlAbrir(rol: string | null | undefined): TipoNuevo | "" {
  return ordersLikeOfficeManager(rol) ? "customer_sales_order" : "";
}

/** Lo que ventas ya no elige en el desplegable (D-NEXT, 2026-12-28). Es solo el desplegable: sus SO se siguen guardando como Intertienda. */
const TIPOS_FUERA_DE_VENTAS: readonly TipoNuevo[] = ["transfer", "intertienda_stock", "supplier"];

/** Los tipos que llevan sus SO (SO1, SO2…): el cliente la espera en su casa o la recoge en la tienda. */
export const llevaSO = (tipo: TipoNuevo | ""): boolean => tipo === "customer_sales_order" || tipo === "customer_pickup";

/** Los tipos de la primera pantalla para este rol. `conRecogida` falso (la base no tiene la 474): el de recoger no se ofrece. */
export const tiposNuevosPara = (rol: string | null | undefined, conRecogida = true) =>
  TIPOS_NUEVOS.filter((x) => (rol !== "sales" || !TIPOS_FUERA_DE_VENTAS.includes(x.valor)) && (conRecogida || x.valor !== "customer_pickup"));

/**
 * Lo mismo en el desplegable de la ficha completa, que lista los tipos de Ajustes. `conserva`: el tipo que la orden tiene
 * (o tenía al abrirla), que se ofrece siempre para que un borrador viejo se vea y se guarde bien.
 */
export function opcionesDeLaFichaPara(
  rol: string | null | undefined, valores: readonly string[], tipos: readonly string[], tipoIntertienda: string | null, conserva: readonly (string | null | undefined)[],
): string[] {
  if (rol !== "sales") return [...valores];
  const fuera = new Set(TIPOS_FUERA_DE_VENTAS.map((v) => tipoDeLaFichaDeSiempre(v, tipos, tipoIntertienda)));
  return valores.filter((v) => conserva.includes(v) || !fuera.has(v));
}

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
  /** El pin exacto (lat, lng) y de dónde salió, como en la ficha de siempre. */
  pin: [number, number] | null;
  pin_source: "manual" | "geocoded" | null;
  route_miles: number | null;
  fee_discounted: boolean;
  /** Fecha tentativa (D-NEXT, SOP del dueño 2026-12-10): solo informa; no programa ni cuenta para cupo ni rutas. "" = sin. */
  tentative_date: string;
};

/** Una pestaña SO (SO1, SO2…): el material que viene de una tienda a la tienda del vendedor. */
export type PestanaSO = {
  delivery_date: string;          // la fecha de llegada: la pone la oficina con el PO (SOP 2026-12-10); opcional aquí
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
  // La ventana arranca en «Todo el día (8:30-5:30)» (Roberto, 2026-12-10); en sábado la cambia `ventanaPorDefecto`.
  invoice_num: "", delivery_date: "", delivery_windows: WEEKDAY_ALL_DAY_WINDOW, account: "", contact: "", delivery_phone: "", delivery_fee: "",
  est_pallets: "", store: "", pickup_name: "", pickup_address: "", delivery_name: "", delivery_address: "", notes: "",
  pin: null, pin_source: null, route_miles: null, fee_discounted: false, tentative_date: "",
});
export const pestanaVacia = (): PestanaSO => ({ delivery_date: "", est_pallets: "", so_num: "", po2: "", invoice_num: "", store: "", pickup_name: "", pickup_address: "", notes: "" });

const lleno = (v: unknown) => String(v ?? "").trim().length > 0;
const numero = (v: string) => (lleno(v) ? Number(v) : NaN);

/**
 * Los campos en ROJO (obligatorios) de la parte factura, según la última captura del Excel (00-38-02). Desde la junta del
 * 2026-12-04 el Invoice # de una Sales Order es OPCIONAL al empezar («if it's a sales order, they won't have an invoice
 * number»): se exige en el tercer paso, al llegar las SO (`faltaParaAgendarAlLlegar`).
 *   · Customer Invoice: Invoice #, Account, Contact, Phone, Delivery fee, Est pallets, Store sold from, Pickup warehouse
 *     y las tres direcciones. (El tipo de orden también es rojo; aquí ya viene elegido.) El Dropoff name es OPCIONAL
 *     desde el 2026-12-10 (Roberto: «Nombre de destino es opcional», aprobado por el dueño), igual que en la Sales Order.
 *   · Customer Sales Order (bloque factura): lo mismo menos el Invoice # (ver arriba).
 *   · La que recoge el cliente: cuenta, contacto, teléfono, pallets y la tienda que vende. No se entrega: no hay más.
 */
export function obligatoriosDeLaFactura(tipo: TipoNuevo): (keyof Factura)[] {
  if (tipo === "customer_pickup") return ["account", "contact", "delivery_phone", "est_pallets", "store"];
  const base: (keyof Factura)[] = ["account", "contact", "delivery_phone", "delivery_fee", "est_pallets", "store", "pickup_name", "pickup_address", "delivery_address"];
  return tipo === "customer_invoice" ? ["invoice_num", ...base] : base;
}

/**
 * En una pestaña SO: Est pallets, SO #, Store sold from y Pickup warehouse (y su dirección). PO, fecha de llegada e Invoice
 * los pone la OFICINA (SOP aprobado por el dueño, 2026-12-10: «la intertienda lo hace office»): al vendedor no se le exigen.
 * La oficina los pone antes de aprobar la SO (`faltaParaAprobarLaSO`).
 */
export const OBLIGATORIOS_DE_LA_SO: readonly (keyof PestanaSO)[] = ["est_pallets", "so_num", "store", "pickup_name", "pickup_address"];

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
  assigned_sales_rep: { en: "Sales rep", es: "Vendedor" },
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
export function todoLoQueFalta(tipo: TipoNuevo, f: Factura, pestanas: readonly PestanaSO[], faltaElVendedor = false): Bilingue[] {
  const out: Bilingue[] = [...(faltaElVendedor ? ["assigned_sales_rep"] : []), ...faltanEnLaFactura(f, tipo)].map((k) => ({ en: `Invoice: ${textoDelCampo(k).en}`, es: `Factura: ${textoDelCampo(k).es}` }));
  if (llevaSO(tipo)) {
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
  /** El vendedor elegido por quien captura la orden de otro; `null` = aún no lo elige. Sin él, la orden es de quien la crea. */
  vendedor?: string | null;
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
 * `contactoDeLaSO`). El vendedor, de la factura y de sus SO, es quien está conectado o el que eligió la oficina (`vendedor`).
 */
export function filasAlGuardar(tipo: TipoNuevo, f: Factura, pestanas: readonly PestanaSO[], c: Contexto): { factura: Partial<Delivery>; ventas: Partial<Delivery>[] } {
  const esSO = llevaSO(tipo);
  const recoge = tipo === "customer_pickup";
  const miTienda = (c.me.store ?? "").trim();
  const vendedor = c.vendedor === undefined ? c.me.id : c.vendedor;
  const factura: Partial<Delivery> = {
    order_type: c.tipoCliente,
    invoice_num: nulo(f.invoice_num),
    delivery_date: esSO ? null : nulo(f.delivery_date),
    delivery_windows: esSO ? null : nulo(f.delivery_windows),
    account: nulo(f.account), contact: nulo(f.contact), delivery_phone: nulo(f.delivery_phone),
    delivery_fee: !recoge && lleno(f.delivery_fee) ? Number(f.delivery_fee) : null,
    est_pallets: lleno(f.est_pallets) ? Number(f.est_pallets) : null,
    store: nulo(f.store),
    pickup_name: nulo(f.pickup_name), pickup_address: nulo(f.pickup_address),
    delivery_name: nulo(f.delivery_name), delivery_address: nulo(f.delivery_address),
    delivery_notes: nulo(f.notes),
    delivery_lat: f.pin ? f.pin[0] : null, delivery_lng: f.pin ? f.pin[1] : null,
    delivery_pin_source: f.pin ? f.pin_source ?? "manual" : null,
    route_miles: f.route_miles,
    fee_discounted: f.fee_discounted,
    // Solo en una Sales Order (sin existencia): una Customer Invoice ya lleva su fecha de verdad.
    tentative_date: esSO && !recoge ? nulo(f.tentative_date ?? "") : null,
    customer_type: tipoDeClientePorDefecto(f.account),
    assigned_sales_rep: vendedor,
    // La recoge el cliente en la tienda a donde llegan sus SO: nada de lo de la entrega, aunque se tecleara con otro tipo. La
    // marca va en la misma alta, y solo aquí: sin la 474 la base no conoce la columna.
    ...(recoge ? {
      customer_pickup: true, pickup_name: miTienda || nulo(f.store), pickup_address: direccionDeTienda(miTienda || f.store, c.tiendas),
      delivery_name: null, delivery_address: null, delivery_lat: null, delivery_lng: null, delivery_pin_source: null, route_miles: null, fee_discounted: false,
    } : {}),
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
      // Automático: la tienda del vendedor (con su dirección) y su cuenta, como una Intertienda Stock de siempre (D-338: la
      // cuenta no se pinta pero se guarda). SIN contacto ni teléfono: Roberto, 2026-12-04, «Intertienda stock does not… just
      // taking up space… we have the addresses».
      delivery_name: miTienda || null, delivery_address: direccionDeTienda(miTienda, c.tiendas),
      account: miTienda || null,
      delivery_notes: nulo(s.notes),
      assigned_sales_rep: vendedor,
    }))
    : [];
  return { factura, ventas };
}

/**
 * El formulario nuevo es EL formulario de alta de órdenes de cliente (pedido del dueño, 2026-12-16: «remueve el viejo
 * formulario de órdenes… que solo quede el nuevo», «para todos excepto admin»). Todo rol que crea órdenes ve la primera
 * pantalla con los tipos de `TIPOS_NUEVOS`, y Customer Invoice / Customer Sales Order siempre van al formulario nuevo; sin
 * casilla y sin `?nuevo=0`. Solo el ADMIN (rol REAL: el admin que mira como otro rol la conserva, y nadie la gana mirando
 * como admin) conserva la casilla «Nuevo formulario (borrador)», marcada por defecto; `?nuevo=0` se la abre desmarcada.
 * `casilla` = enseña la casilla; `encendido` = cómo arranca el formulario nuevo.
 */
export function veElBorrador(rolReal: string | null | undefined, search: string): { casilla: boolean; encendido: boolean } {
  if (String(rolReal ?? "") !== "admin") return { casilla: false, encendido: true };
  return { casilla: true, encendido: new URLSearchParams(search).get("nuevo") !== "0" };
}

// ---- El tercer paso: «al llegar» (junta 2026-12-04) ---------------------------------------------------------------------

/**
 * ¿Ya llegaron a la tienda todas las SO de esta factura? Roberto: «once this arrives to the store, then this is the third
 * step… we can have something out here like "arrived"». Llegar = la SO entregada en la tienda (`delivered`); una anulada
 * no cuenta. `tieneSO` falso = no es una Customer Sales Order (no hay tercer paso).
 */
export function estadoDeLlegada<T extends Pierna>(factura: Pick<Delivery, "id">, todas: readonly T[]): { tieneSO: boolean; llegaron: boolean; llegadas: number; total: number } {
  const vivas = ordenesDeVentaDe(todas, factura.id).filter((s) => s.stage !== "canceled");
  const llegadas = vivas.filter((s) => s.stage === "delivered").length;
  return { tieneSO: vivas.length > 0 || ordenesDeVentaDe(todas, factura.id).length > 0, llegaron: llegadas === vivas.length, llegadas, total: vivas.length };
}

/** Lo que pide el tercer paso para agendar: Invoice #, fecha y ventana (los tres en rojo en su Excel, bloque «INVOICE» de abajo). */
export function faltaParaAgendarAlLlegar(v: { invoice_num?: string | null; delivery_date?: string | null; delivery_windows?: string | null }): Bilingue[] {
  const out: Bilingue[] = [];
  if (!lleno(v.invoice_num)) out.push(textoDelCampo("invoice_num"));
  if (!lleno(v.delivery_date)) out.push(textoDelCampo("delivery_date"));
  if (!lleno(v.delivery_windows)) out.push({ en: "Delivery time window", es: "Ventana de entrega" });
  return out;
}

/**
 * La regla en las escrituras (`updateDelivery` y `reprogramarOrden`): poner fecha a una factura con SO exige su Invoice #
 * (el del cambio o el que ya tiene). `null` = pasa.
 */
export function faltaFacturaAlAgendar<T extends Pierna>(
  factura: Pick<Delivery, "id"> & { invoice_num?: string | null }, patch: Partial<Delivery>, todas: readonly T[],
): Bilingue | null {
  if (!lePoneFecha(patch) || !ordenesDeVentaDe(todas, factura.id).length) return null;
  const n = "invoice_num" in patch ? patch.invoice_num : factura.invoice_num;
  if (lleno(n)) return null;
  return { en: "The invoice # is required to schedule this customer delivery (its sales orders already arrived).", es: "El número de factura es obligatorio para agendar esta entrega al cliente (sus órdenes de venta ya llegaron)." };
}

/**
 * El primer paso (la pantalla «Nueva orden» de siempre, con su desplegable) ofrece los seis tipos de Roberto. Los que no
 * tienen ficha propia siguen en la ficha de siempre CON el tipo elegido: este es el tipo de Ajustes que le toca. `null` = no
 * hay uno que case (se queda sin tipo y se elige allí).
 */
export function tipoDeLaFichaDeSiempre(valor: TipoNuevo, tipos: readonly string[], tipoIntertienda: string | null): string | null {
  const busca = (re: RegExp) => tipos.find((x) => re.test(x)) ?? null;
  switch (valor) {
    case "intertienda_stock": return tipoIntertienda;
    case "transfer": return busca(/transfer/i);
    case "supplier": return busca(/supplier|proveedor/i);
    case "other": return busca(/^(other|otro)/i);
    default: return null;
  }
}

/**
 * En qué etapa queda la factura al enviar el formulario. Una Customer Sales Order SIN Invoice # se queda en borrador
 * («esperando las SO»): un Customer no sale de borrador sin factura (D-399, la base lo repite en la 146), y Roberto la
 * quiere opcional al empezar. Sus SO sí van a aprobación. En el tercer paso, al ponerle factura, fecha y ventana, se envía.
 */
export function etapaDeLaFacturaAlCrear(f: Pick<Factura, "invoice_num">): "pending" | "draft" {
  return lleno(f.invoice_num) ? "pending" : "draft";
}

// ---- SOP del dueño (2026-12-10): la Intertienda la hace la oficina, fecha tentativa, «SO de factura» ----------------------

const OFICINA = new Set(["admin", "logistics", "manager", "accounting"]);
/** ¿Este rol es oficina (pone PO y fecha de llegada de las Intertiendas)? admin, logística, gerente de oficina y office. */
export const esOficina = (rol: string | null | undefined): boolean => OFICINA.has(String(rol ?? ""));

/**
 * Antes de APROBAR una SO (una Intertienda ligada a una factura por `sales_order_of`) la oficina le pone el PO y la fecha de
 * llegada: el vendedor ya no los da. `null` = pasa (no es una SO, no se aprueba, o ya los tiene / los trae el cambio).
 */
export function faltaParaAprobarLaSO(
  orden: (Pick<Delivery, "stage" | "po2" | "delivery_date"> & { sales_order_of?: string | null }) | null | undefined,
  destino: string,
  extra?: Partial<Delivery> | null,
): (Bilingue & { falta: Bilingue[] }) | null {
  if (!orden?.sales_order_of || destino !== "approved" || orden.stage === "approved") return null;
  const po = extra && "po2" in extra ? extra.po2 : orden.po2;
  const fecha = extra && "delivery_date" in extra ? extra.delivery_date : orden.delivery_date;
  const falta: Bilingue[] = [];
  if (!lleno(po)) falta.push({ en: "PO #", es: "PO #" });
  if (!lleno(fecha)) falta.push({ en: "arrival date", es: "fecha de llegada" });
  if (!falta.length) return null;
  return {
    falta,
    en: `Office: put the ${falta.map((x) => x.en).join(" and ")} on this sales order (Intertienda) before approving it.`,
    es: `Oficina: ponga ${falta.map((x) => x.es).join(" y ")} a esta orden de venta (Intertienda) antes de aprobarla.`,
  };
}

type ConFactura = Pick<Delivery, "id" | "invoice_num" | "order_no"> & { order_code?: string | null };

/**
 * «SO1 de factura 12345»: en la lista y en la ficha de una SO, a qué factura del cliente pertenece. Sin número de factura
 * todavía, el de la orden («SO1 de #FV220 (sin factura aún)»). Si la factura no está a la vista (p. ej. almacén de otra
 * tienda), solo «SO1 de una orden de cliente». `null` = no es una SO.
 */
export function etiquetaDeLaSO(
  so: { sales_order_of?: string | null; sales_order_tab?: number | null },
  todas: readonly ConFactura[],
): Bilingue | null {
  if (!so.sales_order_of) return null;
  const n = "SO" + (so.sales_order_tab ?? "");
  const madre = todas.find((x) => x.id === so.sales_order_of);
  if (!madre) return { en: `${n} of a customer order`, es: `${n} de una orden de cliente` };
  const factura = String(madre.invoice_num ?? "").trim();
  if (factura) return { en: `${n} of invoice ${factura}`, es: `${n} de factura ${factura}` };
  const id = "#" + (madre.order_code ?? madre.order_no);
  return { en: `${n} of ${id} (no invoice yet)`, es: `${n} de ${id} (sin factura aún)` };
}
