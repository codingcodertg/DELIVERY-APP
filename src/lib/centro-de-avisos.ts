import type { AvisoUnificado } from "@/lib/notificaciones-todas";
import { esAvisoDeCliente } from "@/lib/customers/avisos-de-solicitud";
import { KIND_SOLICITUD_CLIENTE_GERENTE, KIND_SOLICITUD_RESPONDIDA_GERENTE } from "@/lib/avisos-matriz";
import { claseDelAviso, type ClaseDelAviso } from "@/lib/clase-del-aviso";
import { normalizeModules } from "@/lib/constants";

// ============================================================
// El centro de avisos (pantalla completa, desde la campana): agrupa los avisos por app y por tipo, con sus cuentas.
//
// Es la primera versión: solo deja VER el ruido por grupos, para que el dueño diga qué quitar (reunión del 23 nov 2026).
// Aquí no se apaga nada todavía: ni se filtra lo que llega, ni se cambia quién recibe qué (D-NEXT).
//
// El tipo de un aviso de la tabla común es su `kind`; el de un aviso de RRHH, su `type`. Un `kind` sin etiqueta aquí
// se enseña con su nombre crudo: no se oculta nada.
// ============================================================

/** Un texto en los dos idiomas. */
export interface EtiquetaBilingue { en: string; es: string }

