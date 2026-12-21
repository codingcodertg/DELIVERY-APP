/**
 * El vendedor que cambia de tienda conserva 30 días sus cuentas de la anterior (D-NEXT, migración 438).
 *
 * Lo decide la base: apunta el traslado al cambiar `profiles.store`, deja ver esas filas 30 días de Texas y después no.
 * `erp.mis_clientes_del_traslado()` dice cuáles son y cuántos días quedan; aquí solo se lee y se pinta. La forma de no
 * perder una cuenta es la solicitud de siempre, «Pedir otra tienda» (429), a su tienda de ahora.
 */
import { codigoDeTiendaDelPerfil, SIN_VENDEDOR_DE_OTRAS_DE_PARTIDA } from "./visibilidad";
import type { Cliente } from "./reglas";
import type { SolicitudDeCliente } from "./solicitud-de-cliente";
import { hoyCentral, sumaDias } from "@/lib/hoy-central";

export const DIAS_TRAS_TRASLADO = 30;

export interface ClienteDelTraslado {
  customer_id: number;
  /** Códigos: la tienda de la que se fue (la de la fila) y la suya de ahora (null si hoy no tiene). */
  from_store: string;
  to_store: string | null;
  /** A qué tienda se pide añadirla: la suya, o McAllen si es de Mission, que no tiene clientes propios (los comparte). */
  add_to_store: string | null;
  /** El último día que la ve, `AAAA-MM-DD` de Texas. */
  last_day: string;
  /** 30 el día del cambio, 1 el último; 0 = ya pasó y solo la sostiene la solicitud pendiente. */
  days_left: number;
  /** Hay una solicitud suya abierta para añadirla a su tienda de ahora. */
  requested: boolean;
  /** La empresa ya tiene fila en su tienda de ahora, y la ve: no la pierde. */
  in_new_store: boolean;
}

/** Lo de la base, por id de fila. Las asignadas DESPUÉS del traslado no caducan: no llevan cuenta atrás y no entran. */
export function trasladoDeLaBase(filas: readonly Record<string, unknown>[]): Map<number, ClienteDelTraslado> {
  const m = new Map<number, ClienteDelTraslado>();
  for (const f of filas) {
    if (f.assigned_after === true) continue;
    const id = Number(f.customer_id);
    if (!Number.isInteger(id)) continue;
    m.set(id, {
      customer_id: id, from_store: String(f.from_store ?? ""), to_store: typeof f.to_store === "string" && f.to_store ? f.to_store : null,
      add_to_store: typeof f.add_to_store === "string" && f.add_to_store ? f.add_to_store : null,
      last_day: String(f.last_day ?? ""), days_left: Math.max(0, Number(f.days_left) || 0), requested: f.requested === true, in_new_store: f.in_new_store === true,
    });
  }
  return m;
}

export type MarcaDeTraslado = { tipo: "pedida" } | { tipo: "dias"; dias: number };

/** La marca de la lista para una empresa: nada si ya está en su tienda nueva; pedida; o los días que quedan. */
export function marcaDeLaEmpresa(filas: readonly { id: number }[], traslado: ReadonlyMap<number, ClienteDelTraslado>): MarcaDeTraslado | null {
  const suyas = filas.map((f) => traslado.get(f.id)).filter((x): x is ClienteDelTraslado => !!x);
  if (!suyas.length || suyas.some((x) => x.in_new_store)) return null;
  if (suyas.some((x) => x.requested)) return { tipo: "pedida" };
  return { tipo: "dias", dias: Math.min(...suyas.map((x) => x.days_left)) };
}

/** Solo la demo local (`?traslado=PHR:12`): lo que daría la base con un traslado desde esa tienda y esos días por delante. */
export function trasladoDeLaDemo(
  lista: readonly Cliente[], solicitudes: readonly SolicitudDeCliente[], yo: { id: string; store: string | null },
  de: { tienda: string; dias: number },
): Map<number, ClienteDelTraslado> {
  const mia = codigoDeTiendaDelPerfil(yo.store) || null;
  // Como la base: una tienda sin clientes propios (Mission) usa la que comparte.
  const donde = mia && !lista.some((c) => c.store === mia) ? SIN_VENDEDOR_DE_OTRAS_DE_PARTIDA[mia]?.[0] ?? mia : mia;
  if (donde === de.tienda) return new Map();
  const mio = (c: Cliente) => [c.rep_id, c.rep2_id, c.created_by].includes(yo.id);
  const m = new Map<number, ClienteDelTraslado>();
  for (const c of lista) {
    if (c.store !== de.tienda || !mio(c)) continue;
    const requested = solicitudes.some((s) => s.kind === "tienda" && s.customer_id === c.id && (s.status === "pending" || s.status === "review") && !!donde && s.stores.includes(donde));
    if (de.dias <= 0 && !requested) continue;
    m.set(c.id, {
      customer_id: c.id, from_store: de.tienda, to_store: mia, add_to_store: donde, last_day: sumaDias(hoyCentral(), de.dias - 1), days_left: Math.max(0, de.dias), requested,
      in_new_store: lista.some((n) => !!n.company_id && n.company_id === c.company_id && n.store === donde && !n.archived_at && (!n.rep_id || mio(n))),
    });
  }
  return m;
}
