// ============================================================
// Notification Center (D-NEXT, 2026-12-08): la matriz de avisos del dueño deja de vivir solo en código y pasa a una
// tabla de la base (`avisos_config` + `avisos_config_celdas`, migración 387) que el admin enciende y apaga.
//
// El dueño: «no quiero solo un bell; que sea como un app, más grande, que diga Notification Center, y que el admin pueda
// encender/apagar y cambiar permisos así como el excel» (notifications.xlsx, la misma matriz de la 386).
//
// Cómo decide (lo mismo en SQL —trigger `avisos_config_filtra` de la 387— y aquí, para el push del servidor):
//   · Cada CELDA es (renglón de la hoja, columna de puesto) con los `kinds` que ese puesto recibe por ese renglón.
//   · Renglón apagado (switch general) → el aviso no se crea para nadie.
//   · Si el destinatario cae en alguna celda del kind (por su rol/permiso): campana y push salen de ESAS celdas.
//     Las dos apagadas → no se crea. Solo push → se crea ya leído (no ensucia la campana) y suena.
//   · 390: un ADMIN que no cae en ninguna celda del kind → no se crea (su columna es estricta).
//   · Si no cae en ninguna celda (p. ej. un gerente que creó la orden recibe «Lista» como su dueño): sale como hoy.
//     Así, con la semilla, nada cambia: cada celda sembrada está encendida tal como el código manda hoy.
//   · La tabla APAGA o enciende lo que ya se manda; no inventa destinatarios: una celda vacía («—») no se puede encender,
//     porque ningún código manda ese aviso a ese puesto.
//   · Sin la 387 (tabla ausente): todo como antes (`KINDS_CON_PUSH`).
// ============================================================

import { suenaEnElTelefono } from "@/lib/push-de-avisos";
import { PERMISO_SOLICITUDES_CLIENTE_INVENTARIO, PERMISO_SUPERVISOR_DE_ALMACEN } from "@/lib/avisos-matriz";

/** Las columnas de la hoja, en su orden. */
export const COLUMNAS_DE_PUESTO = ["admin", "nick", "manager", "ap", "ar", "sales", "wh_sup", "wh_assoc", "driver", "logistics", "all_staff"] as const;
export type ColumnaDePuesto = (typeof COLUMNAS_DE_PUESTO)[number];

export const NOMBRE_DE_COLUMNA: Record<ColumnaDePuesto, { en: string; es: string }> = {
  admin: { en: "Admin", es: "Admin" },
  nick: { en: "Nick", es: "Nick" },
  manager: { en: "Manager", es: "Gerente" },
  ap: { en: "AP", es: "AP" },
  ar: { en: "AR", es: "AR" },
  sales: { en: "Sales", es: "Ventas" },
  wh_sup: { en: "Wh Sup", es: "Sup. almacén" },
  wh_assoc: { en: "Wh Assoc", es: "Almacén" },
  driver: { en: "Driver", es: "Chofer" },
  logistics: { en: "Logistics", es: "Logística" },
  all_staff: { en: "All Staff", es: "Todos" },
};

export interface CeldaDeAviso { columna: ColumnaDePuesto; kinds: string[]; campana: boolean; push: boolean }
export interface RenglonDeAviso {
  fila: number;
  categoria: string;
  titulo_en: string;
  titulo_es: string;
  encendido: boolean;
  /** false: lo manda otro sistema (Time Tracker, chat) o aún no existe; se enseña, pero no se cambia aquí todavía. */
  controlable: boolean;
  nota?: string | null;
  celdas: CeldaDeAviso[];
}

