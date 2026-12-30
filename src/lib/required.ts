import type { Delivery, NamedLocation, OrderTypeRule } from "@/lib/types";
import { mismaDireccion, origenEsDestino } from "@/lib/order-endpoints";
import { esTransferenciaSinVenta } from "@/lib/transferencia-sin-venta";
import { recogidaLibre } from "@/lib/recogida-libre";

// ============================================================
// Required-field rules for an order.
//
// Always required:
//   • Order Type
//   • Store (Sold From)
//   • Contact name + Delivery phone (except Intra-Tienda — no external customer)
//   • Pickup name + address
//   • Dropoff (delivery) address (dropoff name is optional)
//   • Delivery Date + Delivery Window
//   • Est. Pallets
//
// Document reference — depends on the order type:
//   • Intra-Tienda  → PO # (see the "po" rule; it used to accept any one)
//   • Transfer / Customer (picked up by the customer themselves) → optional (nothing required)
//   • Everything else (Delivery…) → Invoice # required
//
// Nothing here hard-blocks by itself: the rep is shown exactly what's missing and
// asked whether to continue anyway — except the keys in SUBMIT_BLOCKING_KEYS
// (pallets, the document, since 2026-12-17 Store (Sold From), and since 2026-12-26 having a pickup place at all).
// ============================================================

export interface MissingField {
  /** Matches the form field so the UI can highlight it. */
  key: string;
  /** True when the order is not MISSING something but CONTRADICTS itself — the same place at both
   * ends (D-267). The submit message words these differently from «still missing». */
  conflict?: boolean;
  en: string;
  es: string;
}

export type OrderTypeRules = Record<string, OrderTypeRule> | undefined;

/** Keyword-based fallback rule for a type that has no explicit rule configured
 * (a legacy type, or one an admin added without setting rules). "Customer" is
 * deliberately NOT treated as a pickup here — it's the standard delivery type. */
function fallbackRule(orderType: string): OrderTypeRule {
  const s = orderType.toLowerCase();
  // El proveedor va ANTES que el de «tienda», porque «sale de una tienda y se lleva a un
  // proveedor» no es un movimiento entre tiendas: el destino es la dirección del proveedor
  // (D-511). Sin esta línea, «proveedor» caía en el último `return` y acababa exigiendo
  // factura y tarifa, que es justo lo que el dueño dijo que no lleva.
  if (/proveedor|supplier|vendor/.test(s)) return { storeToStore: false, hasCustomer: false, docRef: "hidden" };
  if (/intra|tienda/.test(s)) return { storeToStore: true, docRef: "any" };
  if (/pick\s*-?\s*up|will\s*call|transfer|^\s*pu\s*$/.test(s)) return { storeToStore: true, docRef: "none" };
  return { storeToStore: false, docRef: "invoice" };
}

/** The effective rule for an order type: the explicit configured rule if there
 * is one, otherwise a sensible keyword-based default. */
export function orderTypeRule(orderType: string | null | undefined, rules?: OrderTypeRules): OrderTypeRule {
  const key = (orderType ?? "").trim();
  if (!key) return { storeToStore: false, docRef: "invoice" };
  const explicit = rules?.[key];
  if (explicit) return explicit;
  return fallbackRule(key);
}

/** Store-to-store move (branch → branch) — destination is another store and no
 * external customer contact is collected. */
export const isStoreToStore = (orderType: string | null | undefined, rules?: OrderTypeRules) =>
  orderTypeRule(orderType, rules).storeToStore === true;

/**
 * ¿Hay un cliente detrás? (D-511)
 *
 * Esto era `!isStoreToStore` repartido por media app, y mientras «no hay cliente» y «el destino es
 * una de mis tiendas» fueran la misma pregunta no se podía describir una orden a un **proveedor**:
 * no es un cliente, pero su destino tampoco es una de nuestras tiendas.
 *
 * El respaldo `?? storeToStore !== true` es lo que hace que esto no cambie nada de lo que ya hay:
 * un tipo que no declare `hasCustomer` responde igual que antes.
 */
export const hayClienteDetras = (orderType: string | null | undefined, rules?: OrderTypeRules) => {
  const regla = orderTypeRule(orderType, rules);
  return regla.hasCustomer ?? regla.storeToStore !== true;
};

