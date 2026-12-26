// ============================================================
// INICIAR DEVOLUCIÓN (migración 440). El dueño, 2026-12-26: «hoy se entregó un producto equivocado a Pharr y se ocupa ir a
// recoger nuevamente y devolver a McAllen… y así como transfer la inicial, que sea DE-1234».
//
// Aquí las reglas, puras: quién puede, qué orden lo admite, de dónde se recoge, a dónde vuelve y cuántos pallets quedan. La
// base las repite en `iniciar_devolucion` y es quien manda; el demo crea la fila con `filaDeLaDevolucion`, igual que ella.
// Cómo se NOMBRA una devolución vive en `devolucion-etiqueta.ts`.
// ============================================================
import { canPlanRoutes, type CapUser } from "@/lib/constants";
import { esDevolucion } from "@/lib/devolucion-etiqueta";
import { esDomingo } from "@/lib/dia-de-entrega";
import type { TipoDeFalta } from "@/lib/faltas-de-ventas";
import { normalizaLugar } from "@/lib/order-endpoints";
import { orderTypeRule, type OrderTypeRules } from "@/lib/required";
import type { Delivery, NamedLocation } from "@/lib/types";

type Bilingue = { en: string; es: string };

export const MOTIVOS_DE_DEVOLUCION = [
  { id: "wrong_product", en: "Wrong product", es: "Producto equivocado" },
  { id: "damaged", en: "Damaged", es: "Dañado" },
  { id: "customer_returned", en: "Customer returned it", es: "El cliente lo devolvió" },
  { id: "wrong_quantity", en: "Wrong quantity", es: "Cantidad equivocada" },
  { id: "other", en: "Other", es: "Otro" },
] as const;
export type MotivoDeDevolucion = (typeof MOTIVOS_DE_DEVOLUCION)[number]["id"];
export const textoDelMotivo = (id: string | null | undefined, lang: "en" | "es"): string =>
  MOTIVOS_DE_DEVOLUCION.find((m) => m.id === id)?.[lang] ?? (id ?? "");
export const MAX_NOTA_DE_DEVOLUCION = 500;

/**
 * Quién inicia una devolución: admin, logística y quien tenga «planificar rutas», más gerente y oficina. Nunca un chofer,
 * aunque tenga ese permiso. La misma regla que la primera línea de `iniciar_devolucion`.
 */
export const puedeIniciarDevolucion = (u: CapUser | null | undefined): boolean =>
  !!u && u.role !== "driver" && (canPlanRoutes(u) || u.role === "manager" || u.role === "accounting");

/** ¿La base ya tiene la 440? Sin ella la lista no baja `devolucion_num` (columna opcional), y la opción no sale. */
export const hayDevoluciones = (d: Partial<Delivery>, local = process.env.NEXT_PUBLIC_LOCAL_MODE === "true"): boolean =>
  local || d.devolucion_num !== undefined;

const VIVA = (d: { stage?: string | null }) => d.stage !== "canceled" && d.stage !== "rejected";
const ABIERTA = (d: { stage?: string | null }) => VIVA(d) && d.stage !== "delivered";

/** Las devoluciones de una orden, de la primera a la última. */
export const devolucionesDe = <T extends Pick<Delivery, "id"> & { devolucion_de?: string | null; devolucion_num?: number | null }>(id: string, todas: readonly T[]): T[] =>
  todas.filter((d) => d.devolucion_de === id).sort((a, b) => (a.devolucion_num ?? 0) - (b.devolucion_num ?? 0));
export const devolucionAbierta = (id: string, todas: readonly Delivery[]): Delivery | null => devolucionesDe(id, todas).find(ABIERTA) ?? null;