const ETIQUETAS_DE_TIPO = new Map<string, EtiquetaBilingue>([
  // Entregas: las etapas de una orden (`notificationsForStage`, lib/notifications.ts).
  ["pending", { en: "Awaiting approval", es: "Por aprobar" }],
  ["approved", { en: "Approved", es: "Aprobada" }],
  ["rejected", { en: "Rejected", es: "Rechazada" }],
  ["ready", { en: "Ready for delivery", es: "Lista para entregar" }],
  ["picked_up", { en: "Picked up", es: "Recogida" }],
  ["delivered", { en: "Delivered", es: "Entregada" }],
  ["canceled", { en: "Canceled", es: "Anulada" }],
  ["rescheduled", { en: "Rescheduled", es: "Reprogramada" }],
  // Entregas: otros avisos de una orden o de una parada.
  ["assigned", { en: "Assigned to you", es: "Asignada a ti" }],
  ["tomada_por_chofer", { en: "Taken by a driver", es: "Tomada por un chofer" }],
  ["chat", { en: "Chat", es: "Chat" }],
  // Entregas: solicitudes de asignación (lib/solicitud-de-asignacion.ts).
  ["assign_request", { en: "Assignment request", es: "Solicitud de asignación" }],
  ["assign_request_approved", { en: "Assignment request approved", es: "Solicitud de asignación aprobada" }],
  ["assign_request_rejected", { en: "Assignment request rejected", es: "Solicitud de asignación rechazada" }],
  // Entregas: solicitudes de ayuda (lib/help-thread.ts, lib/notifications.ts).
  ["ayuda_atendida", { en: "Help request handled", es: "Ayuda atendida" }],
  ["ayuda_respuesta", { en: "Help reply", es: "Respuesta de ayuda" }],
  ["ayuda_mensaje", { en: "Help message", es: "Mensaje de ayuda" }],
  ["ayuda_automatica", { en: "Automatic app report", es: "Reporte automático de la app" }],
  // Clientes: solicitudes de cliente (lib/customers/avisos-de-solicitud.ts).
  ["cliente_solicitud_nueva", { en: "New customer request", es: "Solicitud de cliente nuevo" }],
  ["cliente_solicitud_aprobada", { en: "Customer approved", es: "Cliente aprobado" }],
  ["cliente_solicitud_rechazada", { en: "Customer request rejected", es: "Solicitud de cliente rechazada" }],
  ["cliente_solicitud_revisar", { en: "Customer request to review", es: "Solicitud de cliente a revisar" }],
  // Recursos Humanos: el `type` de `clockin.notifications` (los que escribe el fichaje).
  ["out_of_radius", { en: "Clock-in out of range", es: "Fichaje fuera de rango" }],
  ["leaving_while_clocked_in", { en: "Left while clocked in", es: "Salida con el fichaje abierto" }],
  ["other", { en: "Other", es: "Otros" }],
  // Time Tracker: solicitudes (lib/avisos-time-tracker.ts).
  ["time_off_pending", { en: "Time-off request to approve", es: "Tiempo libre por aprobar" }],
  ["exception_pending", { en: "Clock-in exception", es: "Excepción de fichaje" }],
  ["time_off_approved", { en: "Time off approved", es: "Tiempo libre aprobado" }],
  ["time_off_denied", { en: "Time off denied", es: "Tiempo libre rechazado" }],
  // Entregas: lo que hace el chofer en una parada (lib/acciones-parada.ts) y otros avisos de una orden o una ruta.
  ["skipped", { en: "Stop skipped", es: "Parada saltada" }],
  ["resumed", { en: "Stop resumed", es: "Parada retomada" }],
  ["arrived_pickup", { en: "Arrived to pick up", es: "Llegó a recoger" }],
  ["arrived_delivery", { en: "Arrived to deliver", es: "Llegó a entregar" }],
  ["arrived_pickup_undone", { en: "Pickup arrival undone", es: "Deshizo llegada a recoger" }],
  ["arrived_delivery_undone", { en: "Delivery arrival undone", es: "Deshizo llegada a entregar" }],
  ["received", { en: "Received", es: "Recibida" }],
  ["picked_up_not_ready", { en: "Picked up before ready", es: "Recogida sin estar lista" }],
  ["route_published", { en: "Route published", es: "Ruta publicada" }],
  ["employee_sales_fault", { en: "Sales fault", es: "Falta de ventas" }],
  // La matriz de avisos del dueño (2026-12-07, lib/avisos-matriz.ts).
  ["scrap_adjusted", { en: "Scrap adjusted", es: "Merma ajustada" }],
  ["scrap_approved", { en: "Scrap approved", es: "Merma aprobada" }],
  ["scrap_daily_summary", { en: "Scrap: end-of-day summary", es: "Merma: resumen del día" }],
  ["fee_below_discount", { en: "Delivery fee below discount", es: "Envío bajo el descuento" }],
  ["delivery_scheduled", { en: "New delivery scheduled", es: "Nueva entrega programada" }],
  ["no_delivery_date_7d", { en: "No delivery date after a week", es: "Sin fecha de entrega en una semana" }],
  ["weekly_goals", { en: "Your week (goals)", es: "Tu semana (metas)" }],
  ["pallets_corrected", { en: "Pallets corrected", es: "Pallets corregidos" }],
  ["pending_deadline_manager", { en: "Pending past the cutoff", es: "Pendiente pasada la hora de corte" }],
  ["pending_deadline_sales", { en: "Pending past the cutoff (old)", es: "Pendiente pasada la hora de corte (viejo)" }],
  ["lead_appointment", { en: "Lead reached Appointment", es: "Lead llegó a Cita" }],
  ["quote_created", { en: "Quote made", es: "Cotización hecha" }],
  ["solicitud_respondida_gerente", { en: "Customer request answered", es: "Solicitud de cliente respondida" }],
  ["inventory_request_new", { en: "New inventory request", es: "Nueva solicitud de inventario" }],
  ["inventory_request_updated", { en: "Inventory request updated", es: "Solicitud de inventario actualizada" }],
  ["employee_added", { en: "New employee added", es: "Empleado nuevo" }],
  // Time Tracker: alertas al gerente del fichaje (`MSG` en lib/clockin/notify.ts). Su `type` llega como «mgr_late:<id>:<turno>»
  // (la clave anti-repetición): `tipoDelAviso` se queda con lo de antes de «:», y aquí tienen nombre (Roberto, 2026-12-08).
  ["mgr_late", { en: "Late", es: "Llegada tarde" }],
  ["mgr_auto_clocked_out", { en: "Auto clocked out", es: "Salida automática" }],
  ["mgr_forgot_clockout", { en: "Forgot clock-out", es: "Olvidó marcar salida" }],
  ["mgr_away_overdue", { en: "Past return time", es: "Pasó su hora de regreso" }],
  ["mgr_offsite", { en: "Clocked in off-site", es: "Entrada fuera del sitio" }],
  ["mgr_offsite_out", { en: "Clocked out off-site", es: "Salida fuera del sitio" }],
  ["mgr_unscheduled", { en: "Clocked in without a shift", es: "Entrada sin turno" }],
  ["mgr_other_site", { en: "Clocked in at another store", es: "Entrada en otra tienda" }],
  ["mgr_other_site_out", { en: "Clocked out at another store", es: "Salida en otra tienda" }],
  ["mgr_lunch_over", { en: "Long lunch", es: "Almuerzo largo" }],
  ["mgr_no_lunch", { en: "No lunch punched", es: "Sin almuerzo marcado" }],
  ["mgr_excess_overtime", { en: "Excess overtime", es: "Exceso de horas extra" }],
  ["mgr_timeoff_request", { en: "Time-off request", es: "Solicitud de tiempo libre" }],
]);

/** Todos los tipos con nombre (para la prueba de que cada uno está en los dos idiomas). */
export const tiposConEtiqueta = (): string[] => [...ETIQUETAS_DE_TIPO.keys()];

