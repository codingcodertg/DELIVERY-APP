/**
 * «Dirección incorrecta» por vendedor (2026-12-14, sigue a #1164): el chofer reporta «⚠ Dirección incorrecta» en la
 * parada (order_event kind `wrong_address`) y la orden se le carga al vendedor responsable (`responsableDeLaOrden`).
 * El reporte de vendedores (Sales KPIs) lo cuenta junto a las faltas del expediente de RR. HH., SIN sumarlo a ellas.
 *
 * VÁLIDO = el MISMO criterio que «Uso de la app» (`uso-de-la-app.ts`): el evento lo creó el chofer ASIGNADO a la orden
 * (`created_by` = `idDelChofer(assigned_driver)`). Sin perfil único del chofer, o reportado por otra persona, no cuenta.
 * Una orden cuenta UNA vez (el primer reporte válido). Las de práctica no cuentan.
 * PERIODO: el día (Brownsville) del reporte, como las faltas de esta misma pantalla. Si la orden se reasigna después a
 * otro chofer, deja de contar (el reporte ya no es del chofer asignado).
 *
 * Puro: sin base, sin React.
 */
import { KIND_DIRECCION_MALA } from "./acciones-parada";
import { esDevolucion } from "./devolucion-etiqueta";
import { idDelChofer, type EventoDeMarca, type PersonaDeMarca } from "./marcado-por";
import { diaDe, enRango, responsableDeLaOrden } from "./faltas-de-ventas";

/** ¿Este evento es un «Dirección incorrecta» válido de esta orden? (lo usan Sales KPIs y Uso de la app). */
export function esDireccionMalaValida(ev: Pick<EventoDeMarca, "kind" | "created_by">, choferId: string | null): boolean {
  return !!choferId && ev.kind === KIND_DIRECCION_MALA && ev.created_by === choferId;
}

export interface OrdenParaDireccion {
  id: string;
  assigned_driver: string | null;
  assigned_sales_rep: string | null;
  created_by: string | null;
  store: string | null;
  is_training?: boolean | null;
  order_code?: string | null;
  order_no?: number | string | null;
  delivery_date?: string | null;
  account?: string | null;
  delivery_name?: string | null;
  devolucion_num?: number | null;
}

/** Una orden con «Dirección incorrecta» válida, cargada a un vendedor. */
export interface DireccionIncorrecta {
  deliveryId: string;
  /** Cuándo la reportó el chofer. */
  at: string;
  salespersonId: string;
  orderLabel: string | null;
  orderDate: string | null;
  customer: string | null;
  store: string | null;
  driverName: string | null;
}

export function direccionesIncorrectas(args: {
  ordenes: readonly OrdenParaDireccion[];
  eventos: readonly EventoDeMarca[];
  personas: readonly PersonaDeMarca[];
  desde: string; hasta: string;
  tienda?: string | null;
}): DireccionIncorrecta[] {
  const rango = { desde: args.desde, hasta: args.hasta };
  const tienda = (args.tienda ?? "").trim();
  const porOrden = new Map(args.ordenes.map((o) => [o.id, o]));
  const evs = [...args.eventos].filter((e) => e.kind === KIND_DIRECCION_MALA)
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  const vistas = new Set<string>();
  const out: DireccionIncorrecta[] = [];
  for (const e of evs) {
    if (vistas.has(e.delivery_id)) continue;
    const o = porOrden.get(e.delivery_id);
    // 440: la dirección de una devolución sale de la original o de una tienda; quien la inició no es su vendedor.
    if (!o || o.is_training || esDevolucion(o)) continue;
    if (!esDireccionMalaValida(e, idDelChofer(o.assigned_driver, args.personas))) continue;
    vistas.add(o.id);
    if (!enRango(diaDe(e.created_at), rango)) continue;
    if (tienda && (o.store ?? "") !== tienda) continue;
    const resp = responsableDeLaOrden(o);
    if (!resp) continue;
    out.push({
      deliveryId: o.id, at: e.created_at, salespersonId: resp,
      orderLabel: o.order_code || (o.order_no != null && o.order_no !== "" ? String(o.order_no) : null),
      orderDate: o.delivery_date ?? null, customer: o.account || o.delivery_name || null, store: o.store ?? null,
      driverName: o.assigned_driver?.trim() || null,
    });
  }
  return out;
}

/** Cuántas por vendedor. */
export function cuentaPorVendedor(ds: readonly DireccionIncorrecta[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const d of ds) m.set(d.salespersonId, (m.get(d.salespersonId) ?? 0) + 1);
  return m;
}

/** Demo: dos válidas y una reportada por alguien que no es el chofer (no cuenta). */
export function direccionesDemo(ahora: Date = new Date()): { ordenes: OrdenParaDireccion[]; eventos: EventoDeMarca[]; personas: PersonaDeMarca[] } {
  const hace = (d: number) => new Date(ahora.getTime() - d * 86_400_000).toISOString();
  const o = (id: string, rep: string, store: string, cliente: string): OrdenParaDireccion => ({
    id: "demo-o-" + id, assigned_driver: "Diego Demo", assigned_sales_rep: rep, created_by: rep, store, order_code: id,
    delivery_date: hace(3).slice(0, 10), account: cliente,
  });
  return {
    ordenes: [o("10461", "u-sales-1", "RDZ Pharr", "Casa Lopez"), o("10477", "u-sales-1", "RDZ Pharr", "J. Garza"), o("10490", "u-sales-3", "RDZ Pharr", "L. Peña"), o("10495", "u-sales-2", "RDZ Edinburg", "Tile Pro LLC")],
    eventos: [
      { delivery_id: "demo-o-10461", kind: KIND_DIRECCION_MALA, created_by: "u-drv-demo", created_at: hace(3) },
      { delivery_id: "demo-o-10477", kind: KIND_DIRECCION_MALA, created_by: "u-drv-demo", created_at: hace(6) },
      { delivery_id: "demo-o-10490", kind: KIND_DIRECCION_MALA, created_by: "u-drv-demo", created_at: hace(1) },
      { delivery_id: "demo-o-10495", kind: KIND_DIRECCION_MALA, created_by: "u-logistica", created_at: hace(2) },
    ],
    personas: [{ id: "u-drv-demo", full_name: "Diego Demo" }, { id: "u-logistica", full_name: "Logistics Demo" }],
  };
}
