// ============================================================
// La matriz de avisos del dueño (2026-12-07, `notifications.xlsx`): quién recibe qué y por dónde.
//
// Aquí viven los `kind` NUEVOS de la matriz y las reglas de destinatario que comparten varias pantallas. Cada kind
// que suena en el teléfono está también en `KINDS_DE_LA_MATRIZ_CON_PUSH` (push-de-avisos.ts) y en el SQL del trigger
// `avisa_al_telefono` (migración 386). La prueba `push-de-avisos.test.ts` comprueba que las dos listas coincidan.
//
// Decisiones del dueño para lo que la hoja dejaba abierto (2026-12-07):
//   1. Toda celda «TBD» = campana + push.
//   2. AP = todo `accounting` (Office): la app no distingue AP de AR.
//   3. «Nick» = un permiso por persona (`PERMISO_SOLICITUDES_CLIENTE_INVENTARIO`), dado a Nick Huerta; se puede dar a otros.
//   4. Horas extra de más = pasar de 5 horas extra (45 h) en la semana de pago.
//   5. Fila 19 («estás en X») se queda solo en pantalla, sin push.
//   6. Los avisos de Logística se construyen aunque hoy nadie tenga ese rol.
// ============================================================

/** Permiso por persona (`profiles.permissions`): recibe las solicitudes de clientes y de inventario (la columna «Nick»). */
export const PERMISO_SOLICITUDES_CLIENTE_INVENTARIO = "notif_customer_inventory";

/** El permiso de supervisor de almacén (el mismo de Operaciones de Almacén, `almacen-ops/visibilidad.ts`). */
export const PERMISO_SUPERVISOR_DE_ALMACEN = "warehouse_ops_supervisor";

/** ¿Es supervisor de almacén? Rol `warehouse` con el permiso por persona de supervisor. */
export function esSupervisorDeAlmacen(u: { role: string; permissions?: readonly string[] | null }): boolean {
  return u.role === "warehouse" && (u.permissions ?? []).includes(PERMISO_SUPERVISOR_DE_ALMACEN);
}

// ---- Kinds nuevos -------------------------------------------------------------------------------------------------
// Operaciones de almacén (merma), migración 386.
export const KIND_MERMA_AJUSTADA = "scrap_adjusted";
export const KIND_MERMA_APROBADA = "scrap_approved";
export const KIND_MERMA_RESUMEN_DEL_DIA = "scrap_daily_summary";
// Entregas.
export const KIND_ENVIO_BAJO_DESCUENTO = "fee_below_discount";
export const KIND_ENTREGA_PROGRAMADA = "delivery_scheduled";
/** Fila 9: la copia del supervisor de almacén (con push); la de logística sigue siendo `picked_up_not_ready` (solo campana). */
export const KIND_RECOGIDA_SIN_LISTO_SUPERVISOR = "picked_up_not_ready_sup";
export const KIND_SIN_FECHA_UNA_SEMANA = "no_delivery_date_7d";
// Leads y cotizador.
export const KIND_LEAD_CITA = "lead_appointment";
export const KIND_SIN_LLAMADAS_24H = "no_calls_24h";
export const KIND_SIN_LLAMADAS_24H_GERENTE = "no_calls_24h_manager";
export const KIND_COTIZACION_HECHA = "quote_created";
// Clientes: la copia de Nick y de los gerentes (con push); la del admin y la del vendedor siguen solo en la campana.
export const KIND_SOLICITUD_CLIENTE_GERENTE = "cliente_solicitud_nueva_gerente";
export const KIND_SOLICITUD_RESPONDIDA_GERENTE = "solicitud_respondida_gerente";
// Inventario y RR. HH.
export const KIND_INVENTARIO_NUEVA = "inventory_request_new";
export const KIND_INVENTARIO_ACTUALIZADA = "inventory_request_updated";
export const KIND_EMPLEADO_NUEVO = "employee_added";

/** Las etapas de la orden que cuentan para el vendedor (fila 13): todas menos Aprobada y Preparando. */
export const ETAPAS_AL_VENDEDOR = ["rejected", "ready", "picked_up", "delivered", "canceled"] as const;