/** Lo que se entregó: el conteo real y, sin él, el estimado. `null` si la orden no trae ninguno. */
export const palletsEntregados = (d: Pick<Delivery, "actual_pallets" | "est_pallets">): number | null => {
  const n = Number(d.actual_pallets) || Number(d.est_pallets);
  return n > 0 ? n : null;
};
/** Lo que todavía se puede devolver: lo entregado menos lo ya devuelto o en camino. */
export function palletsPorDevolver(d: Delivery, todas: readonly Delivery[]): number {
  const total = palletsEntregados(d) ?? 0;
  const ya = devolucionesDe(d.id, todas).filter(VIVA).reduce((s, x) => s + (palletsEntregados(x) ?? total), 0);
  return Math.max(0, Math.round((total - ya) * 100) / 100);
}

export type PorQueNoSeDevuelve = "etapa" | "ya_es_devolucion" | "paso" | "practica" | "sin_pallets" | "todo_devuelto";
/** ¿Se puede devolver ESTA orden? `null` = sí. Cualquier tipo, entera o partida; de un relevo, solo el último paso. */
export function porQueNoSeDevuelve(d: Delivery, todas: readonly Delivery[]): PorQueNoSeDevuelve | null {
  if (d.is_training) return "practica";
  if (d.stage !== "delivered") return "etapa";
  if (esDevolucion(d)) return "ya_es_devolucion";
  if (d.relay_step != null && (d.relay_step === 1 || todas.some((h) => h.order_no === d.order_no && !!h.is_training === !!d.is_training && (h.relay_step ?? 0) > (d.relay_step ?? 0)))) return "paso";
  if (palletsEntregados(d) == null) return "sin_pallets";
  if (palletsPorDevolver(d, todas) <= 0) return "todo_devuelto";
  return null;
}
export const TEXTO_NO_SE_DEVUELVE: Record<PorQueNoSeDevuelve, Bilingue> = {
  etapa: { en: "Only a delivered order can be returned.", es: "Solo se devuelve una orden entregada." },
  ya_es_devolucion: { en: "This order already is a return.", es: "Esta orden ya es una devolución." },
  paso: { en: "Start the return from the last step of the relay: that is where the material is.", es: "Inicia la devolución desde el último paso del relevo: ahí está el material." },
  practica: { en: "Not available on a practice order.", es: "No está disponible en una orden de práctica." },
  sin_pallets: { en: "This order has no pallet count. Fix its pallets first.", es: "Esta orden no tiene pallets. Corrige primero sus pallets." },
  todo_devuelto: { en: "Everything on this order was already returned or is on its way back.", es: "Todo lo de esta orden ya se devolvió o viene de regreso." },
};

export interface RecogidaDeLaDevolucion {
  /** La tienda de Ajustes que recibió la mercancía, o `null` si fue a un cliente. */
  tienda: NamedLocation | null;
  nombre: string;
  direccion: string;
  contacto: string;
  telefono: string;
  /** El punto del mapa (solo cliente; el de una tienda es el de Ajustes). */
  punto: { lat: number; lng: number } | null;
}

/** De dónde se recoge: la tienda que la recibió, o la dirección del cliente (la de verdad, si el chofer entregó en otra). */
export function recogidaDeLaDevolucion(d: Delivery, tiendas: readonly NamedLocation[], reglas: OrderTypeRules | undefined): RecogidaDeLaDevolucion {
  const nombre = normalizaLugar(d.delivery_name);
  const entreTiendas = orderTypeRule(d.order_type, reglas).storeToStore === true;
  const tienda = nombre ? tiendas.find((s) => normalizaLugar(s.name) === nombre && (entreTiendas || normalizaLugar(s.address) === normalizaLugar(d.delivery_address))) ?? null : null;
  if (tienda) return { tienda, nombre: tienda.name, direccion: (tienda.address ?? "").trim() || (d.delivery_address ?? ""), contacto: "", telefono: "", punto: null };
  const real = (d.delivered_address ?? "").trim();
  const enOtra = !!real && normalizaLugar(real) !== normalizaLugar(d.delivery_address);
  const pod = d.pod_lat != null && d.pod_lng != null ? { lat: d.pod_lat, lng: d.pod_lng } : null;
  const pin = d.delivery_lat != null && d.delivery_lng != null ? { lat: d.delivery_lat, lng: d.delivery_lng } : null;
  return {
    tienda: null,
    nombre: [d.delivery_name, d.account, d.contact].map((x) => (x ?? "").trim()).find(Boolean) ?? "Customer",
    direccion: real || (d.delivery_address ?? "").trim(),
    contacto: (d.contact ?? "").trim(), telefono: (d.delivery_phone ?? "").trim(),
    punto: enOtra ? pod : pin ?? pod,
  };
}