const c = (columna: ColumnaDePuesto, kinds: string[], campana: boolean, push: boolean): CeldaDeAviso => ({ columna, kinds, campana, push });
const bp = (col: ColumnaDePuesto, ...kinds: string[]) => c(col, kinds, true, true);
const b = (col: ColumnaDePuesto, ...kinds: string[]) => c(col, kinds, true, false);
const p = (col: ColumnaDePuesto) => c(col, [], false, true);
const r = (fila: number, categoria: string, titulo_en: string, titulo_es: string, celdas: CeldaDeAviso[], controlable = true, nota: string | null = null): RenglonDeAviso =>
  ({ fila, categoria, titulo_en, titulo_es, encendido: true, controlable, nota, celdas });

const ETAPAS_VENDEDOR = ["rejected", "ready", "picked_up", "delivered", "canceled"];
const NO_AQUI = "Sent by Time Tracker (its own push). Not switchable here yet.";

/**
 * La semilla: la hoja del dueño (notifications.xlsx, 2026-12-07) tal como el código la manda HOY (después de la 386).
 * «TBD» = campana + push (decisión del dueño). Donde la hoja y el código difieren, manda el código (para no cambiar nada
 * al aplicar la 387); las diferencias están en el PR: fila 19 (solo en pantalla), fila 40 (la hoja dice «Push», hoy
 * también sale en la campana), fila 11 (sin push).
 */