const filled = (v: unknown) => !!String(v ?? "").trim();

/**
 * ¿Este tipo de orden vende desde una tienda, y por tanto exige «Vendido desde»?
 * - Una transferencia no vende (D-741): «Vendido desde» no existe en la ficha y `store` sigue a la recogida.
 * - El tipo de origen libre («Other», `anyOrigin`) tampoco (D-1015): no vende desde ninguna.
 * - **Uno de tienda a tienda sí, aunque lleve `anyOrigin`.** Intertienda la tiene marcada en producción, y ahí dice solo qué
 *   tiendas puede elegir ventas (D-537), no que la tienda sobre. Es la misma lectura que `recogidaLibre` (2026-12-21).
 */
function vendeDesdeUnaTienda(regla: OrderTypeRule): boolean {
  return !esTransferenciaSinVenta(regla) && (regla.anyOrigin !== true || regla.storeToStore === true);
}

/**
 * El tope duro de la recogida: lo que falta para que la orden diga dónde se recoge, o nada. Es estrecho a propósito; lo demás
 * que falte sigue siendo un aviso que se puede saltar.
 * - Tipos que venden desde una tienda (Customer, Intertienda): basta «Vendido desde», que ya es obligatoria. El motor de rutas
 *   y la hoja del chofer caen en esa tienda.
 * - Transfer: el nombre del almacén. La dirección sola no vale: Routes Manager y el chofer leen el nombre, y sin él la orden
 *   vuelve a salir como «la orden no dice la tienda».
 * - Recogida tecleada (Other, Proveedor): el nombre O la dirección. Una obra puede no tener nombre, y de un proveedor conocido
 *   puede saberse solo el nombre. «Vendido desde» no cuenta: ahí no se recoge en nuestra tienda.
 */
function faltaDondeRecoger(d: Partial<Delivery>, rules?: OrderTypeRules): MissingField[] {
  const regla = orderTypeRule(d.order_type, rules);
  if (filled(d.pickup_name)) return [];
  if (recogidaLibre(regla)) {
    return filled(d.pickup_address) ? [] : [{ key: "pickup_name", en: "Pickup place (its name or its address)", es: "Lugar de recolección (su nombre o su dirección)" }];
  }
  return vendeDesdeUnaTienda(regla) ? [] : [{ key: "pickup_name", en: "Pickup warehouse", es: "Almacén de recolección" }];
}