/** Las tiendas a las que puede volver: las de Ajustes con dirección, menos el sitio donde se recoge. */
export function tiendasParaDevolver(r: Pick<RecogidaDeLaDevolucion, "nombre" | "direccion">, tiendas: readonly NamedLocation[]): NamedLocation[] {
  return tiendas.filter((s) => (s.address ?? "").trim() && normalizaLugar(s.name) !== normalizaLugar(r.nombre) && normalizaLugar(s.address) !== normalizaLugar(r.direccion));
}

/** La tienda propuesta: de donde salió al principio (en un relevo, la del paso a, no la de relevo), y si no la que vendió. */
export function tiendaPropuesta(d: Delivery, todas: readonly Delivery[], posibles: readonly NamedLocation[]): string {
  const primero = d.relay_step != null ? todas.find((h) => h.order_no === d.order_no && !!h.is_training === !!d.is_training && h.relay_step === 1) : d;
  for (const n of [primero?.pickup_name, d.store]) {
    const t = normalizaLugar(n) ? posibles.find((s) => normalizaLugar(s.name) === normalizaLugar(n)) : undefined;
    if (t) return t.name;
  }
  return "";
}

/** El tipo de falta que propone cada motivo: producto o cantidad equivocada es «Wrong material / quantity»; los demás, a elegir. */
export const faltaDelMotivo = (m: string): TipoDeFalta | "" => (m === "wrong_product" || m === "wrong_quantity" ? "wrong_material" : "");

export interface DatosDeDevolucion {
  orden: string;
  tienda: string;
  motivo: MotivoDeDevolucion;
  pallets: number;
  fecha: string;
  /** El id del chofer, o `null` si queda sin asignar. */
  chofer: string | null;
  nota: string;
  /** Ya hay una devolución abierta y se quiere otra. */
  otra: boolean;
}
export const argumentosDeDevolucion = (a: DatosDeDevolucion) => ({
  p_orden: a.orden, p_tienda: a.tienda, p_motivo: a.motivo, p_pallets: a.pallets, p_fecha: a.fecha, p_chofer: a.chofer,
  p_nota: a.nota.trim() || null, p_otra: a.otra,
});
export type ResultadoDeDevolucion = { ok: true; id: string } | { ok: false; codigo: string | null; mensaje: string };

