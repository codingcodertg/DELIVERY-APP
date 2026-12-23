/**
 * El alta de un cliente por vendedor o gerente es una SOLICITUD que aprueba el admin (D-743, 2026-10-29; migración 216).
 *
 * El dueño: «nuevo cliente no es que lo agregan, es que ellos ponen la info y llenan un formulario, pero para ellos y
 * para manager ellos deben mandar eso como request para que el admin lo apruebe».
 *
 * - Quién solicita (`altaEsSolicitud`): vendedor y gerente. El admin crea directo, como siempre.
 * - El mismo formulario de alta (D-664, varias tiendas); al «Enviar solicitud» se guarda en `erp.customer_requests`
 *   (`cuerpoDeSolicitud`: las tiendas y los campos, sin `store` ni `company_id`) y se avisa al admin por el canal que ya
 *   mira: una solicitud de ayuda (`/api/help`, D-311) con `mensajeDeAltaPendiente`.
 * - El admin ve «Solicitudes» en Clientes y aprueba o rechaza; aprobar crea las filas (una por tienda, misma empresa,
 *   `created_by` = quien pidió) con `erp.aprueba_solicitud_de_cliente`.
 */
import type { UserRole } from "@/lib/types";
import { puedeEditar } from "./reglas";
import type { Parche } from "./reglas";

/** D-865 (242): «review» = Revisar: en espera porque algo hay que comprobar; sale de Pendientes. */
export type EstadoDeSolicitud = "pending" | "review" | "approved" | "rejected";

export interface SolicitudDeCliente {
  id: number;
  /** D-780 (221): 'alta' (216) o 'edicion' de una fila (`customer_id`): `payload` solo con lo que cambia, `before` con lo que había, `note` el porqué. */
  /** D-NEXT (429): 'tienda' = «pedir otra tienda» de la fila `customer_id`: `stores` = la tienda pedida, `payload` = {modo}. La cuenta y la tienda de origen salen SIEMPRE de la fila viva. */
  kind: "alta" | "edicion" | "asociacion" | "tienda";
  customer_id: number | null;
  before: Record<string, unknown> | null;
  note: string | null;
  requested_by: string;
  /** El nombre de quien pidió, si el almacén lo pudo poner. */
  requested_name: string | null;
  stores: string[];
  payload: Record<string, unknown>;
  status: EstadoDeSolicitud;
  created_at: string;
  decided_at: string | null;
  decision_note: string | null;
  created_ids: number[] | null;
  /** D-865 (242): la nota de «Revisar» (qué hay que comprobar) y cuándo; null sin la 242. */
  review_note?: string | null;
  reviewed_at?: string | null;
  /** D-865 (242): lo que mandó quien pidió, si el admin corrigió la solicitud (`payload` es ya lo corregido). */
  payload_original?: Record<string, unknown> | null;
  corrected_at?: string | null;
  /** D-NEXT (429): cuándo y quién la marcó «capturada en QuickBooks»; null sin marcar o sin la 429. */
  qb_entered_at?: string | null;
  qb_entered_by?: string | null;
  qb_entered_name?: string | null;
  /** Los nombres de los vendedores que salen en lo pedido (`rep_id`, `rep2_id`), por id: en la tarjeta no sale el id (D-707). */
  nombres_de_vendedor?: Record<string, string>;
}

/** D-NEXT (429): «pedir otra tienda»: agregarla (sigue también en la de hoy) o cambiarlo a ella. */
export type ModoDeTienda = "agregar" | "cambiar";

/** D-NEXT (429): lo que se escribe al pedir otra tienda para una fila: una solicitud de clase 'tienda'. */
export function cuerpoDePeticionDeTienda(cliente: { id: number }, tienda: string, modo: ModoDeTienda, nota: string) {
  return {
    kind: "tienda" as const,
    customer_id: cliente.id,
    stores: [tienda.trim().toUpperCase()],
    payload: { modo },
    note: nota.trim() || null,
  };
}

/** D-NEXT (429): aprobada y aún sin la marca de QuickBooks (lo que la oficina tiene que capturar). */
export const sinCapturarEnQb = (s: Pick<SolicitudDeCliente, "status" | "qb_entered_at">): boolean => s.status === "approved" && !s.qb_entered_at;

export function altaEsSolicitud(role: UserRole | null | undefined): boolean {
  return role === "sales" || role === "manager" || role === "accounting"; // D-800 (226): la oficina también pide
}

/**
 * D-800 (226): quién ve el botón «Nuevo cliente» / «Solicitar cliente nuevo»: quien edita (admin, gerente, vendedor) y
 * la oficina, que NO edita pero sí pide el alta (el dueño: «solo dale la opción de add new customer»). Espejo de
 * erp.customers_can_request().
 */