export function missingFields(d: Partial<Delivery>, rules?: OrderTypeRules): MissingField[] {
  const out: MissingField[] = [];

  if (!filled(d.order_type)) out.push({ key: "order_type", en: "Order Type", es: "Tipo de Orden" });
  if (!filled(d.store) && vendeDesdeUnaTienda(orderTypeRule(d.order_type, rules))) out.push({ key: "store", en: "Store (Sold From)", es: "Tienda (Vendido Desde)" });
  if (!filled(d.pickup_name)) out.push({ key: "pickup_name", en: "Pickup warehouse", es: "Almacén de recolección" });
  if (!filled(d.pickup_address)) out.push({ key: "pickup_address", en: "Pickup Address", es: "Dirección de Recolección" });
  // Dropoff Name is optional **en una entrega a cliente** — ahí lo que importa es la dirección, y el
  // nombre del sitio puede no existir (una obra).
  // La que recoge el cliente (474) no lleva dirección, día, ventana ni costo de entrega.
  const laRecogen = d.customer_pickup === true;
  if (!filled(d.delivery_address) && !laRecogen) out.push({ key: "delivery_address", en: "Delivery Address (dropoff)", es: "Dirección de Entrega (destino)" });
  // En un movimiento tienda-a-tienda NO es opcional: es la tienda destino, se elige de una lista y sin
  // ella la orden no dice a dónde va (D-309). El dueño: «in intertienda the store destination should
  // be in red as well» — o sea, que se marque como los demás campos que faltan.
  if (isStoreToStore(d.order_type, rules) && !filled(d.delivery_name)) {
    out.push({ key: "delivery_name", en: "Store destination", es: "Tienda destino" });
  }
  // Store-to-store moves have no external customer, so no contact/phone to collect.
  if (!isStoreToStore(d.order_type, rules)) {
    if (!filled(d.contact)) out.push({ key: "contact", en: "Contact name", es: "Nombre de Contacto" });
    // A usable phone: at least 7 digits once punctuation is stripped.
    if (String(d.delivery_phone ?? "").replace(/\D/g, "").length < 7) {
      out.push({ key: "delivery_phone", en: "Delivery Phone Number", es: "Teléfono de Entrega" });
    }
  }
  if (!filled(d.delivery_date) && !laRecogen) out.push({ key: "delivery_date", en: "Delivery Date", es: "Fecha de Entrega" });
  if (!filled(d.delivery_windows) && !laRecogen) out.push({ key: "delivery_windows", en: "Delivery Time Window", es: "Ventana de Entrega" });
  if (d.est_pallets == null || Number(d.est_pallets) <= 0) {
    out.push({ key: "est_pallets", en: "Est. Pallets", es: "Pallets Estimadas" });
  }

  // ---- Document reference, by order type ----
  // Which paperwork is needed is set explicitly per type (docRef rule), so
  // until a type is picked we only ask for the type itself.
  const type = d.order_type;
  if (!filled(type)) return out;

  const docRef = orderTypeRule(type, rules).docRef ?? "invoice";
  if (docRef === "any") {
    // Any one of the three is enough for a store-to-store move. SO # is not
    // required (and never flagged) — a PO # or Invoice # is what we ask for.
    if (!filled(d.po2) && !filled(d.so_num) && !filled(d.invoice_num)) {
      out.push({ key: "doc_ref", en: "PO # or Invoice # (any one)", es: "PO # o Factura # (cualquiera)" });
    }
  } else if (docRef === "po") {
    // The PO specifically, not "any one document". Intertienda used "any", so
    // an order carrying only an invoice passed validation — and then failed a
    // SEPARATE rule that auto-approval needs a PO, landing in Pending with no
    // explanation. Two rules disagreeing about the same order; this is the one
    // that now decides.
    if (!filled(d.po2)) {
      out.push({ key: "po2", en: "PO #", es: "PO #" });
    }
  } else if (docRef === "invoice") {
    // Regular customer delivery — the customer invoice is required, and the
    // delivery fee charged to the customer is mandatory (0 is allowed for a
    // free delivery; only a blank field counts as missing).
    if (!filled(d.invoice_num)) {
      out.push({ key: "invoice_num", en: "Invoice #", es: "Factura #" });
    }
    if (d.delivery_fee == null && !laRecogen) {
      out.push({ key: "delivery_fee", en: "Delivery Fee charged ($)", es: "Costo de Entrega cobrado ($)" });
    }
  }
  // docRef === "none": no document reference required (los campos se siguen pintando).
  // docRef === "hidden": tampoco, y además no se pinta ninguno (D-511).

  return out;
}

// ------------------------------------------------------------------
// Submit-time hard gate (D-049).
//
// missingFields() above is a SOFT list: the rep sees what's empty and can
// choose "Continue anyway?" — that's deliberate for most fields (an order
// with a typo'd phone shouldn't be un-submittable). But two fields let an
// order through with no way to plan or bill it: pallets (nothing to load,
// nothing to size a truck for) and the document reference (nothing to
// reconcile against). Those two must actually refuse, not just warn.
//
// Reuses missingFields() rather than re-deriving the doc-ref branch, so
// there's exactly one place that decides what "the document is missing"
// means per order type.
// ------------------------------------------------------------------
// «Store (Sold From)» se sumó el 2026-12-17 (Roberto, ayuda en Rutas sobre la PO 15942, una Intertienda sin tienda:
// «make it to where this is required to be inputted or they cant save»). Sigue sin pedirse donde no existe: en una
// transferencia (no vende, D-741) ni en el tipo de origen libre que no es de tienda a tienda (D-1015): `vendeDesdeUnaTienda`.
const SUBMIT_BLOCKING_KEYS: ReadonlySet<string> = new Set(["est_pallets", "doc_ref", "po2", "invoice_num", "store"]);