export const SEMILLA_DE_AVISOS: readonly RenglonDeAviso[] = [
  r(1, "Wh Ops", "Scrap was adjusted", "Se ajustó una merma", [bp("admin", "scrap_adjusted")]),
  r(2, "Wh Ops", "End-of-day summary if scrap was uploaded today", "Resumen del día si hubo merma", [bp("manager", "scrap_daily_summary"), bp("ap", "scrap_daily_summary")]),
  r(3, "Wh Ops", "Scrap approved", "Merma aprobada", [bp("wh_sup", "scrap_approved")]),
  r(4, "Deliveries", "Order / delivery awaiting approval", "Orden por aprobar", [bp("manager", "pending"), bp("ap", "pending")]),
  r(5, "Deliveries", "Pending order past the cutoff", "Orden pendiente pasada la hora de corte", [bp("manager", "pending_deadline_manager"), bp("ap", "pending_deadline_manager")]),
  r(6, "Deliveries", "Customer delivery below price discount", "Envío por debajo del descuento", [bp("manager", "fee_below_discount"), bp("ap", "fee_below_discount")]),
  r(7, "Deliveries", "Order approved, ready to prepare", "Orden aprobada, lista para preparar", [b("wh_sup", "approved"), b("wh_assoc", "approved")]),
  r(8, "Deliveries", "New delivery was scheduled", "Entrega nueva programada", [bp("wh_sup", "delivery_scheduled")]),
  r(9, "Deliveries", "Picked up before warehouse marked it ready", "Recogida antes de marcarla lista", [bp("wh_sup", "picked_up_not_ready_sup"), b("logistics", "picked_up_not_ready")]),
  r(10, "Deliveries", "Pallets corrected", "Pallets corregidos", [bp("wh_sup", "pallets_corrected"), bp("logistics", "pallets_corrected")]),
  r(11, "Deliveries", "A driver took an order", "Un chofer tomó una orden", [b("logistics", "tomada_por_chofer")]),
  r(12, "Deliveries", "Customer rejected the order at the door", "El cliente rechazó la orden en la puerta", [bp("admin", "customer_rejected"), bp("logistics", "customer_rejected")]),
  r(13, "Deliveries", "Order stage changes (rejected, ready, picked up, delivered, canceled)", "Cambios de etapa (rechazada, lista, recogida, entregada, anulada)", [bp("sales", ...ETAPAS_VENDEDOR)], true, "Sales = the order's owner."),
  r(14, "Deliveries", "Order rescheduled", "Orden reprogramada", [bp("sales", "rescheduled")], true, "Sales = the order's owner."),
  r(16, "Deliveries", "No delivery date 1 week after order", "Sin fecha de entrega a la semana", [bp("sales", "no_delivery_date_7d")]),
  r(17, "Deliveries", "Stop assigned to you", "Parada asignada a ti", [bp("driver", "assigned")]),
  r(18, "Deliveries", "Route published", "Ruta publicada", [bp("driver", "route_published")]),
  r(19, "Deliveries", "\"You're at X\" / \"You left X without marking it\"", "«Estás en X» / «Saliste de X sin marcarla»", [b("driver")], false, "On-screen only (owner's decision 2026-12-07)."),
  r(20, "Leads", "Lead marked on or past Appointment stage", "Lead en Cita o más allá", [bp("admin", "lead_appointment")]),
  r(21, "Leads", "No calls in last 24 hrs: follow up", "Sin llamadas en 24 h: dar seguimiento", [bp("manager"), bp("sales")], false, "Not built yet."),
  r(22, "Quote Builder", "Quote was made", "Se hizo una cotización", [bp("admin", "quote_created")]),
  r(23, "Customers", "New customer / customer change request", "Solicitud de cliente nuevo o de cambio", [b("admin", "cliente_solicitud_nueva"), bp("nick", "cliente_solicitud_nueva_gerente"), bp("manager", "cliente_solicitud_nueva_gerente")]),
  r(24, "Customers", "Assignment request", "Solicitud de asignación", [b("admin", "assign_request")]),
  r(25, "Customers", "Customer / assignment request updated or answered", "Solicitud de cliente o asignación respondida", [
    b("sales", "cliente_solicitud_aprobada", "cliente_solicitud_rechazada", "cliente_solicitud_revisar", "assign_request_approved", "assign_request_rejected"),
    bp("manager", "solicitud_respondida_gerente"),
  ]),
  r(26, "Inventory", "New inventory request", "Solicitud de inventario nueva", [bp("nick", "inventory_request_new")]),
  r(27, "Inventory", "Inventory request updated", "Solicitud de inventario actualizada", [bp("manager", "inventory_request_updated"), bp("ap", "inventory_request_updated")]),
  r(28, "HR Mgmt", "New employee added", "Empleado nuevo", [bp("admin", "employee_added"), bp("manager", "employee_added")]),
  r(29, "Time Tracker", "Shift: reminder before, start, late, end, forgot to clock out", "Turno: aviso antes, inicio, tarde, fin, olvidó fichar salida", [p("all_staff")], false, NO_AQUI),
  r(30, "Time Tracker", "Lunch reminder; overtime coming / in overtime", "Almuerzo; horas extra por llegar / en horas extra", [p("all_staff")], false, NO_AQUI),
  r(31, "Time Tracker", "Away past return time", "Fuera pasada la hora de regreso", [p("all_staff")], false, NO_AQUI),
  r(32, "Time Tracker", "8 PM \"still working?\" then auto clock-out", "8 PM «¿sigues trabajando?» y salida automática", [p("all_staff")], false, NO_AQUI),
  r(33, "Time Tracker", "Time off approved/denied; admin clocked you in/out", "Tiempo libre aprobado/negado; el admin te fichó", [p("all_staff")], false, NO_AQUI),
  r(34, "Time Tracker", "Employee late, forgot to clock out, auto clock-out", "Empleado tarde, olvidó salida, salida automática", [p("manager")], false, NO_AQUI),
  r(35, "Time Tracker", "Clocked in off-site, with no shift, or at another store", "Fichó fuera, sin turno o en otra tienda", [p("manager")], false, NO_AQUI),
  r(36, "Time Tracker", "Time-off / time change requests; approve hours at pay-week end", "Solicitudes de tiempo; aprobar horas al cierre", [p("manager")], false, NO_AQUI),
  r(37, "Time Tracker", "Excess overtime hours", "Horas extra de más", [bp("manager")], false, NO_AQUI),
  r(38, "Time Tracker", "Store ready for payroll review", "Tienda lista para revisar nómina", [bp("admin")], false, NO_AQUI),
  r(39, "Messaging", "Chat message", "Mensaje de chat", [p("all_staff")], false, "Pushed by the chat itself. Not switchable here yet."),
  r(40, "Messaging", "Reply to your help request", "Respuesta a tu solicitud de ayuda", [bp("all_staff", "ayuda_respuesta")]),
];