/** El error de la base (`DEVOLUCION_…`) dicho en claro. */
export function mensajeDeDevolucion(mensaje: string | null | undefined, lang: "en" | "es"): string {
  const m = mensaje ?? "";
  const di = (en: string, es: string) => (lang === "es" ? es : en);
  const codigo = codigoDeDevolucion(m);
  switch (codigo) {
    case "FORBIDDEN": return di("Only admin, logistics, office, managers or a route planner can start a return.", "Solo admin, logística, oficina, gerentes o quien planifica rutas pueden iniciar una devolución.");
    case "NO_ENCONTRADA": return di("That order is not visible to you.", "Esa orden no está a tu vista.");
    case "PRACTICA": return di(TEXTO_NO_SE_DEVUELVE.practica.en, TEXTO_NO_SE_DEVUELVE.practica.es);
    case "NO_ENTREGADA": return di(TEXTO_NO_SE_DEVUELVE.etapa.en, TEXTO_NO_SE_DEVUELVE.etapa.es);
    case "DE_DEVOLUCION": return di(TEXTO_NO_SE_DEVUELVE.ya_es_devolucion.en, TEXTO_NO_SE_DEVUELVE.ya_es_devolucion.es);
    case "PASO": return di(TEXTO_NO_SE_DEVUELVE.paso.en, TEXTO_NO_SE_DEVUELVE.paso.es);
    case "SIN_PALLETS": return di(TEXTO_NO_SE_DEVUELVE.sin_pallets.en, TEXTO_NO_SE_DEVUELVE.sin_pallets.es);
    case "MOTIVO": return di("Pick a reason.", "Elige un motivo.");
    case "NOTA": return di(`With “Other”, write a note (up to ${MAX_NOTA_DE_DEVOLUCION} characters).`, `Con «Otro», escribe una nota (hasta ${MAX_NOTA_DE_DEVOLUCION} letras).`);
    case "FECHA": return di("Pick a day from today on, not a Sunday.", "Elige un día de hoy en adelante, que no sea domingo.");
    case "YA_ABIERTA": return di("This order already has an open return.", "Esta orden ya tiene una devolución abierta.");
    case "PALLETS": { const n = /at most ([\d.]+)/.exec(m)?.[1] ?? "0"; return di(`At most ${Number(n)} pallet(s) can still be returned.`, `Se pueden devolver ${Number(n)} pallet(s) como máximo.`); }
    case "CHOFER": return di("Pick a driver from the list.", "Elige un chofer de la lista.");
    case "TIENDA": return di("Pick a store from Settings that has an address.", "Elige una tienda de Ajustes que tenga dirección.");
    case "SIN_DIRECCION": return di("The original order has no delivery address to pick up from.", "La orden original no tiene dirección de entrega de donde recoger.");
    case "MISMO_SITIO": return di("The pickup and the destination are the same place.", "La recogida y el destino son el mismo sitio.");
    default: return m ? `Error: ${m}` : di("The return could not be created.", "No se pudo crear la devolución.");
  }
}
/** «YA_ABIERTA», «PALLETS»…, o `null` si el error no es de la función. */
export const codigoDeDevolucion = (m: string | null | undefined): string | null => /DEVOLUCION_([A-Z_]+)/.exec(m ?? "")?.[1] ?? null;

/** Las mismas comprobaciones de la base, en su orden, para el demo y para no llamar de balde. `null` = pasa. */
export function problemaDeLaDevolucion(d: Delivery, todas: readonly Delivery[], a: DatosDeDevolucion, tiendas: readonly NamedLocation[], reglas: OrderTypeRules | undefined, hoy: string): string | null {
  const no = porQueNoSeDevuelve(d, todas);
  const CODIGO: Record<PorQueNoSeDevuelve, string> = { etapa: "NO_ENTREGADA", ya_es_devolucion: "DE_DEVOLUCION", paso: "PASO", practica: "PRACTICA", sin_pallets: "SIN_PALLETS", todo_devuelto: "PALLETS: at most 0" };
  if (no) return CODIGO[no];
  if (!MOTIVOS_DE_DEVOLUCION.some((m) => m.id === a.motivo)) return "MOTIVO";
  if ((a.motivo === "other" && !a.nota.trim()) || a.nota.trim().length > MAX_NOTA_DE_DEVOLUCION) return "NOTA";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(a.fecha) || a.fecha < hoy || esDomingo(a.fecha)) return "FECHA";
  if (!a.otra && devolucionAbierta(d.id, todas)) return "YA_ABIERTA";
  const quedan = palletsPorDevolver(d, todas);
  if (!(a.pallets > 0 && a.pallets <= quedan && a.pallets <= 100)) return `PALLETS: at most ${quedan}`;
  const destino = tiendas.find((s) => normalizaLugar(s.name) === normalizaLugar(a.tienda));
  if (!destino || !(destino.address ?? "").trim()) return "TIENDA";
  const r = recogidaDeLaDevolucion(d, tiendas, reglas);
  if (!r.direccion) return "SIN_DIRECCION";
  if (!tiendasParaDevolver(r, [destino]).length) return "MISMO_SITIO";
  return null;
}

const TEXTO_EN: Record<MotivoDeDevolucion, string> = { wrong_product: "wrong product", damaged: "damaged", customer_returned: "returned by the customer", wrong_quantity: "wrong quantity", other: "other" };