/** La orden debería tener «Store (Sold From)» y no la tiene. Para marcarla en la ficha y que se arreglen las viejas. */
export function faltaTiendaQueVende(d: Partial<Delivery>, rules?: OrderTypeRules): boolean {
  return missingFields(d, rules).some((m) => m.key === "store");
}

/** Lo que impide que una orden viva: la tienda que vende (si su tipo vende) y un sitio donde recoger. */
export function faltaTiendaORecogida(d: Partial<Delivery>, rules: OrderTypeRules): MissingField[] {
  return [
    ...missingFields(d, rules).filter((m) => m.key === "store"),
    ...faltaDondeRecoger(d, rules),
  ];
}

/** Las etapas en las que una orden puede estar incompleta. */
const ETAPAS_SIN_EXIGIR: ReadonlySet<string> = new Set(["draft", "rejected", "canceled"]);

/**
 * La misma regla en cada escritura de los proveedores de datos (como la factura, `factura-obligatoria.ts`): ninguna orden
 * queda fuera de borrador sin «Store (Sold From)» ni sin sitio de recogida cuando se **crea**, cuando **sale del borrador**
 * (o de rechazada o anulada) por cualquier botón, cuando se le **cambia el tipo** o cuando se **vacía** lo que tenía.
 *
 * Lo que no para, a propósito: tocar o mover entre etapas vivas una orden vieja que ya estaba así (chofer, fecha, aprobar,
 * recoger, entregar). Se arregla al editarla en la ficha, que sí lo pide al guardar. Tampoco una **copia** de una de esas
 * (`origen`: el resto de una carga partida, la reentrega): pararla dejaría al chofer con la carga a medias.
 */
export function escrituraSinTienda(antes: Delivery | undefined, cambioIn: Partial<Delivery>, rules: OrderTypeRules, origen?: Delivery): MissingField[] {
  const cambio = Object.fromEntries(Object.entries(cambioIn).filter(([, v]) => v !== undefined)) as Partial<Delivery>;
  const despues: Partial<Delivery> = { ...(antes ?? {}), ...cambio };
  if (ETAPAS_SIN_EXIGIR.has(despues.stage ?? "draft")) return [];
  const falta = faltaTiendaORecogida(despues, rules);
  const previa = antes ?? origen;
  if (!falta.length || !previa || ETAPAS_SIN_EXIGIR.has(previa.stage ?? "draft")) return falta;
  if ((despues.order_type ?? "").trim() !== (previa.order_type ?? "").trim()) return falta;
  const yaFaltaba = new Set(faltaTiendaORecogida(previa, rules).map((m) => m.key));
  return falta.filter((m) => !yaFaltaba.has(m.key));
}

/** La orden de la que `d` es copia: la original de una reentrega, o la carga hermana de una partida. `undefined` si es nueva. */
export function origenDeLaCopia(d: Partial<Delivery>, ordenes: readonly Delivery[]): Delivery | undefined {
  if (d.redelivery_of) return ordenes.find((x) => x.id === d.redelivery_of);
  return d.order_suffix && d.order_no != null ? ordenes.find((x) => x.order_no === d.order_no) : undefined;
}

/** The subset of missingFields() that must hard-block a draft → pending
 * submission (or a resubmit). Everything else stays a dismissible warning.
 * `tiendas` (settings.stores) is required: the same-store rule compares the
 * origin store's saved address too (D-276). */
export function submitBlockers(d: Partial<Delivery>, rules: OrderTypeRules, tiendas: NamedLocation[], rol?: string | null): MissingField[] {
  return [
    ...sinElPODeOficina(missingFields(d, rules), d, rules, rol).filter((m) => SUBMIT_BLOCKING_KEYS.has(m.key)),
    ...faltaDondeRecoger(d, rules),
    ...conflictosDeSitio(d, rules, tiendas),
  ];
}

const ROLES_DE_OFICINA = new Set(["admin", "logistics", "manager", "accounting"]);
/**
 * SOP aprobado por el dueño (2026-12-10): «la intertienda lo hace office». En una orden de tienda a tienda (Intertienda) el
 * PO lo pone la OFICINA: a quien no es oficina (ventas, chofer, almacén) no se le exige —ni se le para el envío— el PO ni
 * el «PO o factura». La orden va a «Pending Approval» (PEND APPR) por «Intertienda sin PO» y la oficina lo pone al
 * aprobar. Sin `rol`, nada cambia (las pruebas y llamadas viejas).
 */