/**
 * Junta con Roberto (2026-12-08, migración 390): la matriz tal como queda.
 *   · «Bell + Push» en TODA celda controlable (antes 7 solo campana: filas 7, 9 logística, 11, 23 admin, 24, 25 ventas).
 *   · Fila 12 («Customer rejected the order at the door») se borra: era el mismo aviso que «rejected» de la fila 13.
 *     Su kind `customer_rejected` pasa a la celda de Ventas de la fila 13. El admin deja de recibirlo (ver la regla de
 *     abajo); logística lo sigue recibiendo como hoy (no cae en ninguna celda, sale con su push de siempre).
 *   · Fila 40 (respuesta a tu ayuda) pasa a la categoría «Help request».
 * Es una función sobre la semilla de la 387 (que no se toca: ya está aplicada y su prueba la compara literal).
 */
export function matrizDeLaJunta(semilla: readonly RenglonDeAviso[] = SEMILLA_DE_AVISOS): RenglonDeAviso[] {
  return semilla.filter((x) => x.fila !== 12).map((x) => ({
    ...x,
    categoria: x.fila === 40 ? "Help request" : x.categoria,
    celdas: x.celdas.map((cel) => ({
      ...cel,
      kinds: x.fila === 13 && cel.columna === "sales" ? [...cel.kinds, "customer_rejected"] : [...cel.kinds],
      ...(x.controlable ? { campana: true, push: true } : {}),
    })),
  }));
}
export const MATRIZ_DE_LA_JUNTA: readonly RenglonDeAviso[] = matrizDeLaJunta();

/** Lo que el filtro necesita saber de quien recibe. */
export interface Destinatario { role: string; permissions?: readonly string[] | null }

/** En qué columnas cae una persona (puede ser varias: todos caen en «All Staff»; accounting en AP y AR). */
export function columnasDe(u: Destinatario): ColumnaDePuesto[] {
  const perms = u.permissions ?? [];
  const out: ColumnaDePuesto[] = [];
  if (u.role === "admin") out.push("admin");
  if (perms.includes(PERMISO_SOLICITUDES_CLIENTE_INVENTARIO)) out.push("nick");
  if (u.role === "manager") out.push("manager");
  if (u.role === "accounting") out.push("ap", "ar");
  if (u.role === "sales") out.push("sales");
  if (u.role === "warehouse") out.push(perms.includes(PERMISO_SUPERVISOR_DE_ALMACEN) ? "wh_sup" : "wh_assoc");
  if (u.role === "driver") out.push("driver");
  if (u.role === "logistics") out.push("logistics");
  out.push("all_staff");
  return out;
}

export type DecisionDelAviso = { crear: boolean; leido: boolean; push: boolean };

/**
 * La decisión para UN aviso y UNA persona. `pushPorDefecto`: lo que haría el código sin la tabla (`suenaEnElTelefono`).
 * Es la misma regla que el trigger `avisos_config_filtra` de la 387 (campana) y el push del servidor.
 */
