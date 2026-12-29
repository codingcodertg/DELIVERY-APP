import type { Delivery, OrderEvent, Profile, Stage } from "@/lib/types";
import { stageLabel, STAGES } from "@/lib/constants";
import { faltaParaAprobarLaSO } from "@/lib/formulario-nuevo-borrador";
import { escrituraSinFactura } from "@/lib/factura-obligatoria";
import { escrituraQueNoVaANingunSitio } from "@/lib/order-sites";
import { escrituraSinTienda } from "@/lib/required";
import { fechaDeEntregaPasada } from "@/lib/fecha-de-entrega";
import { soloActivos } from "@/lib/baja";
import { orderLabel, orderOwner } from "@/lib/utils";
import type { NotifSeed } from "@/lib/notifications";

/**
 * «Restaurar orden» (D-NEXT, 2026-12-21). Un admin: «I don't have an option to bring it back after canceling».
 *
 * Solo admin y solo desde Anulada. La orden vuelve a la etapa de la que salió, sin chofer ni lugar en la ruta, con su
 * fecha (si ya pasó, se pide otra). Aquí se decide A DÓNDE vuelve y cuándo NO se puede porque dejaría mal a otra orden
 * ligada; los dos proveedores leen la familia fresca, escriben `escrituraDeRestaurar` y dejan el evento.
 */

type Bi = { en: string; es: string };

export function puedeRestaurar(rol: string | null | undefined, etapa: string | null | undefined): boolean {
  return rol === "admin" && etapa === "canceled";
}

/** Lo que hace falta de cada orden ligada. */
export type Familiar = Pick<Delivery, "id" | "order_no" | "order_code" | "order_suffix" | "stage" | "redelivery_of">
  & Partial<Pick<Delivery, "relay_step" | "sales_order_of" | "return_of">>;
export const COLUMNAS_DE_LA_FAMILIA = "id, order_no, order_code, order_suffix, stage, redelivery_of, relay_step, sales_order_of, return_of";

/** El filtro `or` de PostgREST que trae la familia: su número, sus madres, sus hijas y las hermanas de otra madre. */
export function filtroDeLaFamilia(d: Familiar): string {
  const f = [`order_no.eq.${d.order_no}`, `sales_order_of.eq.${d.id}`];
  if (d.sales_order_of) f.push(`id.eq.${d.sales_order_of}`);
  if (d.return_of) f.push(`id.eq.${d.return_of}`, `return_of.eq.${d.return_of}`);
  if (d.redelivery_of) f.push(`id.eq.${d.redelivery_of}`, `redelivery_of.eq.${d.redelivery_of}`);
  return f.join(",");
}

export type PlanDeRestaurar =
  | { ok: false; bloqueo: Bi }
  | { ok: true; destino: Stage; /** Lo que el admin tiene que saber antes de confirmar. */ avisos: Bi[]; /** La fecha ya pasó: hace falta una nueva. */ pideFecha: boolean };

/** Juntar dos órdenes anula la segunda y solo lo dice su nota (`juntar-ordenes.ts`). */
const JUNTADA = /^\s*(joined into|merged into|juntada en|juntada con)\s*#/i;
const ETAPAS = new Set<string>(STAGES.map((e) => e.key));

/** La última etapa en la que estuvo antes de anularse, según su historial; `null` si el historial no lo dice. */
export function etapaAntesDeAnular(eventos: readonly Pick<OrderEvent, "kind" | "created_at">[]): Stage | null {
  const ultimo = [...eventos].filter((e) => ETAPAS.has(e.kind) && e.kind !== "canceled")
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0];
  return (ultimo?.kind as Stage | undefined) ?? null;
}