export function puedeDarDeAlta(role: UserRole | null | undefined): boolean {
  return puedeEditar(role) || role === "accounting";
}

/** Lo que se escribe en la base: las tiendas marcadas y los campos del formulario (la fila, sin tienda ni empresa). */
export function cuerpoDeSolicitud(parche: Parche, tiendas: readonly string[]): { stores: string[]; payload: Record<string, unknown> } {
  const payload: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(parche)) {
    if (k === "store" || k === "company_id" || v === undefined) continue;
    payload[k] = v;
  }
  return { stores: [...new Set(tiendas.map((s) => s.trim()).filter(Boolean))], payload };
}

const texto = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);
const numero = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

export function solicitudDeLaBase(f: Record<string, unknown>): SolicitudDeCliente {
  const estado = f.status === "approved" || f.status === "rejected" || f.status === "review" ? f.status : "pending";
  return {
    id: Number(f.id),
    kind: f.kind === "edicion" || f.kind === "asociacion" || f.kind === "tienda" ? f.kind : "alta",
    customer_id: numero(f.customer_id),
    before: f.before && typeof f.before === "object" && !Array.isArray(f.before) ? (f.before as Record<string, unknown>) : null,
    note: texto(f.note),
    requested_by: String(f.requested_by ?? ""),
    requested_name: texto(f.requested_name),
    stores: Array.isArray(f.stores) ? f.stores.filter((s): s is string => typeof s === "string") : [],
    payload: f.payload && typeof f.payload === "object" && !Array.isArray(f.payload) ? (f.payload as Record<string, unknown>) : {},
    status: estado,
    created_at: String(f.created_at ?? ""),
    decided_at: texto(f.decided_at),
    decision_note: texto(f.decision_note),
    created_ids: Array.isArray(f.created_ids) ? f.created_ids.map(numero).filter((n): n is number => n !== null) : null,
    review_note: texto(f.review_note),
    reviewed_at: texto(f.reviewed_at),
    payload_original: f.payload_original && typeof f.payload_original === "object" && !Array.isArray(f.payload_original) ? (f.payload_original as Record<string, unknown>) : null,
    corrected_at: texto(f.corrected_at),
    qb_entered_at: texto(f.qb_entered_at),
    qb_entered_by: texto(f.qb_entered_by),
    qb_entered_name: texto(f.qb_entered_name),
  };
}

/** La cuenta pedida, y lo que ayuda a reconocerla: contacto y teléfono si vienen. */
export function resumenDeSolicitud(s: Pick<SolicitudDeCliente, "payload" | "stores">): { cuenta: string; tiendas: string; detalle: string } {
  const p = s.payload;
  const contacto = texto(p.contact_name) ?? (Array.isArray(p.contacts) ? texto((p.contacts[0] as Record<string, unknown> | undefined)?.name) : null);
  const telefono = texto(p.phone) ?? (Array.isArray(p.contacts) ? texto(((p.contacts[0] as Record<string, unknown> | undefined)?.phones as unknown[] | undefined)?.[0]) : null);
  return {
    cuenta: texto(p.account) ?? "—",
    tiendas: s.stores.join(", "),
    detalle: [contacto, telefono].filter(Boolean).join(" · "),
  };
}

export const pendientes = (lista: readonly SolicitudDeCliente[]): SolicitudDeCliente[] => lista.filter((s) => s.status === "pending");

/** La página a la que vuelve el admin desde la solicitud de ayuda: Clientes con la ventana de solicitudes abierta. */
export const PAGINA_DE_SOLICITUDES = "/customers?solicitudes=1";

/** El texto de la solicitud de ayuda con la que se avisa al admin. */
export function mensajeDeAltaPendiente(s: Pick<SolicitudDeCliente, "id" | "payload" | "stores">, lang: "en" | "es"): string {
  const es = lang === "es";
  const r = resumenDeSolicitud(s);
  const lineas = [
    es ? `Solicitud de cliente nuevo (Clientes) #${s.id}` : `New customer request (Customers) #${s.id}`,
    es ? `Cuenta: ${r.cuenta}` : `Account: ${r.cuenta}`,
    es ? `Tiendas: ${r.tiendas}` : `Stores: ${r.tiendas}`,
  ];
  if (r.detalle) lineas.push(es ? `Contacto: ${r.detalle}` : `Contact: ${r.detalle}`);
  lineas.push(es ? `Apruébala o recházala en Clientes → Solicitudes.` : `Approve or reject it in Customers → Requests.`);
  return lineas.join("\n");
}

/** Avisa al admin por correo de una solicitud de cliente (alta o edición), con su propio título, sin pasar por ayuda. */
export async function avisaAlAdminDeLaSolicitud(id: number): Promise<boolean> {
  try {
    const res = await fetch("/api/customers/aviso-solicitud", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) });
    return res.ok;
  } catch {
    return false;
  }
}