/** La etiqueta de un tipo. Un tipo sin etiqueta sale con su nombre crudo; uno vacío, «Sin tipo». */
export function etiquetaDelTipo(tipo: string): EtiquetaBilingue {
  if (!tipo) return { en: "No type", es: "Sin tipo" };
  return ETIQUETAS_DE_TIPO.get(tipo) ?? { en: tipo, es: tipo };
}

/**
 * Junta con Roberto (2026-12-08): tipos que son el mismo aviso para quien lo lee se enseñan como uno solo. «Rejected by
 * the customer» (`customer_rejected`, el chofer en la puerta) va dentro de «Rejected»; las copias de la matriz para el
 * supervisor o el gerente, con su tipo de siempre. El `kind` guardado no cambia: solo cómo se agrupa aquí.
 */
const TIPO_IGUAL_A: Record<string, string> = {
  customer_rejected: "rejected",
  picked_up_not_ready_sup: "picked_up_not_ready",
  [KIND_SOLICITUD_CLIENTE_GERENTE]: "cliente_solicitud_nueva",
};

/** El tipo de un aviso de la lista unida: su `kind` si es de la tabla común, su `type` si es de RRHH (ya fusionado). */
export function tipoDelAviso(n: AvisoUnificado): string {
  const t = tipoBase(n.base ? n.base.kind : (n.tipo ?? ""));
  return TIPO_IGUAL_A[t] ?? t;
}

// ------------------------------------------------------------
// Las pestañas del centro (junta con Roberto, 2026-12-08): cada aviso en SU app. Antes todo lo de la tabla común que no
// era de Clientes caía en «Deliveries» (ayuda, merma, leads, empleado nuevo) y el fichaje entero en «HR».
// Solo el centro usa estas categorías; la campana y su navegación siguen con `AppAviso`.
// ------------------------------------------------------------
export type CategoriaDelCentro = "entregas" | "almacen" | "clientes" | "ventas" | "rrhh" | "timetracker" | "ayuda";
export const CATEGORIAS_DEL_CENTRO: readonly CategoriaDelCentro[] = ["entregas", "almacen", "clientes", "ventas", "rrhh", "timetracker", "ayuda"];

const NOMBRE_DE_CATEGORIA: Record<CategoriaDelCentro, EtiquetaBilingue> = {
  entregas: { en: "Deliveries", es: "Entregas" },
  almacen: { en: "Warehouse", es: "Almacén" },
  clientes: { en: "Customers", es: "Clientes" },
  ventas: { en: "Leads & Quotes", es: "Leads y cotizaciones" },
  rrhh: { en: "HR", es: "RRHH" },
  timetracker: { en: "Time Tracker", es: "Time Tracker" },
  ayuda: { en: "Help request", es: "Solicitudes de ayuda" },
};
export const nombreDeCategoria = (c: CategoriaDelCentro): EtiquetaBilingue => NOMBRE_DE_CATEGORIA[c];

const KINDS_DE_AYUDA = new Set(["ayuda_respuesta", "ayuda_mensaje", "ayuda_atendida", "ayuda_automatica"]);
const KINDS_DE_ALMACEN = new Set(["scrap_adjusted", "scrap_approved", "scrap_daily_summary", "inventory_request_new", "inventory_request_updated"]);
const KINDS_DE_VENTAS = new Set(["lead_appointment", "quote_created"]);
const KINDS_DE_RRHH = new Set(["employee_added"]);
/** Los `type` de `clockin.notifications` que son de Time Tracker (solicitudes y alertas al gerente); el resto, RRHH. */
const esTipoDeTimeTracker = (t: string) => t.startsWith("mgr_") || t.startsWith("time_off_") || t === "exception_pending";

/** La pestaña de un aviso en el centro. */
export function categoriaDelAviso(n: AvisoUnificado): CategoriaDelCentro {
  if (!n.base) return esTipoDeTimeTracker(tipoBase(n.tipo ?? "")) ? "timetracker" : "rrhh";
  const k = n.base.kind ?? "";
  if (KINDS_DE_AYUDA.has(k)) return "ayuda";
  if (KINDS_DE_ALMACEN.has(k)) return "almacen";
  if (KINDS_DE_VENTAS.has(k)) return "ventas";
  if (KINDS_DE_RRHH.has(k)) return "rrhh";
  if (esAvisoDeCliente(k) || k === KIND_SOLICITUD_CLIENTE_GERENTE || k === KIND_SOLICITUD_RESPONDIDA_GERENTE) return "clientes";
  return "entregas";
}

/**
 * Lo que el centro enseña a cada quien: sus avisos (la base ya no da otros), de las apps que tiene (Roberto, 2026-12-28: «only
 * on what their user can see»). Solo se quita lo que es claramente de una app que ya no tiene: una orden sin Entregas, un
 * cliente sin Clientes, una merma sin Almacén. Lo suyo de Time Tracker y RR. HH., la ayuda y lo que no se conoce, siempre: un
 * gerente recibe los avisos de tardanza de su tienda aunque no tenga la app de Time Tracker.
 */
