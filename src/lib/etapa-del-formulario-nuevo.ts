import type { MotivoDeAprobacion } from "./aprobacion-por-hora-y-cupo";
import { apruebaSusOrdenes } from "./auto-aprueban-las-mias";
import { ordersLikeOfficeManager } from "./constants";
import { cuentaRequiereAprobacion } from "./cuenta-aprobacion";
import { etapaAlEnviar } from "./enviar-borrador";
import type { AccountRecord, Stage, UserRole } from "./types";

/**
 * En qué etapa entra la factura de una Customer Invoice (con Invoice #, sin SO) al guardar el formulario nuevo.
 *
 * Bug del 2026-12-12 al 15: el formulario nuevo la mandaba SIEMPRE a `pending` (PEND APPR), sin mirar la regla de crear.
 * Con el formulario abierto a ventas y encendido por defecto (#1142, #1145), casi todas las órdenes de Brownsville y Pharr
 * —tiendas que aprueban solas— se quedaron esperando aprobación sin motivo. La regla es UNA (D-313): la misma que el botón
 * «Crear» de la ficha de siempre (`quienCrea` en OrderModal) y que el guard de la base: oficina, tienda que aprueba sola
 * o «Sus órdenes se aprueban solas», cuenta marcada, y hora de corte / cupo (D-639).
 */
export function etapaDelFormularioNuevo(p: {
  yo: { role: UserRole; permissions?: readonly string[] | null };
  tienda: string | null | undefined;
  cuenta: string | null | undefined;
  tiendas: readonly { name: string; auto_approve?: boolean | null }[] | null | undefined;
  cuentas: AccountRecord[] | null | undefined;
  motivos: readonly MotivoDeAprobacion[];
}): Stage {
  const tienda = (p.tienda ?? "").trim();
  const tiendaAutoAprueba = (!!tienda && !!(p.tiendas ?? []).find((s) => s.name === tienda)?.auto_approve) || apruebaSusOrdenes(p.yo);
  return etapaAlEnviar(p.yo.role, {
    creaComoOficina: ordersLikeOfficeManager(p.yo.role),
    tiendaAutoAprueba,
    cuentaPideAprobacion: cuentaRequiereAprobacion(p.cuentas, p.cuenta),
    intertiendaSinPo: false, // la factura es de cliente, nunca Intertienda
    fueraDeHoraOCupo: p.motivos.length > 0,
  });
}
