import { ordersLikeOfficeManager } from "./constants";
import { cuentaRequiereAprobacion } from "./cuenta-aprobacion";
import { etapaAlEnviar } from "./enviar-borrador";
import { faltaParaAprobarLaSO } from "./formulario-nuevo-borrador";
import { submitBlockers, type OrderTypeRules } from "./required";
import type { AccountRecord, Delivery, NamedLocation, Stage, UserRole } from "./types";

/**
 * La oficina no espera la aprobación de la oficina (D-NEXT). Ayuda sobre una SO hecha por Office en el formulario nuevo, que
 * nacía en «Pending Approval» como las de ventas: «Office doesn't need approval, they are the approvers».
 *
 * Una orden CREADA por quien aprueba, y a la que no le falta nada, queda aprobada: al crear la SO, o al guardar la edición que
 * la completa. Lo que sigue esperando: la SO sin PO # o sin fecha de llegada (SOP 2026-12-10), la cuenta marcada «siempre con
 * aprobación» (D-292) y todo lo que creó ventas, que se aprueba con su botón.
 *
 * Al admin `setStage` no lo para por un dato que falte (`admin-sin-bloqueos`): aquí sí cuenta, porque nadie pulsó «Aprobar».
 */

/** Quién aprueba: gerente de oficina, Office y admin. Logística no (el guard se lo rechaza), así que no vale `esOficina`. */
export const rolQueAprueba = (rol: string | null | undefined): boolean => rol === "admin" || ordersLikeOfficeManager(rol);

type Cuentas = AccountRecord[] | null | undefined;
type OrdenPorAprobar = Pick<Partial<Delivery>, "account" | "order_type" | "po2" | "delivery_date" | "sales_order_of">;

/** La regla de las dos puertas. `orden` va como queda después de escribir; las guardas se miran como si estuviera pendiente. */
function laApruebaLaOficina(rol: UserRole, orden: OrdenPorAprobar, cuentas: Cuentas): boolean {
  if (!rolQueAprueba(rol)) return false;
  const comoPendiente = { stage: "pending" as Stage, po2: orden.po2 ?? null, delivery_date: orden.delivery_date ?? null, sales_order_of: orden.sales_order_of };
  if (faltaParaAprobarLaSO(comoPendiente, "approved")) return false;
  return etapaAlEnviar(rol, {
    creaComoOficina: true,
    tiendaAutoAprueba: false,
    cuentaPideAprobacion: cuentaRequiereAprobacion(cuentas, orden.account),
    intertiendaSinPo: orden.order_type === "Intertienda" && !(orden.po2 ?? "").trim(),
  }) === "approved";
}

/** Con qué etapa (y firma, igual que «Crear» en la ficha de siempre) nace una SO del formulario nuevo. `facturaId` = su factura. */
export function aprobacionDeLaSOAlCrear(
  yo: { id: string; role: UserRole }, venta: Partial<Delivery>, facturaId: string, cuentas: Cuentas, ahora: string,
): Pick<Partial<Delivery>, "stage" | "approved_by" | "approved_at"> {
  return laApruebaLaOficina(yo.role, { ...venta, sales_order_of: facturaId }, cuentas)
    ? { stage: "approved", approved_by: yo.id, approved_at: ahora }
    : { stage: "pending" };
}

/** Lo que miran las guardas de `setStage`. */
const CAMPOS_DE_LAS_GUARDAS = ["order_type", "invoice_num", "po2", "so_num", "store", "pickup_name", "pickup_address", "delivery_name", "delivery_address", "delivery_date"] as const;

/**
 * Tras guardar la edición de una orden pendiente: ¿queda aprobada? Solo si la creó y la guarda la oficina, y ya no le falta nada.
 * Devuelve el `extra` para `setStage`: los campos recién guardados que sus guardas miran, porque la pantalla todavía tiene la
 * orden de antes y la rechazaría por el PO que se acaba de poner. `null` = sigue pendiente.
 */
export function aprobacionAlGuardar(p: {
  yo: { role: UserRole };
  /** El rol de quien la creó. Sin saberlo no se aprueba sola. */
  rolDelCreador: string | null | undefined;
  antes: Delivery;
  guardado: Partial<Delivery>;
  cuentas: Cuentas;
  reglas: OrderTypeRules;
  tiendas: NamedLocation[];
}): Partial<Delivery> | null {
  const despues = { ...p.antes, ...p.guardado } as Delivery;
  // Ya estuvo aprobada: alguien la regresó a propósito (la fecha de aprobación no se borra). Se aprueba con su botón.
  if (p.antes.approved_at) return null;
  if (p.antes.stage !== "pending" || despues.stage !== "pending" || !rolQueAprueba(p.rolDelCreador)) return null;
  if (!laApruebaLaOficina(p.yo.role, despues, p.cuentas)) return null;
  if (submitBlockers(despues, p.reglas, p.tiendas, p.yo.role).length) return null;
  return Object.fromEntries(CAMPOS_DE_LAS_GUARDAS.filter((k) => (despues[k] ?? null) !== (p.antes[k] ?? null)).map((k) => [k, despues[k] ?? null]));
}