export function planDeRestaurar(p: {
  orden: Delivery;
  familia: readonly Familiar[];
  eventos: readonly Pick<OrderEvent, "kind" | "created_at">[];
  reglas: Parameters<typeof escrituraSinFactura>[2];
  tiendas: Parameters<typeof escrituraQueNoVaANingunSitio>[3];
  hoy?: string;
}): PlanDeRestaurar {
  const { orden, eventos } = p;
  const otras = p.familia.filter((f) => f.id !== orden.id);
  const no = (en: string, es: string): PlanDeRestaurar => ({ ok: false, bloqueo: { en, es } });
  const viva = (f: Familiar) => f.stage !== "canceled";
  const nombre = (f: Familiar) => `#${orderLabel(f)}`;
  const avisos: Bi[] = [];

  if (orden.stage !== "canceled") return no("This order is not canceled anymore.", "Esta orden ya no está anulada.");
  if (JUNTADA.test(orden.canceled_reason_note ?? "")) {
    return no("This order was joined into another one: its material is already there. Restoring it would deliver it twice.",
      "Esta orden se juntó con otra: su material ya va en esa. Restaurarla lo entregaría dos veces.");
  }

  // Transferencia por relevo: los pasos van en orden.
  if (orden.relay_step != null) {
    const pasos = otras.filter((f) => f.order_no === orden.order_no && f.relay_step != null);
    const antes = pasos.filter((f) => f.relay_step! < orden.relay_step!);
    const despues = pasos.filter((f) => f.relay_step! > orden.relay_step!);
    const anulado = antes.find((f) => !viva(f));
    if (antes.length < orden.relay_step - 1) return no("An earlier step of this relay transfer no longer exists.", "Un paso anterior de esta transferencia por relevo ya no existe.");
    if (anulado) return no(`Restore the earlier step first: ${nombre(anulado)}.`, `Restaure primero el paso anterior: ${nombre(anulado)}.`);
    const salio = despues.find((f) => f.stage === "picked_up" || f.stage === "delivered");
    if (salio) return no(`The next step (${nombre(salio)}) already left with the material: this step can't come back.`, `El paso siguiente (${nombre(salio)}) ya salió con el material: este paso no puede volver.`);
    const falta = despues.find((f) => !viva(f));
    if (falta) avisos.push({ en: `The next step (${nombre(falta)}) is still canceled: restore it too.`, es: `El paso siguiente (${nombre(falta)}) sigue anulado: restáurelo también.` });
  } else if (orden.order_suffix) {
    // Una carga de una orden partida: vuelve con los pallets que tenía. Las demás no se tocan.
    const cargas = otras.filter((f) => f.order_no === orden.order_no && viva(f));
    if (cargas.length) {
      avisos.push({ en: `This is one load of a split order (other loads: ${cargas.map(nombre).join(", ")}). Check that its pallets were not moved to another load.`,
        es: `Es una carga de una orden partida (otras cargas: ${cargas.map(nombre).join(", ")}). Revise que sus pallets no se hayan pasado a otra carga.` });
    }
  }

  // Customer Sales Order (Intertienda) ligada a su factura.
  if (orden.sales_order_of) {
    const factura = otras.find((f) => f.id === orden.sales_order_of);
    if (!factura) return no("The customer invoice of this sales order no longer exists.", "La factura del cliente de esta orden de venta ya no existe.");
    if (!viva(factura)) return no(`Restore its customer invoice first: ${nombre(factura)}.`, `Restaure primero la factura del cliente: ${nombre(factura)}.`);
    if (factura.stage !== "draft" && factura.stage !== "pending_material") {
      return no(`Its customer invoice ${nombre(factura)} already moved on (${stageLabel(factura.stage, "en")}) without this material.`,
        `Su factura ${nombre(factura)} ya siguió (${stageLabel(factura.stage, "es")}) sin este material.`);
    }
  }

  if (orden.return_of) {
    const origen = otras.find((f) => f.id === orden.return_of);
    if (!origen || !viva(origen)) return no("The order this return belongs to is canceled or no longer exists.", "La orden de la que viene este regreso está anulada o ya no existe.");
    const otra = otras.find((f) => f.return_of === orden.return_of && viva(f));
    if (otra) return no(`There is already another transfer for that return: ${nombre(otra)}.`, `Ya hay otra transferencia para ese regreso: ${nombre(otra)}.`);
  }

  if (orden.redelivery_of) {
    const origen = otras.find((f) => f.id === orden.redelivery_of);
    if (!origen || !viva(origen)) return no("The original order of this re-delivery is canceled or no longer exists.", "La orden original de esta reentrega está anulada o ya no existe.");
    const otra = otras.find((f) => f.redelivery_of === orden.redelivery_of && viva(f) && f.stage !== "delivered");
    if (otra) return no(`There is already another open re-delivery of that order: ${nombre(otra)}.`, `Ya hay otra reentrega abierta de esa orden: ${nombre(otra)}.`);
  }

  // ---- A dónde vuelve ----
  const antes = etapaAntesDeAnular(eventos);
  const programada: Stage = orden.approved_at ? "approved" : "pending";
  let destino: Stage;
  if (antes === "draft" || antes === "rejected" || antes === "pending" || antes === "pending_material") destino = antes;
  else if (antes) destino = "approved"; // approved, fulfilling, ready, picked_up, delivered: vuelve a Programada
  else destino = programada;

  // La factura con órdenes de venta ligadas: mientras el material no llegue, Pendiente de material (392).
  const so = otras.filter((f) => f.sales_order_of === orden.id);
  if (so.length && destino !== "draft" && destino !== "rejected") {
    const enCamino = so.filter((f) => viva(f) && f.stage !== "delivered");
    const llegadas = so.filter((f) => f.stage === "delivered");
    if (enCamino.length || !llegadas.length) destino = "pending_material";
    else if (destino === "pending_material") destino = programada;
    if (!enCamino.length && !llegadas.length) {
      avisos.push({ en: `Its Intertienda is still canceled (${so.map(nombre).join(", ")}): restore it too, or this order will keep waiting for material.`,
        es: `Su Intertienda sigue anulada (${so.map(nombre).join(", ")}): restáurela también, o esta orden seguirá esperando material.` });
    }
  } else if (destino === "pending_material") destino = programada;

  // Lo que la base exige para estar en Pendiente o Programada. Sin historial, una orden a medias era un borrador.
  if (destino === "pending" || destino === "approved") {
    const sinFactura = escrituraSinFactura(orden, { stage: destino }, p.reglas);
    const sinSitio = escrituraQueNoVaANingunSitio(orden, { stage: destino }, p.reglas, p.tiendas);
    // Sin tienda o sin recogida no se impide volver (ya había salido así), pero se dice. Sin historial, es un borrador.
    const sinTienda = escrituraSinTienda(orden, { stage: destino }, p.reglas);
    const incompleta = sinFactura.length > 0 || sinSitio.length > 0 || sinTienda.length > 0;
    if (incompleta && !antes && !orden.approved_at) destino = "draft";
    // Restaurar es solo del admin, y a él no lo para un dato que falte (`admin-sin-bloqueos`): vuelve y se le dice.
    if (sinFactura.length && destino !== "draft") {
      avisos.push({ en: "It has no Invoice #: add it after restoring it.", es: "No tiene Factura #: póngasela después de restaurarla." });
    }
    if (sinSitio.length && destino !== "draft") {
      avisos.push({ en: "Pickup and delivery are the same place: edit it after restoring it.", es: "Recogida y entrega son el mismo sitio: edítela después de restaurarla." });
    }
    if (sinTienda.length && destino !== "draft") {
      avisos.push({ en: `It has no ${sinTienda[0].en}: edit it after restoring it.`, es: `No tiene ${sinTienda[0].es}: edítela después de restaurarla.` });
    }
    const po = destino === "approved" ? faltaParaAprobarLaSO(orden, "approved", {}) : null;
    if (po) destino = "pending";
  }

  if (destino === "pending_material" && orden.delivery_date) {
    avisos.push({ en: "Its delivery date is cleared: it is scheduled when the material arrives.", es: "Se quita su fecha de entrega: se programa cuando llegue el material." });
  }
  if (orden.pod_delivered_at || antes === "delivered") {
    avisos.push({ en: "It was already delivered before it was canceled: it comes back as not delivered.", es: "Ya se había entregado antes de anularse: vuelve como no entregada." });
  }
  const pideFecha = (destino === "pending" || destino === "approved") && fechaDeEntregaPasada(orden.delivery_date, p.hoy);
  return { ok: true, destino, avisos, pideFecha };
}

