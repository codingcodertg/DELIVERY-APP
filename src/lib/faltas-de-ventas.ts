/**
 * Faltas de ventas: KPIs internos de cada vendedor (rama kpi-ventas, 2026-12-01).
 *
 * El dueño: «Un vendedor duplica una orden, pone una dirección mal — eso afecta la planeación. Son KPIs y reportes
 * internos que puedo hacer de la persona … se agregan a su expediente. NO se le mandan: interno, solo administración.»
 *
 * Sus respuestas: las faltas las REPORTA alguien (no se detectan solas); van al expediente de RR. HH. (una fila de
 * recruiting.hr_history con kind 'employee_sales_fault', como las amonestaciones); las ve SOLO el admin.
 *
 * Aquí lo que no toca la base: la lista de tipos (agregar uno = una línea en FAULT_TYPES), quién reporta, quién ve,
 * a quién se le carga la falta y la cuenta de los KPIs. Puro: sin React, sin red.
 */
import type { UserRole } from "@/lib/types";
import { diaEnBrownsville } from "@/lib/recruiting/hora-de-brownsville";

/** El tipo que se guarda en hr_history.kind. El tipo de FALTA va en `data.fault_type` (sin CHECK: se extiende aquí). */
export const KIND_FALTA_DE_VENTAS = "employee_sales_fault" as const;

export const FAULT_TYPES = [
  { id: "duplicate_order", en: "Duplicate order", es: "Orden duplicada" },
  { id: "wrong_address", en: "Wrong address", es: "Dirección equivocada" },
  { id: "not_rescheduling", en: "Not rescheduling / didn't fix", es: "No reprograma / no lo corrigió" },
  { id: "bad_delivery", en: "Bad delivery (order problem)", es: "Mala entrega (problema de la orden)" },
  { id: "wrong_phone", en: "Wrong phone", es: "Teléfono equivocado" },
  { id: "wrong_material", en: "Wrong material / quantity", es: "Material o cantidad equivocada" },
  { id: "last_minute_change", en: "Last-minute date change", es: "Cambio de fecha de último minuto" },
  { id: "cancellation", en: "Cancellation", es: "Cancelación" },
] as const;
export type TipoDeFalta = (typeof FAULT_TYPES)[number]["id"];

export function esTipoDeFalta(x: unknown): x is TipoDeFalta {
  return typeof x === "string" && FAULT_TYPES.some((f) => f.id === x);
}
export function etiquetaDeFalta(id: string, lang: "en" | "es"): string {
  const f = FAULT_TYPES.find((x) => x.id === id);
  return f ? f[lang] : id;
}

/** Quién puede REPORTAR: admin y gerente (`manager`), con Entregas. Logística ya no (decisión del dueño, rama
 *  faltas-roles). El chofer NO. Ventas, almacén y oficina tampoco. */
export const ROLES_QUE_REPORTAN: readonly UserRole[] = ["admin", "manager"];
export function puedeReportarFalta(u: { role?: string | null } | null | undefined): boolean {
  return !!u?.role && ROLES_QUE_REPORTAN.includes(u.role as UserRole);
}

/** Quién VE las faltas (KPIs, lista, expediente): solo el admin del hub (`profiles.role`, lo mismo que `is_admin()`). */
export function puedeVerFaltas(u: { role?: string | null } | null | undefined): boolean {
  return (u?.role ?? "").trim().toLowerCase() === "admin";
}

/** A quién se le carga: el vendedor asignado; si no hay, quien creó la orden. La MISMA regla para faltas y órdenes. */
export function responsableDeLaOrden(o: { assigned_sales_rep?: string | null; created_by?: string | null }): string | null {
  return o.assigned_sales_rep || o.created_by || null;
}

/** Los roles a los que se les puede cargar una falta elegida a mano. */
export const ROLES_RESPONSABLES: readonly string[] = ["sales", "manager", "accounting"];

/**
 * ¿Se le puede cargar la falta a esta persona? (revisión de seguridad): el vendedor asignado o quien creó la orden; o
 * un perfil ACTIVO (`left_at` nulo) con rol de ventas, gerente u oficina. Nunca un admin ni quien reporta.
 */
