// ============================================================
// CAMBIO CON REGRESO (migración 367). El dueño, 2026-12-01, con la orden 100747 (RDZ Edinburg → Brushline Rd, Edinburg):
// «tiene un return, meaning él va a hacer un cambio y luego tiene que volver a Edinburg con el producto que manda el cliente
// de regreso… hazme la opción para activar ese return porque él tiene que parar en la tienda de Edinburg nuevamente».
//
// El modelo: una orden con regreso lleva una TERCERA parada, «R», pegada justo detrás de su entrega (D): dejar en la tienda
// el material devuelto. La R NO se guarda en ninguna columna de puesto: se DERIVA al leer (lista, medida, optimizador, Mi
// ruta), así que mover la D la lleva consigo, y lo que se escribe (`escrituraDeLaLista`) sigue siendo solo P y D.
//
// No confundir con «Regresar a tienda» (311, `regreso-a-tienda.ts`): aquello devuelve lo que NO se entregó.
//
// La cuenta de pallets: en la D, −entregado +devuelto; en la R, −devuelto. La cuenta base (`cambiosDeLaLista`) no cambia:
// la neta de la orden sigue siendo −entregado.
//
// Puro: sin React ni base.
// ============================================================
import { cambiosDeLaLista, cuentaDePallets, tiendaDeRecogida, type CuentaDeLaLista, type FilaDeCuenta, type ParadaDeLaLista } from "./lista-unica";

export interface OrdenConRegreso {
  id: string;
  has_return?: boolean | null;
  return_pallets?: number | null;
  return_store?: string | null;
  return_note?: string | null;
  return_dropped_at?: string | null;
  return_dropped_store?: string | null;
  store?: string | null;
  pickup_name?: string | null;
  stage?: string | null;
}

/** ¿La orden es un cambio con regreso a tienda? Sin la columna (base sin la 367), no. */
export const tieneRegreso = (o: Pick<OrdenConRegreso, "has_return"> | null | undefined): boolean => !!o?.has_return;

/** ¿Falta dejar el material devuelto? Con regreso, sin marca de dejado, y la orden viva. */
export const regresoPendiente = (o: OrdenConRegreso | null | undefined): boolean =>
  !!o && tieneRegreso(o) && !o.return_dropped_at && o.stage !== "canceled" && o.stage !== "rejected";

/** La tienda donde se deja lo devuelto: la elegida, o la de RECOGIDA de la orden (`pickup_name`, si no `store`). */
export const tiendaDelRegreso = (o: Pick<OrdenConRegreso, "return_store" | "store" | "pickup_name">): string | null =>
  (o.return_store ?? "").trim() || tiendaDeRecogida(o);

/** Los pallets que vuelven (estimados). Vacío o raro = 0. */
export const palletsDelRegreso = (o: Pick<OrdenConRegreso, "return_pallets"> | null | undefined): number => {
  const n = Number(o?.return_pallets);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0;
};

/** Minutos que el camión pasa en la tienda dejando lo devuelto (la R): descargar y firmar. */
export const MINUTOS_DE_LA_PARADA_R = 15;

/** La clave de la R en la medida de la ruta (ETA): como «P:» de una recogida, «R:» + la orden. Nunca «#» (eso es una carga). */
export const claveDelRegreso = (id: string): string => `R:${id}`;

/** La etiqueta de la R, de la de su entrega: «D3» → «R3». */
export const etiquetaDelRegreso = (etiquetaD: string): string => etiquetaD.replace(/D(?=\d|\?)/g, "R");

export type ParadaR = { tipo: "R"; orden: string; tienda: string | null };
export type ParadaConRegreso = ParadaDeLaLista | ParadaR;

/**
 * La lista con las R: cada entrega cuya orden tiene regreso pendiente lleva su R justo detrás. `antes`: órdenes YA
 * ENTREGADAS con regreso pendiente (su D no está en la lista): su R va primero, porque el material ya va en el camión.
 */
export function conRegresos(lista: readonly ParadaDeLaLista[], ordenes: readonly OrdenConRegreso[], antes: readonly OrdenConRegreso[] = []): ParadaConRegreso[] {
  const porId = new Map(ordenes.map((o) => [o.id, o]));
  const out: ParadaConRegreso[] = antes.filter(regresoPendiente).map((o) => ({ tipo: "R", orden: o.id, tienda: tiendaDelRegreso(o) }));
  for (const p of lista) {
    out.push(p);
    if (p.tipo !== "D") continue;
    const o = porId.get(p.orden);
    if (o && regresoPendiente(o)) out.push({ tipo: "R", orden: o.id, tienda: tiendaDelRegreso(o) });
  }
  return out;
}