/** Los cuatro campos de la anulación. Vaciarlos necesita la 434: sin ella la escritura se repite sin estos. */
export const CAMPOS_DE_LA_ANULACION = { canceled_reason: null, canceled_reason_note: null, canceled_by: null, canceled_at: null } as const;

/** ¿El error es el de la invariante de la 122 («A cancellation reason is history»)? Entonces falta la 434. */
export function esMotivoIntocable(mensaje: string | null | undefined): boolean {
  return /cancellation reason is history/i.test(mensaje ?? "");
}

/** Lo que se escribe, SIN los campos de la anulación (van aparte, ver arriba). */
export function escrituraDeRestaurar(orden: Pick<Delivery, "approved_at">, plan: Extract<PlanDeRestaurar, { ok: true }>, fecha: string | null, yo: string | null, ahora: string): Partial<Delivery> {
  return {
    stage: plan.destino,
    // Vuelve sin asignar: ni chofer, ni parada, ni carga, ni las marcas de un viaje que ya no cuenta.
    assigned_driver: null, route_seq: null, pickup_seq: null, load_no: null, plan_rank: null,
    departed_at: null, arrived_at: null, pickup_gps_at: null, pickup_lat: null, pickup_lng: null,
    pod_delivered_at: null, delivered_address: null,
    ...(plan.destino === "approved" && !orden.approved_at ? { approved_by: yo, approved_at: ahora } : {}),
    ...(plan.destino === "pending_material" ? { delivery_date: null } : fecha ? { delivery_date: fecha } : {}),
  };
}

