import { isoInTZ, shiftDateISO } from "@/lib/utils";
import type { AjustesDeEntregas, LineaDeRuta, OrdenQueSeVe, PrivadoDeLaLinea } from "./registros-reglas";

/**
 * Las órdenes y rutas de MENTIRA del demo del chat. Aparte, porque las usan la siembra de mensajes (fuente-memoria.ts, solo los
 * ids) y la fuente de registros del demo (registros-memoria.ts), y tienen que hablar de las mismas. Todo inventado.
 */
export const uuid = (grupo: number, n: number) => `00000000-0000-4000-8${String(grupo).padStart(3, "0")}-${String(n).padStart(12, "0")}`;
/** La persona número n de la siembra. */
export const P = (n: number) => uuid(1, n);

export const ORDEN = {
  entregada: uuid(6, 1), ajena: uuid(6, 2), pendiente: uuid(6, 3), manana: uuid(6, 4), anulada: uuid(6, 5),
  intertienda: uuid(6, 6), deHugo: uuid(6, 7), borrador: uuid(6, 8),
  /** Nadie la conoce: la que se borró. */
  inexistente: uuid(6, 99),
} as const;
/** Los mensajes de #entregas-hoy que las llevan. */
export const MENSAJE_CON = { orden: uuid(7, 1), ruta: uuid(7, 2), dos: uuid(7, 3), anulada: uuid(7, 4), inexistente: uuid(7, 5), rutaDeOtro: uuid(7, 6), rutaQueNoEsta: uuid(7, 7) } as const;
export const CHOFER_CON_RUTA = P(3), OTRO_CHOFER = P(9);
/** «Hoy», como en Entregas: el día de Texas. */
export const hoyDe = (ahora: number): string => isoInTZ(new Date(ahora));

export const AJUSTES_DE_MUESTRA: AjustesDeEntregas = {
  stores: [
    { name: "Tienda Norte", address: "1 Calle Falsa, Pueblo Norte, TX" },
    // Hugo trabaja solo para la Tienda Sur: su gente ve solo a Hugo, y las demás tiendas no lo ven.
    { name: "Tienda Sur", address: "2 Calle Falsa, Pueblo Sur, TX", choferes_dedicados: ["Hugo Simulado"] },
    { name: "Almacén", address: "3 Calle Falsa, Pueblo Centro, TX" },
  ],
  order_type_rules: { "Entrega de muestra": { storeToStore: false, docRef: "invoice" }, "Entre tiendas": { storeToStore: true, docRef: "none" } },
  driver_capacity: {}, default_truck_capacity: 10,
};

export type OrdenDeMuestra = LineaDeRuta & PrivadoDeLaLinea & OrdenQueSeVe;
export function ordenesDeMuestra(ahora: number): OrdenDeMuestra[] {
  const hoy = hoyDe(ahora), hace = (min: number) => new Date(ahora - min * 60000).toISOString();
  const orden = (n: number, id: string, mas: Partial<OrdenDeMuestra>): OrdenDeMuestra => ({
    id, stage: "approved", created_by: P(2), assigned_sales_rep: null, assigned_driver: null, delivery_date: hoy, order_type: "Entrega de muestra", delivery_name: null,
    order_no: 100 + n, order_code: "DM" + (100 + n), order_suffix: null, invoice_num: "DEMO-" + (1000 + n), invoices_extra: [], po2: null, account: null, delivery_address: null,
    store: "Tienda Norte", pickup_name: null, delivery_windows: null, est_pallets: 2, actual_pallets: null, route_seq: null, load_no: null, pickup_seq: null,
    morning_priority: false, route_miles: null, pickup_gps_at: null, arrived_at: null, pod_delivered_at: null, ...mas,
  });
  return [
    orden(1, ORDEN.entregada, { stage: "delivered", assigned_driver: "Bruno Ejemplo", route_seq: 1, pickup_seq: 0.3, actual_pallets: 3, account: "Cliente Inventado Uno", delivery_address: "10 Calle Falsa, Pueblo Centro, TX",
      delivery_windows: "0800-1000", pickup_gps_at: hace(190), arrived_at: hace(140), pod_delivered_at: hace(125) }),
    // Es de otro vendedor, de otra tienda: ventas la ve como parada, pero no la abre.
    orden(2, ORDEN.ajena, { stage: "picked_up", created_by: P(5), assigned_driver: "Bruno Ejemplo", route_seq: 2, pickup_seq: 0.6, est_pallets: 4, account: "Cliente Inventado Dos", delivery_address: "20 Calle Falsa, Pueblo Sur, TX",
      delivery_windows: "1000-1200", pickup_gps_at: hace(180) }),
    orden(3, ORDEN.pendiente, { stage: "ready", assigned_driver: "Bruno Ejemplo", route_seq: 3, pickup_seq: 2.5, est_pallets: 1.5, store: "Tienda Sur", account: "Cliente Inventado Tres", delivery_address: "30 Calle Falsa, Pueblo Norte, TX", delivery_windows: "1300-1500" }),
    orden(4, ORDEN.manana, { assigned_driver: "Bruno Ejemplo", delivery_date: shiftDateISO(hoy, 1), route_seq: 1, invoice_num: null, po2: "7001", account: "Cliente Inventado Cuatro", delivery_address: "40 Calle Falsa, Pueblo Centro, TX", delivery_windows: "0900-1100" }),
    orden(5, ORDEN.anulada, { stage: "canceled", assigned_driver: "Bruno Ejemplo", account: "Cliente Inventado Cinco", delivery_address: "50 Calle Falsa, Pueblo Sur, TX" }),
    orden(6, ORDEN.intertienda, { created_by: P(8), assigned_driver: "Hugo Simulado", order_type: "Entre tiendas", delivery_name: "Tienda Norte", store: "Tienda Sur", route_seq: 1, invoice_num: null, delivery_address: "1 Calle Falsa, Pueblo Norte, TX" }),
    orden(7, ORDEN.deHugo, { created_by: P(5), assigned_driver: "Hugo Simulado", store: "Tienda Sur", route_seq: 2, account: "Cliente Inventado Siete", delivery_address: "70 Calle Falsa, Pueblo Sur, TX" }),
    orden(8, ORDEN.borrador, { stage: "draft", created_by: P(4), delivery_date: null, invoice_num: null, account: "Cliente Inventado Ocho" }),
  ];
}