/** Lo que devuelve la parada de la fila `i` de la lista base (0 si no es una D con regreso pendiente). */
export function devueltoTrasCadaFila(filas: readonly ({ tipo: "P" } | { tipo: "D"; orden: string })[], porId: ReadonlyMap<string, OrdenConRegreso>): number[] {
  return filas.map((f) => (f.tipo === "D" && regresoPendiente(porId.get(f.orden)) ? palletsDelRegreso(porId.get(f.orden)) : 0));
}

export interface CuentaConRegresos {
  /** La cuenta sobre la lista CON las R (salida, regreso a la base y totales: lo que se enseña en la cabecera). */
  cuenta: CuentaDeLaLista;
  /** Por fila de la lista base: su fila de cuenta (en una D con regreso, ya con −entregado +devuelto). */
  deFila: FilaDeCuenta[];
  /** Por fila de la lista base: la cuenta de la R que va detrás, o `null`. */
  deRegreso: (FilaDeCuenta | null)[];
  /** Las R de órdenes ya entregadas (van primero, con lo devuelto a bordo desde la salida). */
  previas: FilaDeCuenta[];
}

/**
 * La cuenta de pallets con las R. `cambios`: los de la lista base (`cambiosDeLaLista` o `lectura.filas`); `devuelto`: por
 * fila, lo que vuelve tras ella (`devueltoTrasCadaFila`); `previas`: pallets de cada R de una orden ya entregada.
 * `aBordoInicial`: lo que ya va en el camión (sin las previas: se suman aquí).
 */
export function cuentaConRegresos(
  cambios: readonly (number | null)[], devuelto: readonly number[], capacidad: number | null, aBordoInicial = 0, previas: readonly number[] = [],
): CuentaConRegresos {
  const c = (n: number) => Math.round(n * 100);
  const expandidos: (number | null)[] = [];
  const dondeFila: number[] = [], dondeR: (number | null)[] = [];
  for (const p of previas) expandidos.push(-p);
  cambios.forEach((x, i) => {
    const r = devuelto[i] ?? 0;
    dondeFila.push(expandidos.length);
    expandidos.push(r > 0 ? (c(x ?? 0) + c(r)) / 100 : x);
    if (r > 0) { dondeR.push(expandidos.length); expandidos.push(-r); } else dondeR.push(null);
  });
  const aBordo = (c(aBordoInicial) + previas.reduce((s, p) => s + c(p), 0)) / 100;
  const cuenta = cuentaDePallets(expandidos, capacidad, aBordo);
  return {
    cuenta,
    deFila: dondeFila.map((k) => cuenta.paradas[k]),
    deRegreso: dondeR.map((k) => (k == null ? null : cuenta.paradas[k])),
    previas: previas.map((_, k) => cuenta.paradas[k]),
  };
}

/** En cuántas paradas se pasa de la capacidad, contando lo devuelto entre cada D y su R. */
export function excesosConRegresos(lista: readonly ParadaDeLaLista[], ordenes: readonly (OrdenConRegreso & { actual_pallets?: number | null; est_pallets?: number | null })[], capacidad: number | null): number {
  const porId = new Map(ordenes.map((o) => [o.id, o]));
  return cuentaConRegresos(cambiosDeLaLista(lista, ordenes), devueltoTrasCadaFila(lista, porId), capacidad).cuenta.totales.paradasConExceso;
}

/** Lo que se escribe al activar / cambiar / quitar el regreso desde la ficha. */
export function patchDelRegreso(x: { activo: boolean; pallets: number | null; tienda: string | null; nota: string | null }): {
  has_return: boolean; return_pallets: number | null; return_store: string | null; return_note: string | null;
} {
  if (!x.activo) return { has_return: false, return_pallets: null, return_store: null, return_note: null };
  const p = x.pallets != null && Number.isFinite(x.pallets) && x.pallets > 0 ? Math.round(x.pallets * 100) / 100 : null;
  return { has_return: true, return_pallets: p, return_store: (x.tienda ?? "").trim() || null, return_note: (x.nota ?? "").trim() || null };
}

/** Lo que escribe el chofer al dejar lo devuelto en la tienda (o al deshacerlo). Con `enTienda` distinta de la planeada
 *  (371) dice también dónde lo dejó; si es la planeada, el parche es el mismo de la 367. */
export const patchRegresoDejado = (quien: string | null, cuandoIso: string, enTienda?: string | null, planeada?: string | null) => {
  const base = { return_dropped_at: cuandoIso, return_dropped_by: quien };
  const t = (enTienda ?? "").trim();
  return t && t !== (planeada ?? "").trim() ? { ...base, return_dropped_store: t } : base;
};
export const patchRegresoSinDejar = () => ({ return_dropped_at: null, return_dropped_by: null });

/** El texto de la parada R para el chofer: «Drop returned material at RDZ Edinburg». */
export function textoDeLaParadaR(o: Pick<OrdenConRegreso, "return_store" | "store" | "pickup_name">, es: boolean): string {
  const t = tiendaDelRegreso(o) ?? (es ? "la tienda" : "the store");
  return es ? `Dejar el material devuelto en ${t}` : `Drop returned material at ${t}`;
}