/** La nota del historial. Quién lo hizo va en el evento (`created_by`, que sella la base). */
export function notaDeRestaurar(plan: Extract<PlanDeRestaurar, { ok: true }>, orden: Pick<Delivery, "delivery_date">, fecha: string | null): string {
  const cambio = fecha && fecha !== orden.delivery_date ? { en: `, new date ${fecha} (was ${orden.delivery_date ?? "none"})`, es: `, fecha nueva ${fecha} (era ${orden.delivery_date ?? "ninguna"})` } : { en: "", es: "" };
  return `↩ Restored from Canceled to ${stageLabel(plan.destino, "en")}, unassigned${cambio.en} / Restaurada de Anulada a ${stageLabel(plan.destino, "es")}, sin asignar${cambio.es}`;
}

/** A quién se avisa: a quien le toca seguir (almacén o quien aprueba) y a su vendedor. Nunca a quien la restauró. */
export function avisosDeRestaurar(orden: Delivery, destino: Stage, users: readonly Profile[], actorId: string | null): NotifSeed[] {
  const label = `#${orderLabel(orden)}`;
  const seeds: NotifSeed[] = [];
  const push = (user_id: string | null | undefined, kind: string, message: string, message_es: string) => {
    if (!user_id || user_id === actorId || seeds.some((s) => s.user_id === user_id)) return;
    seeds.push({ user_id, delivery_id: orden.id, order_no: orden.order_no, kind, message, message_es });
  };
  const activos = soloActivos([...users]);
  if (destino === "approved") for (const u of activos.filter((x) => x.role === "warehouse")) {
    push(u.id, "approved", `Order ${label} was restored after being canceled — ready to prepare`, `La orden ${label} se restauró después de anularse — lista para preparar`);
  }
  if (destino === "pending") for (const u of activos.filter((x) => x.role === "manager" || x.role === "accounting")) {
    push(u.id, "pending", `Order ${label} was restored after being canceled and is awaiting your approval`, `La orden ${label} se restauró después de anularse y espera su aprobación`);
  }
  push(orderOwner(orden), "restored", `Your order ${label} is no longer canceled: it is back in ${stageLabel(destino, "en")}`, `Su orden ${label} ya no está anulada: volvió a ${stageLabel(destino, "es")}`);
  return seeds;
}
