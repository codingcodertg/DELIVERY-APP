/**
 * «Juntar órdenes» (merge orders). El dueño, 2026-12-02: órdenes del MISMO cliente, la MISMA dirección de entrega y la
 * MISMA fecha se juntan en una: la principal recibe las facturas de las otras como facturas agregadas (`invoices_extra`,
 * D-339), suma sus pallets y su cargo de envío, y las otras quedan anuladas con la nota «Merged into #<código>».
 * Solo admin y logística; cualquier etapa.
 *
 * Lo de aquí es la regla, sin pantalla: el espejo de `juntar_ordenes` (migración 373), que es quien de verdad decide y
 * escribe en una transacción. Se dice antes de mandar, para que el diálogo no deje confirmar algo que la base rechazaría.
 */
import { orderTypeRule, type OrderTypeRules } from "./required";
import type { Delivery } from "./types";
import { orderLabel } from "./utils";

export type Texto = { en: string; es: string };

/** Quién junta: admin y logística (el «Logistics Manager»). */
export function puedeJuntarOrdenes(rol: string | null | undefined): boolean {
  return rol === "admin" || rol === "logistics";
}

const norm = (s: string | null | undefined) => (s ?? "").trim().replace(/\s+/g, " ").toLowerCase();
const facturaComparable = (s: string | null | undefined) => (s ?? "").replace(/[\s#]/g, "").toLowerCase();

/** Los pallets en uso de una orden: el recuento si lo hay, si no la estimación (`pallets_de_la_carga` en la base). */
export function palletsEnUso(d: Pick<Delivery, "actual_pallets" | "est_pallets">): number {
  return Number(d.actual_pallets ?? d.est_pallets ?? 0) || 0;
}

/** ¿Mismo cliente? Por `customer_id` si las dos lo tienen; si no, por la cuenta escrita (sin mayúsculas ni espacios). */
export function mismoCliente(a: Delivery, b: Delivery): boolean {
  if (a.customer_id != null && b.customer_id != null) return String(a.customer_id) === String(b.customer_id);
  return norm(a.account) !== "" && norm(a.account) === norm(b.account);
}

/** Por qué una orden no puede entrar en un juntar (por sí sola), o null. */
export function porQueNoEntra(d: Delivery, reglas?: OrderTypeRules): Texto | null {
  const x = "#" + orderLabel(d);
  if (d.stage === "canceled") return { en: `${x} is canceled and cannot be merged.`, es: `${x} está anulada y no se puede juntar.` };
  if (d.relay_step != null) return { en: `${x} is a relay transfer step and cannot be merged.`, es: `${x} es un paso de relevo y no se puede juntar.` };
  if (d.order_suffix) return { en: `${x} is a split load: join its loads first.`, es: `${x} es una carga partida: junte primero sus cargas.` };
  if (orderTypeRule(d.order_type, reglas).storeToStore) return { en: `${x} is a store-to-store order (${d.order_type}) and cannot be merged.`, es: `${x} es de tienda a tienda (${d.order_type}) y no se puede juntar.` };
  return null;
}

/**
 * Por qué estas órdenes no se pueden juntar con `principal` como la que se queda, o null si se puede. Mismas reglas y
 * mismo orden que `juntar_ordenes` (373).
 */
export function porQueNoSeJuntan(principal: Delivery, otras: readonly Delivery[], reglas?: OrderTypeRules): Texto | null {
  if (!otras.length) return { en: "Pick at least two orders.", es: "Elija al menos dos órdenes." };
  if (otras.length > 20) return { en: "At most 20 orders at once.", es: "Como mucho 20 órdenes a la vez." };
  for (const d of [principal, ...otras]) {
    const no = porQueNoEntra(d, reglas);
    if (no) return no;
  }
  for (const d of otras) {
    const x = "#" + orderLabel(d);
    if (!!d.is_training !== !!principal.is_training) return { en: "Practice and real orders are not merged.", es: "No se juntan órdenes de práctica con reales." };
    if (!d.delivery_date || d.delivery_date !== principal.delivery_date) return { en: `${x} has a different (or no) delivery date.`, es: `${x} tiene otra fecha de entrega (o ninguna).` };
    if (!norm(principal.delivery_address) || norm(d.delivery_address) !== norm(principal.delivery_address)) return { en: `${x} goes to a different delivery address.`, es: `${x} va a otra dirección de entrega.` };
    if (!mismoCliente(principal, d)) return { en: `${x} is for a different customer.`, es: `${x} es de otro cliente.` };
    if (norm(d.store) !== norm(principal.store)) return { en: `${x} is picked up at a different store.`, es: `${x} se recoge en otra tienda.` };
    if (d.stage === "delivered") return { en: `${x} is delivered: a delivered order can only be the main one.`, es: `${x} está entregada: una entregada solo puede ser la principal.` };
  }
  return null;
}

/** La que se propone como principal: una entregada si la hay (solo ella puede quedarse); si no, la de número más bajo. */
export function principalPropuesta(ordenes: readonly Delivery[]): Delivery | null {
  if (!ordenes.length) return null;
  const entregada = ordenes.find((d) => d.stage === "delivered");
  if (entregada) return entregada;
  return [...ordenes].sort((a, b) => (a.order_no ?? 0) - (b.order_no ?? 0))[0];
}

export type ResultadoDeJuntar = {
  /** Las facturas agregadas que tendrá la principal (las suyas y las nuevas, sin repetir). */
  facturasExtra: string[];
  /** Solo las que se añaden. */
  nuevas: string[];
  pallets: number;
  /** El cargo sumado; null si ninguna lo tenía. */
  cargo: number | null;
  po: string | null;
  so: string | null;
};

const unirLista = (base: string | null | undefined, mas: string | null | undefined): string | null => {
  const todas = (base ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const m = (mas ?? "").trim();
  if (m && !todas.some((t) => t.toLowerCase() === m.toLowerCase())) todas.push(m);
  return todas.length ? todas.join(", ") : null;
};

/** Lo que quedará en la principal: lo mismo que calcula `juntar_ordenes`. */
export function resultadoDeJuntar(principal: Delivery, otras: readonly Delivery[]): ResultadoDeJuntar {
  const propia = facturaComparable(principal.invoice_num);
  const facturasExtra = [...(principal.invoices_extra ?? [])];
  const nuevas: string[] = [];
  let po = principal.po2 ?? null, so = principal.so_num ?? null;
  let cargo: number | null = principal.delivery_fee ?? null;
  let pallets = palletsEnUso(principal);
  for (const d of [...otras].sort((a, b) => (a.order_no ?? 0) - (b.order_no ?? 0))) {
    for (const f of [d.invoice_num, ...(d.invoices_extra ?? [])]) {
      const c = facturaComparable(f);
      if (!c || c === propia || facturasExtra.some((x) => facturaComparable(x) === c)) continue;
      facturasExtra.push(f!.trim());
      nuevas.push(f!.trim());
    }
    po = unirLista(po, d.po2);
    so = unirLista(so, d.so_num);
    pallets += palletsEnUso(d);
    if (d.delivery_fee != null) cargo = (cargo ?? 0) + Number(d.delivery_fee);
  }
  return { facturasExtra, nuevas, pallets, cargo, po, so };
}

/** La nota de anulación de cada orden juntada (la misma que escribe la base). */
export function notaDeJuntada(principal: Delivery): string {
  return `Merged into #${orderLabel(principal)}`;
}

/** El error de `juntar_ordenes`, dicho para quien lo lee. Sin código conocido, null (se enseña tal cual). */
export function mensajeDeJuntar(mensaje: string, lang: "en" | "es"): string | null {
  const m = /^(JUNTAR_[A-Z_]+):\s*(.*)$/.exec(mensaje.trim());
  if (!m) return null;
  if (m[1] === "JUNTAR_FORBIDDEN") return lang === "es" ? "Solo admin o logística pueden juntar órdenes." : "Only admin or logistics can merge orders.";
  return m[2] || m[1];
}