export function motivoResponsableInvalido(args: {
  candidato: { id: string; role: string | null; left_at: string | null } | null;
  orden: { assigned_sales_rep?: string | null; created_by?: string | null };
  reportaId: string;
}): string | null {
  const c = args.candidato;
  if (!c) return "That salesperson does not exist.";
  if (c.id === args.reportaId) return "You can't report a fault against yourself.";
  if ((c.role ?? "") === "admin") return "A fault can't be charged to an admin.";
  if (c.id === args.orden.assigned_sales_rep || c.id === args.orden.created_by) return null;
  if (c.left_at) return "That person is no longer active.";
  if (!ROLES_RESPONSABLES.includes(c.role ?? "")) return "Pick a salesperson, store manager or office person.";
  return null;
}

export const MAX_NOTA = 1000;
export function notaLimpia(s: string | null | undefined): string | null {
  const t = (s ?? "").trim().replace(/\s+/g, " ");
  return t ? t.slice(0, MAX_NOTA) : null;
}

/** Lo que se guarda en `hr_history.data` de una falta. */
export interface DatosDeFalta {
  fault_type: TipoDeFalta;
  delivery_id: string | null;
  order_label: string | null;
  order_date: string | null;
  customer: string | null;
  store: string | null;
  salesperson_id: string;
  salesperson_name: string | null;
}

/** Una falta leída (para KPIs y la lista). */
export interface Falta extends DatosDeFalta {
  id: string;
  at: string;
  reporter_name: string | null;
  note: string | null;
  /** Borrada por error (migración 368): la fila se queda en el expediente, marcada; los KPIs no la cuentan. */
  voided_at?: string | null;
  voided_by_name?: string | null;
  voided_reason?: string | null;
}

// ---------------------------------------------------------------------------------------------------------------
// Borrar una falta puesta por error (rama kpi-borrar-falta, migración 368): borrado SUAVE. La fila de hr_history no se
// quita: se marca con quién, cuándo y por qué (voided_*). Los KPIs y la tarjeta de la persona no la cuentan; el
// expediente la sigue enseñando, tachada, con el motivo. Solo el admin del hub, con motivo obligatorio.
// ---------------------------------------------------------------------------------------------------------------

/** ¿Está borrada? Sin la columna (368 sin aplicar) cuenta como viva. */
export function estaAnulada(f: { voided_at?: unknown } | null | undefined): boolean {
  return typeof f?.voided_at === "string" && f.voided_at !== "";
}
/** Las faltas que cuentan (las no borradas). */
export function faltasVivas<T extends { voided_at?: unknown }>(faltas: readonly T[]): T[] {
  return faltas.filter((f) => !estaAnulada(f));
}
export const MAX_MOTIVO_BORRADO = 500;
/** El motivo del borrado, limpio; null si viene vacío (y entonces no se borra). */
export function motivoDeBorrado(s: string | null | undefined): string | null {
  const t = (s ?? "").trim().replace(/\s+/g, " ");
  return t ? t.slice(0, MAX_MOTIVO_BORRADO) : null;
}
/** Quién puede borrar: el mismo que ve las faltas, el admin del hub. */
export const puedeBorrarFalta = (u: { role?: string | null } | null | undefined): boolean => puedeVerFaltas(u);