/** Cómo se va a llamar la próxima devolución de esa orden: lo mismo que calcula `iniciar_devolucion`. */
export function proximoNombre(d: Delivery, todas: readonly Delivery[]): Pick<Delivery, "order_code" | "devolucion_num" | "devolucion_factura"> {
  const letra = d.relay_step == null ? d.order_suffix ?? "" : "";
  const visible = `${d.order_code || d.order_no}${letra}`;
  const laFactura = [d.invoice_num, d.invoices_extra?.[0]].map((x) => (x ?? "").trim()).find(Boolean);
  let n = Math.max(0, ...devolucionesDe(d.id, todas).map((x) => x.devolucion_num ?? 0)) + 1;
  const codigoDe = (k: number) => `DE-${visible}${k > 1 ? `-${k}` : ""}`;
  while (todas.some((x) => x.order_code === codigoDe(n))) n++;
  return { order_code: codigoDe(n), devolucion_num: n, devolucion_factura: laFactura ? laFactura + letra : null };
}

/** La fila que nace, igual que en `iniciar_devolucion` (el demo). Solo los campos que lleva; el resto, en blanco. */
export function filaDeLaDevolucion(d: Delivery, todas: readonly Delivery[], a: DatosDeDevolucion, chofer: string | null, tiendas: readonly NamedLocation[], reglas: OrderTypeRules | undefined): Partial<Delivery> {
  const destino = tiendas.find((s) => normalizaLugar(s.name) === normalizaLugar(a.tienda)) as NamedLocation;
  const r = recogidaDeLaDevolucion(d, tiendas, reglas);
  const nombre = proximoNombre(d, todas), factura = nombre.devolucion_factura;
  const visible = `${d.order_code || d.order_no}${d.relay_step == null ? d.order_suffix ?? "" : ""}`;
  const nota = a.nota.trim();
  const quien = r.tienda ? "" : [r.contacto, r.telefono].filter(Boolean).join(", ");
  const conPunto = destino.lat != null && destino.lng != null;
  return {
    order_type: "Transfer", stage: r.tienda ? "approved" : "ready",
    ...nombre, devolucion_de: d.id, devolucion_motivo: a.motivo, devolucion_nota: nota || null,
    estimate_num: `Return of ${factura ? `INV ${factura}` : `#${visible}`}`,
    store: r.tienda ? r.tienda.name : destino.name, account: destino.name,
    contact: r.contacto, delivery_phone: r.telefono || null, customer_lang: r.tienda ? null : d.customer_lang ?? null,
    pickup_name: r.nombre, pickup_address: r.direccion, pickup_point_lat: r.punto?.lat ?? null, pickup_point_lng: r.punto?.lng ?? null,
    delivery_name: destino.name, delivery_address: destino.address,
    delivery_lat: destino.lat ?? null, delivery_lng: destino.lng ?? null, delivery_pin_source: conPunto ? "geocoded" : null,
    est_pallets: a.pallets, delivery_date: a.fecha, delivery_windows: new Date(a.fecha + "T12:00:00Z").getUTCDay() === 6 ? "0830-1530" : "0830-1730",
    assigned_driver: chofer, notify_pref: "none", priority: "normal", requirements: d.requirements ?? [], assigned_sales_rep: null,
    delivery_fee: null, invoice_num: null, is_training: false,
    delivery_notes: `Return of #${visible}${factura ? ` (INV ${factura})` : ""}: ${TEXTO_EN[a.motivo]}${nota ? `. ${nota}` : ""}${quien ? `. Pick up from ${quien}` : ""}`,
  };
}
/** La nota que queda en el historial de la ORIGINAL. */
export const notaEnLaOriginal = (f: Partial<Delivery>): string =>
  `Return started #${f.order_code}: ${f.pickup_name} → ${f.delivery_name}, ${f.est_pallets} pallet(s), ${f.assigned_driver || "unassigned"}`;