export function sinElPODeOficina(lista: MissingField[], d: Partial<Delivery>, rules: OrderTypeRules, rol?: string | null): MissingField[] {
  if (!rol || ROLES_DE_OFICINA.has(rol) || !isStoreToStore(d.order_type, rules)) return lista;
  return lista.filter((m) => m.key !== "po2" && m.key !== "doc_ref");
}

/**
 * The body of the refusal the submit button shows (D-049, D-267): what contradicts itself first, then what is
 * still missing. Lives here since D-399 so the invoice guard on every write (`factura-obligatoria.ts`) says
 * the SAME «Still missing: • Invoice #» as the submit button, not a second wording of it.
 */
export function textoDeBloqueo(blockers: MissingField[], lang: "en" | "es"): string {
  const lista = (ms: MissingField[]) => ms.map((m) => `• ${lang === "es" ? m.es : m.en}`).join("\n");
  const faltan = blockers.filter((m) => !m.conflict);
  const choques = blockers.filter((m) => m.conflict);
  const partes: string[] = [];
  if (choques.length) partes.push(lang === "es" ? `No va a ningún sitio:\n\n${lista(choques)}` : `It goes nowhere:\n\n${lista(choques)}`);
  if (faltan.length) partes.push(lang === "es" ? `Todavía falta:\n\n${lista(faltan)}` : `Still missing:\n\n${lista(faltan)}`);
  // Dónde recoger, con palabras y no solo con el nombre del campo: hubo quien lo dejó vacío dos veces sin entender qué faltaba.
  if (faltan.some((m) => m.key === "store")) {
    partes.push(lang === "es" ? "→ Elija la tienda que vende el material: sin ella la orden no dice de dónde sale." : "→ Choose the store that is selling the material: without it the order doesn't say where it comes from.");
  }
  if (faltan.some((m) => m.key === "pickup_name")) {
    partes.push(lang === "es" ? "→ Ponga dónde recoge el chofer." : "→ Fill in where the driver picks it up.");
  }
  return partes.join("\n\n");
}

/**
 * An order that goes nowhere (D-267): «a store can't sell to itself, nor pick up and deliver at
 * itself». These also refuse, not warn — same mechanism as pallets and the document. Living here,
 * and not only in the modal's save, is what makes them apply to BOTH submit paths: the old
 * same-address check ran on save and the create-and-submit button skipped it.
 *
 * Its own function since D-276, because approving and every write that puts an order into
 * pending or approved check THIS and only this (`order-sites.ts`): extending D-049's missing-field
 * gate to approval was not asked for.
 */
export function conflictosDeSitio(d: Partial<Delivery>, rules: OrderTypeRules, tiendas: NamedLocation[]): MissingField[] {
  const out: MissingField[] = [];
  const regla = orderTypeRule(d.order_type, rules);
  if (origenEsDestino(d, regla, tiendas)) {
    // El campo que se marca es el que la persona puede cambiar, y desde D-312 es **`store` en todos
    // los tipos**: en uno que recibe, «Vendido desde» dejó de estar congelado —es justo lo que se
    // elige— y el congelado pasó a ser el destino. Con D-302 se marcaba `pickup_name` por lo contrario.
    out.push({
      key: "store", conflict: true,
      en: "The origin store and the destination store are the same",
      es: "La tienda de origen y la de destino son la misma",
    });
  }
  if (mismaDireccion(d)) {
    out.push({
      key: "delivery_address", conflict: true,
      en: "Pickup and delivery are at the same address",
      es: "La recolección y la entrega están en la misma dirección",
    });
  }
  return out;
}

/** Field keys to highlight in the form. */
export function missingKeys(d: Partial<Delivery>, rules?: OrderTypeRules): Set<string> {
  const keys = new Set(missingFields(d, rules).map((m) => m.key));
  // "doc_ref" means a PO # or Invoice # is needed — light those up. SO # is
  // optional for these (Intertienda) orders, so it's never flagged.
  if (keys.has("doc_ref")) { keys.add("po2"); keys.add("invoice_num"); }
  return keys;
}