/** El texto del «detalle» del historial: «Orden duplicada · #1234 · 2026-11-30 · ACME». */
export function detalleDeFalta(d: Pick<DatosDeFalta, "fault_type" | "order_label" | "order_date" | "customer">, lang: "en" | "es" = "en"): string {
  return [etiquetaDeFalta(d.fault_type, lang), d.order_label ? "#" + d.order_label.replace(/^#/, "") : null, d.order_date, d.customer]
    .filter(Boolean).join(" · ");
}

// ---------------------------------------------------------------------------------------------------------------
// Fechas (día de Brownsville, America/Chicago)
// ---------------------------------------------------------------------------------------------------------------

export function diaDe(iso: string | Date): string {
  return diaEnBrownsville(typeof iso === "string" ? iso : iso.toISOString());
}
function sumaDias(dia: string, n: number): string {
  const t = Date.parse(dia + "T12:00:00Z") + n * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}
export function diasEntre(desde: string, hasta: string): number {
  return Math.round((Date.parse(hasta + "T12:00:00Z") - Date.parse(desde + "T12:00:00Z")) / 86_400_000) + 1;
}
export const DIAS_POR_DEFECTO = 30;
export const DIAS_MAX = 366;
/** Últimos 30 días, hoy incluido. */
export function rangoPorDefecto(ahora: Date = new Date()): { desde: string; hasta: string } {
  const hasta = diaDe(ahora);
  return { desde: sumaDias(hasta, -(DIAS_POR_DEFECTO - 1)), hasta };
}
export function rangoValido(desde: string, hasta: string): boolean {
  const re = /^\d{4}-\d{2}-\d{2}$/;
  if (!re.test(desde) || !re.test(hasta)) return false;
  const n = diasEntre(desde, hasta);
  return Number.isFinite(n) && n >= 1 && n <= DIAS_MAX;
}
/** El periodo anterior: los mismos días, justo antes. */
export function periodoAnterior(desde: string, hasta: string): { desde: string; hasta: string } {
  const n = diasEntre(desde, hasta);
  return { desde: sumaDias(desde, -n), hasta: sumaDias(desde, -1) };
}
export function enRango(dia: string | null | undefined, r: { desde: string; hasta: string }): boolean {
  return !!dia && dia >= r.desde && dia <= r.hasta;
}

// ---------------------------------------------------------------------------------------------------------------
// La cuenta
// ---------------------------------------------------------------------------------------------------------------

export interface OrdenParaKpi {
  created_at: string;
  store: string | null;
  assigned_sales_rep: string | null;
  created_by: string | null;
  is_training?: boolean | null;
}

export interface FilaDeKpi {
  personaId: string;
  nombre: string;
  porTipo: Record<TipoDeFalta, number>;
  total: number;
  ordenes: number;
  /** Faltas por cada 100 órdenes creadas en el rango. `null` sin órdenes (se pinta «—»). */
  por100: number | null;
  totalAnterior: number;
  /** total − totalAnterior. */
  diferencia: number;
  /** Cambio en %; `null` cuando antes eran 0 (no es un porcentaje). */
  cambioPct: number | null;
  /** Órdenes con «Dirección incorrecta» reportada por el chofer en el rango (`direccion-incorrecta-ventas.ts`). Aparte: no suma a `total`. */
  direccionIncorrecta: number;
}

const ceros = (): Record<TipoDeFalta, number> =>
  Object.fromEntries(FAULT_TYPES.map((f) => [f.id, 0])) as Record<TipoDeFalta, number>;

/**
 * Una fila por vendedor con faltas o con órdenes en el rango. La tienda (si se filtra) es la de la ORDEN, en las dos
 * partes de la cuenta. Las órdenes de entrenamiento no cuentan.
 */
export function calculaKpis(args: {
  faltas: readonly Pick<Falta, "at" | "fault_type" | "salesperson_id" | "salesperson_name" | "store">[];
  ordenes: readonly OrdenParaKpi[];
  desde: string; hasta: string;
  tienda?: string | null;
  nombres?: ReadonlyMap<string, string>;
  /** Por vendedor, ya filtradas por rango y tienda. */
  direccionIncorrecta?: ReadonlyMap<string, number>;
}): FilaDeKpi[] {
  const rango = { desde: args.desde, hasta: args.hasta };
  const antes = periodoAnterior(args.desde, args.hasta);
  const tienda = (args.tienda ?? "").trim();
  const deLaTienda = (s: string | null | undefined) => !tienda || (s ?? "") === tienda;
  const filas = new Map<string, FilaDeKpi>();
  const fila = (id: string, nombre?: string | null) => {
    let f = filas.get(id);
    if (!f) {
      f = { personaId: id, nombre: args.nombres?.get(id) ?? nombre ?? "—", porTipo: ceros(), total: 0, ordenes: 0, por100: null, totalAnterior: 0, diferencia: 0, cambioPct: null, direccionIncorrecta: 0 };
      filas.set(id, f);
    } else if (f.nombre === "—" && nombre) f.nombre = nombre;
    return f;
  };
  for (const x of args.faltas) {
    if (!x.salesperson_id || !deLaTienda(x.store)) continue;
    const dia = diaDe(x.at);
    if (enRango(dia, rango)) {
      const f = fila(x.salesperson_id, x.salesperson_name);
      if (esTipoDeFalta(x.fault_type)) f.porTipo[x.fault_type] += 1;
      f.total += 1;
    } else if (enRango(dia, antes)) {
      fila(x.salesperson_id, x.salesperson_name).totalAnterior += 1;
    }
  }
  for (const o of args.ordenes) {
    if (o.is_training || !deLaTienda(o.store)) continue;
    const id = responsableDeLaOrden(o);
    if (!id || !enRango(diaDe(o.created_at), rango)) continue;
    fila(id).ordenes += 1;
  }
  for (const [id, n] of args.direccionIncorrecta ?? []) if (n > 0) fila(id).direccionIncorrecta += n;
  const out = [...filas.values()].filter((f) => f.total > 0 || f.totalAnterior > 0 || f.ordenes > 0 || f.direccionIncorrecta > 0);
  for (const f of out) {
    f.por100 = f.ordenes > 0 ? Math.round((f.total / f.ordenes) * 1000) / 10 : null;
    f.diferencia = f.total - f.totalAnterior;
    f.cambioPct = f.totalAnterior > 0 ? Math.round((f.diferencia / f.totalAnterior) * 100) : null;
  }
  return out.sort((a, b) => b.total - a.total || a.nombre.localeCompare(b.nombre));
}

/** «▲ 2 (+50%)», «▼ 1 (−33%)», «= 0», «▲ 3 (new)». */
export function textoDeTendencia(f: Pick<FilaDeKpi, "diferencia" | "cambioPct" | "totalAnterior">, lang: "en" | "es" = "en"): string {
  if (f.diferencia === 0) return "= 0";
  const flecha = f.diferencia > 0 ? "▲" : "▼";
  const pct = f.cambioPct === null ? (lang === "es" ? "nuevo" : "new") : (f.cambioPct > 0 ? "+" : "−") + Math.abs(f.cambioPct) + "%";
  return `${flecha} ${Math.abs(f.diferencia)} (${pct})`;
}

// ---------------------------------------------------------------------------------------------------------------
// Demo (NEXT_PUBLIC_LOCAL_MODE): inventado, para ver las pantallas sin base.
// ---------------------------------------------------------------------------------------------------------------

export function faltasDemo(ahora: Date = new Date()): Falta[] {
  const hoy = diaDe(ahora);
  const mk = (n: number, dias: number, tipo: TipoDeFalta, id: string, nombre: string, store: string, orden: string, cliente: string, nota: string | null): Falta => ({
    id: "demo-falta-" + n, at: sumaDias(hoy, -dias) + "T16:00:00Z", fault_type: tipo, delivery_id: "demo-o-" + orden,
    order_label: orden, order_date: sumaDias(hoy, -dias + 1), customer: cliente, store, salesperson_id: id, salesperson_name: nombre,
    reporter_name: "Logistics Demo", note: nota,
  });
  return [
    mk(1, 2, "duplicate_order", "u-sales-1", "Francisca Demo", "RDZ Pharr", "10482", "ACME Builders", "Same order entered twice; second one not canceled."),
    mk(2, 5, "wrong_address", "u-sales-1", "Francisca Demo", "RDZ Pharr", "10455", "Casa Lopez", "Street number was wrong, driver lost 40 min."),
    mk(3, 9, "not_rescheduling", "u-sales-1", "Francisca Demo", "RDZ Pharr", "10410", "J. Garza", null),
    mk(4, 12, "wrong_phone", "u-sales-2", "Pedro Demo", "RDZ Edinburg", "10398", "Tile Pro LLC", "Phone number had 9 digits."),
    mk(5, 20, "last_minute_change", "u-sales-2", "Pedro Demo", "RDZ Edinburg", "10301", "M. Rivera", null),
    mk(6, 38, "duplicate_order", "u-sales-2", "Pedro Demo", "RDZ Edinburg", "10120", "Tile Pro LLC", null),
    mk(7, 40, "cancellation", "u-sales-2", "Pedro Demo", "RDZ Edinburg", "10101", "R. Salinas", null),
    mk(8, 45, "wrong_material", "u-sales-1", "Francisca Demo", "RDZ Pharr", "10050", "ACME Builders", null),
  ];
}
export function ordenesDemo(ahora: Date = new Date()): OrdenParaKpi[] {
  const hoy = diaDe(ahora);
  const out: OrdenParaKpi[] = [];
  const add = (n: number, id: string, store: string) => {
    for (let i = 0; i < n; i++) out.push({ created_at: sumaDias(hoy, -(i % 28)) + "T15:00:00Z", store, assigned_sales_rep: id, created_by: id });
  };
  add(42, "u-sales-1", "RDZ Pharr"); add(65, "u-sales-2", "RDZ Edinburg"); add(30, "u-sales-3", "RDZ Pharr");
  return out;
}
export const NOMBRES_DEMO: ReadonlyMap<string, string> = new Map([["u-sales-1", "Francisca Demo"], ["u-sales-2", "Pedro Demo"], ["u-sales-3", "Lucia Demo"]]);