export function avisosDeSusApps(avisos: readonly AvisoUnificado[], yo: { role: string; module_access?: string[] | null }): AvisoUnificado[] {
  if (yo.role === "admin") return [...avisos];
  const mias = new Set(normalizeModules(yo.module_access));
  return avisos.filter((n) => {
    if (!n.base) return true;
    switch (categoriaDelAviso(n)) {
      case "entregas": return mias.has("deliveries") || !n.base.delivery_id;
      case "clientes": return mias.has("customers");
      case "ventas": return mias.has("leads") || mias.has("estimator");
      case "almacen": return mias.has("warehouse_ops") || !n.base.kind.startsWith("scrap_");
      default: return true;
    }
  });
}

/** ¿Se puede abrir esta ruta en un equipo limitado a `soloApps` (D-811/D-816)? `null` = sin límite. */
export function seAbreAqui(href: string, soloApps: readonly string[] | null): boolean {
  if (soloApps === null) return true;
  const ruta = href.split(/[?#]/)[0];
  return ["home", ...soloApps].some((k) => ruta === `/${k}` || ruta.startsWith(`/${k}/`));
}

/** El tipo sin su sufijo: «mgr_late:20848eee…:7» → «mgr_late». Así se agrupan en uno, en vez de un renglón por aviso. */
export function tipoBase(tipo: string): string {
  const i = tipo.indexOf(":");
  return i < 0 ? tipo : tipo.slice(0, i);
}

export interface GrupoDeTipo { tipo: string; total: number; sinLeer: number }
export interface GrupoDeApp { app: CategoriaDelCentro; total: number; sinLeer: number; tipos: GrupoDeTipo[] }
export interface GruposDelCentro { total: number; sinLeer: number; apps: GrupoDeApp[] }

/**
 * Cuenta los avisos por app y, dentro de cada app, por tipo. Las apps van en el orden de siempre (solo las que tienen
 * avisos); los tipos, del más numeroso al menos, para que el más ruidoso quede arriba.
 */
export function gruposDelCentro(avisos: readonly AvisoUnificado[]): GruposDelCentro {
  const porApp = new Map<CategoriaDelCentro, Map<string, GrupoDeTipo>>();
  let total = 0;
  let sinLeer = 0;
  for (const n of avisos) {
    total++;
    if (!n.read) sinLeer++;
    const cat = categoriaDelAviso(n);
    let tipos = porApp.get(cat);
    if (!tipos) { tipos = new Map(); porApp.set(cat, tipos); }
    const tipo = tipoDelAviso(n);
    let g = tipos.get(tipo);
    if (!g) { g = { tipo, total: 0, sinLeer: 0 }; tipos.set(tipo, g); }
    g.total++;
    if (!n.read) g.sinLeer++;
  }
  const apps: GrupoDeApp[] = CATEGORIAS_DEL_CENTRO.filter((a) => porApp.has(a)).map((app) => {
    const tipos = [...porApp.get(app)!.values()].sort((a, b) => b.total - a.total || a.tipo.localeCompare(b.tipo));
    return {
      app,
      total: tipos.reduce((s, g) => s + g.total, 0),
      sinLeer: tipos.reduce((s, g) => s + g.sinLeer, 0),
      tipos,
    };
  });
  return { total, sinLeer, apps };
}

/** Lo que el centro tiene seleccionado: una app (o «todas») y, opcionalmente, un tipo dentro de esa app. */
export interface SeleccionDelCentro { app: "todas" | CategoriaDelCentro; tipo: string | null }

export const SELECCION_INICIAL: SeleccionDelCentro = { app: "todas", tipo: null };

/** Importantes o secundarios (D-880). Los de RRHH no tienen clase en la tabla común: cuentan como secundarios. */
export function claseDelAvisoUnificado(n: AvisoUnificado): ClaseDelAviso {
  return n.base ? claseDelAviso(n.base.kind) : "secundario";
}

export type FiltroDeClase = "todas" | ClaseDelAviso;

/** Los avisos de la selección, en el mismo orden (el más nuevo primero), y solo los sin leer si se pide. */
export function avisosDelCentro(
  avisos: readonly AvisoUnificado[], sel: SeleccionDelCentro, soloSinLeer: boolean, clase: FiltroDeClase = "todas",
): AvisoUnificado[] {
  return avisos.filter((n) =>
    (sel.app === "todas" || categoriaDelAviso(n) === sel.app)
    && (sel.tipo === null || tipoDelAviso(n) === sel.tipo)
    && (clase === "todas" || claseDelAvisoUnificado(n) === clase)
    && (!soloSinLeer || !n.read));
}
