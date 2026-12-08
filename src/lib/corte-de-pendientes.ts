import type { NotifSeed } from "@/lib/notifications";
import { orderLabel } from "@/lib/utils";

// ============================================================
// La escalada de la hora de corte (antes solo en `PendingDeadlineWatcher`, mientras hubiera una pestaña abierta).
//
// Pasada la hora de corte de gerentes, cada orden que sigue «pending» avisa a los gerentes; pasada la de ventas, a su
// vendedor. Una vez por orden, por paso y por día: la clave es la misma que usaba el navegador
// (`<orden>:mgr:<hora>` / `<orden>:sales:<hora>`), y la base la guarda en `avisos_de_corte` (migración 381).
// Aquí solo el plan, sin base: lo prueba `corte-de-pendientes.test.ts`.
// ============================================================

export interface OrdenPendiente {
  id: string;
  order_no: number;
  order_code?: string | null;
  order_suffix?: string | null;
  relay_step?: number | null;
  created_by: string | null;
  assigned_sales_rep: string | null;
}

export interface PasoDeCorte {
  clave: string;
  seeds: NotifSeed[];
}

export function planDeCorte(args: {
  ahora: string;                     // "HH:MM" en la zona del negocio
  corteGerentes: string | null | undefined;
  corteVentas: string | null | undefined;
  pendientes: readonly OrdenPendiente[];
  gerentes: readonly string[];
}): PasoDeCorte[] {
  const { ahora, corteGerentes, corteVentas, pendientes, gerentes } = args;
  const pasos: PasoDeCorte[] = [];
  for (const d of pendientes) {
    const x = `#${orderLabel(d)}`;
    if (corteGerentes && ahora >= corteGerentes && gerentes.length) {
      pasos.push({
        clave: `${d.id}:mgr:${corteGerentes}`,
        seeds: gerentes.map((g) => ({
          user_id: g, delivery_id: d.id, order_no: d.order_no, kind: "pending_deadline_manager",
          message: `Order ${x} is still pending approval and needs immediate action`,
          message_es: `La orden ${x} sigue esperando aprobación y necesita atención inmediata`,
        })),
      });
    }
    // Matriz del dueño (2026-12-07, fila 5): la hora de corte avisa a Manager y AP; no hay columna de Ventas, así que
    // el aviso al vendedor (`pending_deadline_sales`) ya no sale. `corteVentas` se sigue leyendo para no romper ajustes.
    void corteVentas;
  }
  return pasos;
}

/** ¿Ya pasó alguna hora de corte? Sin eso no hace falta ni leer las órdenes. */
export function yaPasoAlgunCorte(ahora: string, corteGerentes?: string | null, corteVentas?: string | null): boolean {
  return (!!corteGerentes && ahora >= corteGerentes) || (!!corteVentas && ahora >= corteVentas);
}
