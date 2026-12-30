import type { Delivery, Stage } from "@/lib/types";
import { ordenesDeVentaDe } from "@/lib/formulario-nuevo-borrador";
import { recogeElCliente } from "@/lib/recogida-del-cliente";

/**
 * PENDING MATERIAL («PEND MAT», migración 392). El dueño (2026-12-10): «if you create a customer sales order and you save it
 * will not stay in borrador or draft it would create a new stage called Pending Material meaning is pending from that
 * intertienda to be delivered PEND MAT and PEND APPR this meaning pending approval so we dont confuse them and remember
 * pending material it cant be schedule before the material delivered has to follow the order».
 *
 * · Al guardar una Customer Sales Order, la factura (la entrega al cliente) entra en `pending_material`, con o sin Invoice #.
 *   Sus SO (las Intertiendas ligadas por `sales_order_of`) van a aprobación como siempre.
 * · En `pending_material` no se programa: ni fecha, ni chofer, ni puesto en la ruta. La base lo repite
 *   (`guard_pendiente_material`).
 * · Cuando la última SO viva queda entregada en la tienda, la factura pasa SOLA a `approved` (Programmed): sale en la
 *   pestaña «Arrived» y ahí se le pone Invoice #, fecha y ventana (D-1269). La base: `avanza_factura_por_material`.
 */
export const PEND_MAT: Stage = "pending_material";

type Pierna = Pick<Delivery, "id" | "stage"> & { sales_order_of?: string | null; sales_order_tab?: number | null };

/** La etapa de la factura al guardar el formulario: con SO, Pending Material; sin SO (Customer Invoice), la de siempre. */
export function etapaDeLaFacturaAlGuardar(tieneSO: boolean, etapaSinSO: "pending" | "draft"): Stage {
  return tieneSO ? PEND_MAT : etapaSinSO;
}

const lleno = (x: unknown) => x != null && String(x).trim() !== "";

/**
 * ¿Esta escritura programa una orden que sigue en Pending Material? Programar = ponerle fecha, chofer o puesto en la ruta.
 * Quitarlos siempre pasa. La que recoge el cliente (474) no se programa nunca. `null` = pasa.
 */
export function porQueNoSeProgramaSinMaterial(
  orden: Pick<Delivery, "stage" | "customer_pickup"> | null | undefined,
  patch: Partial<Delivery>,
): { en: string; es: string } | null {
  const etapa = (patch.stage ?? orden?.stage) as Stage | undefined;
  const laRecogen = recogeElCliente(orden) && etapa !== "delivered" && etapa !== "canceled";
  if (etapa !== PEND_MAT && !laRecogen) return null;
  const programa = ("delivery_date" in patch && lleno(patch.delivery_date))
    || ("assigned_driver" in patch && lleno(patch.assigned_driver))
    || ("plan_rank" in patch && patch.plan_rank != null);
  if (!programa) return null;
  if (laRecogen) return {
    en: "The customer picks this order up at the store: it gets no date, driver or route.",
    es: "Esta orden la recoge el cliente en la tienda: no lleva fecha, chofer ni ruta.",
  };
  return {
    en: "Pending Material: this order cannot be scheduled (date, driver or route) until its material — the linked Intertienda — is delivered at the store.",
    es: "Pendiente de material: esta orden no se programa (fecha, chofer ni ruta) hasta que su material —la Intertienda ligada— se entregue en la tienda.",
  };
}

/**
 * ¿Ya puede salir de Pending Material? Cuando no queda ninguna SO viva (todas entregadas o anuladas) y al menos una se
 * entregó. Si se anularon todas, se queda: no llegó nada (se anula o se corrige a mano). Mismo criterio que la base.
 */
export function materialCompleto<T extends Pierna>(factura: Pick<Delivery, "id" | "stage">, todas: readonly T[]): boolean {
  if (factura.stage !== PEND_MAT) return false;
  const so = ordenesDeVentaDe(todas, factura.id);
  if (so.some((s) => s.stage !== "delivered" && s.stage !== "canceled")) return false;
  return so.some((s) => s.stage === "delivered");
}

/**
 * El espejo del disparador de la base para el demo: tras mover una SO, las facturas que ya tienen todo su material pasan a
 * `approved`. Devuelve los ids que avanzan (vacío si ninguna).
 */
export function facturasQueAvanzan<T extends Pierna>(todas: readonly T[], soMovida: Pierna | null | undefined): string[] {
  const madre = soMovida?.sales_order_of;
  if (!madre) return [];
  const f = todas.find((x) => x.id === madre);
  return f && materialCompleto(f, todas) ? [f.id] : [];
}

/** El texto del historial cuando avanza sola (el mismo que escribe la base). */
export const NOTA_MATERIAL_LLEGO = "Material arrived: all sales orders delivered at the store (Pending Material -> Programmed)";