// ---------------- 371: regreso dejado en OTRA tienda ----------------
// El dueño, 2026-12-02 (100747): Julio dejó lo devuelto en RDZ Pharr y no en Edinburg. Se dice en qué tienda se dejó de
// verdad (`return_dropped_store`) y la app ofrece el Transfer de esa tienda a la planeada, con los pallets puestos.

/** La tienda donde se dejó de verdad lo devuelto: la marcada (371), o la planeada. */
export const tiendaRealDelRegreso = (o: Pick<OrdenConRegreso, "return_dropped_store" | "return_store" | "store" | "pickup_name">): string | null =>
  (o.return_dropped_store ?? "").trim() || tiendaDelRegreso(o);

/** ¿Lo devuelto quedó en otra tienda que la planeada? Entonces falta llevarlo de ahí a la planeada. */
export const regresoEnOtraTienda = (o: Pick<OrdenConRegreso, "has_return" | "return_dropped_store" | "return_store" | "store" | "pickup_name">): boolean => {
  if (!tieneRegreso(o)) return false;
  const real = (o.return_dropped_store ?? "").trim();
  return !!real && real !== (tiendaDelRegreso(o) ?? "");
};

/** Lo que se escribe al decir dónde se dejó: la planeada (o vacío) = null. */
export const patchTiendaRealDelRegreso = (o: Pick<OrdenConRegreso, "return_store" | "store" | "pickup_name">, tienda: string | null): { return_dropped_store: string | null } => {
  const t = (tienda ?? "").trim();
  return { return_dropped_store: t && t !== (tiendaDelRegreso(o) ?? "") ? t : null };
};

export interface TiendaParaTraslado { name: string; address?: string | null; lat?: number | null; lng?: number | null }

/**
 * El Transfer de seguimiento: de la tienda donde quedó a la planeada, con los pallets del regreso, ligado a la orden
 * (`return_of`). Sin chofer = sin asignar. `null` si no hace falta (sin regreso, misma tienda) o falta una tienda.
 */
export function trasladoDelRegreso(
  o: OrdenConRegreso & { order_code?: string | null; invoice_num?: string | null; actual_pallets?: number | null; est_pallets?: number | null },
  tiendas: readonly TiendaParaTraslado[],
  x: { fecha: string; chofer?: string | null; es?: boolean },
): Record<string, unknown> | null {
  if (!regresoEnOtraTienda(o)) return null;
  const de = tiendas.find((t) => t.name === tiendaRealDelRegreso(o));
  const a = tiendas.find((t) => t.name === tiendaDelRegreso(o));
  if (!de || !a || de.name === a.name) return null;
  const pallets = palletsDelRegreso(o) || Number(o.actual_pallets ?? o.est_pallets ?? 0) || null;
  const ref = [o.invoice_num ? `invoice ${o.invoice_num}` : null, o.order_code ? `#${o.order_code}` : null].filter(Boolean).join(" ");
  const nota = `Return of ${ref || "order"}: left at ${de.name} instead of ${a.name}`;
  return {
    order_type: "Transfer", stage: "approved", return_of: o.id,
    store: de.name, pickup_name: de.name, pickup_address: de.address ?? null,
    delivery_name: a.name, account: a.name, contact: "", delivery_address: a.address ?? null,
    delivery_lat: a.lat ?? null, delivery_lng: a.lng ?? null, delivery_pin_source: a.lat != null ? "geocoded" : null,
    est_pallets: pallets, delivery_date: x.fecha, assigned_driver: (x.chofer ?? "").trim() || null,
    delivery_notes: nota, estimate_num: o.invoice_num ? `Return of INV ${o.invoice_num}` : null,
  };
}

/** El Transfer de seguimiento ya creado para esta orden, si lo hay: ligado por `return_of`, vivo, Transfer, y de la tienda
 *  donde quedó a la planeada (un enlace que no cuadra no cuenta como hecho). */
export const trasladoYaCreado = <T extends { return_of?: string | null; stage?: string | null; order_type?: string | null; store?: string | null; pickup_name?: string | null; delivery_name?: string | null }>(
  o: Pick<OrdenConRegreso, "id" | "return_dropped_store" | "return_store" | "store" | "pickup_name">, todas: readonly T[],
): T | undefined => {
  const de = tiendaRealDelRegreso(o), a = tiendaDelRegreso(o);
  return todas.find((d) => d.return_of === o.id && d.stage !== "canceled" && d.order_type === "Transfer"
    && (d.pickup_name || d.store) === de && d.delivery_name === a);
};

/** Los argumentos de `crear_traslado_de_regreso` (371): el servidor arma la fila desde la orden. */
export const argsDelTrasladoDeRegreso = (orden: string, fecha: string, choferId: string | null, codigo: string) =>
  ({ p_order: orden, p_fecha: fecha, p_chofer: choferId || null, p_code: codigo });