export function decideAviso(config: readonly RenglonDeAviso[], kind: string, u: Destinatario, pushPorDefecto = suenaEnElTelefono(kind)): DecisionDelAviso {
  const renglones = config.filter((x) => x.controlable && x.celdas.some((cel) => cel.kinds.includes(kind)));
  if (!renglones.length) return { crear: true, leido: false, push: pushPorDefecto };
  if (renglones.some((x) => !x.encendido)) return { crear: false, leido: false, push: false };
  const mias = columnasDe(u);
  const celdas = renglones.flatMap((x) => x.celdas).filter((cel) => cel.kinds.includes(kind) && mias.includes(cel.columna));
  // 390 (junta con Roberto 2026-12-08): para el ADMIN la matriz es estricta. Un kind que está en la matriz y no tiene
  // celda de Admin no le llega (p. ej. «Ready», «Picked up», «Canceled» de una orden que él creó). Los demás puestos,
  // como antes: sin celda, sale como hoy.
  if (!celdas.length && mias.includes("admin")) return { crear: false, leido: false, push: false };
  if (!celdas.length) return { crear: true, leido: false, push: pushPorDefecto };
  const campana = celdas.some((cel) => cel.campana);
  const push = celdas.some((cel) => cel.push);
  if (!campana && !push) return { crear: false, leido: false, push: false };
  return { crear: true, leido: !campana, push };
}

/** Los kinds que pueden sonar con esta configuración: los de siempre y los que el admin encendió con push. */
export function kindsQuePuedenSonar(config: readonly RenglonDeAviso[] | null, deSiempre: readonly string[]): string[] {
  const s = new Set(deSiempre);
  for (const x of config ?? []) if (x.controlable) for (const cel of x.celdas) if (cel.push) cel.kinds.forEach((k) => s.add(k));
  return [...s];
}

/** Texto corto de una celda, para ordenar/filtrar y para el Excel: «Bell + Push», «Bell», «Push», «Off» o «—». */
export function textoDeCelda(cel: CeldaDeAviso | undefined): string {
  if (!cel) return "—";
  if (cel.campana && cel.push) return "Bell + Push";
  if (cel.campana) return "Bell";
  if (cel.push) return "Push";
  return "Off";
}

/** De las filas de la base (387) a renglones. */
export function renglonesDeLaBase(
  filas: readonly { fila: number; categoria: string; titulo_en: string; titulo_es: string; encendido: boolean; controlable: boolean; nota: string | null }[],
  celdas: readonly { fila: number; columna: string; kinds: string[] | null; campana: boolean; push: boolean }[],
): RenglonDeAviso[] {
  return [...filas].sort((a, b2) => a.fila - b2.fila).map((f) => ({
    ...f,
    celdas: celdas.filter((x) => x.fila === f.fila && (COLUMNAS_DE_PUESTO as readonly string[]).includes(x.columna))
      .map((x) => ({ columna: x.columna as ColumnaDePuesto, kinds: x.kinds ?? [], campana: x.campana, push: x.push }))
      .sort((a, b2) => COLUMNAS_DE_PUESTO.indexOf(a.columna) - COLUMNAS_DE_PUESTO.indexOf(b2.columna)),
  }));
}

const lit = (s: string) => "'" + s.replace(/'/g, "''") + "'";
const arr = (xs: readonly string[]) => (xs.length ? "array[" + xs.map(lit).join(", ") + "]" : "'{}'::text[]");

/** El SQL de la semilla. La migración 387 lo lleva LITERAL (la prueba lo compara), así la tabla nace igual que este código. */
export function sqlDeLaSemilla(semilla: readonly RenglonDeAviso[] = SEMILLA_DE_AVISOS): string {
  const filas = semilla.map((x) => `  (${x.fila}, ${lit(x.categoria)}, ${lit(x.titulo_en)}, ${lit(x.titulo_es)}, ${x.encendido}, ${x.controlable}, ${x.nota ? lit(x.nota) : "null"})`);
  const celdas = semilla.flatMap((x) => x.celdas.map((cel) => `  (${x.fila}, ${lit(cel.columna)}, ${arr(cel.kinds)}, ${cel.campana}, ${cel.push})`));
  return [
    "insert into public.avisos_config (fila, categoria, titulo_en, titulo_es, encendido, controlable, nota) values",
    filas.join(",\n") + "\non conflict (fila) do nothing;",
    "insert into public.avisos_config_celdas (fila, columna, kinds, campana, push) values",
    celdas.join(",\n") + "\non conflict (fila, columna) do nothing;",
  ].join("\n");
}
