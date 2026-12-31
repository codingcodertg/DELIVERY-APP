/**
 * El historial de RR. HH. (D-734, migración 212): qué pasó, a quién, con qué activo, quién lo hizo y por qué.
 *
 * El dueño (2026-10-28): «todo tiene que quedar en un historial, que se mire, no se desactivó tal día por tal cosa».
 * Cada baja, reactivación, acceso al hub quitado o devuelto, y cada activo creado, editado, borrado, asignado, liberado o
 * respaldado deja una fila. Y las acciones deliberadas (liberar, respaldar, borrar) piden un motivo antes.
 *
 * Aquí lo que no toca la base: los tipos, las etiquetas, el texto de una fila y la regla del motivo.
 */
import { telefonoEstandar } from "./formato";

export const KINDS = [
  "employee_deactivated", "employee_leaving_edited", "employee_reactivated",
  "hub_access_removed", "hub_access_restored",
  "asset_created", "asset_edited", "asset_deleted", "asset_assigned", "asset_released", "asset_released_on_leaving",
  "asset_backed_up", "asset_status_changed",
  // D-936 (277): reasignar por puesto un activo que quedó libre (de quien se fue a quien entra).
  "asset_reassigned",
  // D-806 (227): la amonestación, dada por el admin o el gerente de RR. HH.; el motivo va en `reason`, la nota en `detail`.
  "employee_warning",
  // D-807 (228): la reprimenda, el grado siguiente; mismo sitio, mismos permisos.
  "employee_reprimand",
  // D-883 (247): los tres reportes de RR. HH. de Operaciones de almacén entran solos al expediente.
  "employee_insubordination", "employee_zone_infraction", "employee_positive_observation",
  // Alta en un clic (363): se aplicó el perfil de puesto (cuenta, apps, expediente, fichaje…); el detalle dice qué.
  "employee_profile_synced",
  // Faltas de ventas (365, kpi-ventas): las reporta admin/logística/gerente desde la orden; SOLO el admin las lee (RLS).
  // El tipo de falta, la orden y el vendedor van en `data` (ver lib/faltas-de-ventas.ts); la nota en `reason`.
  "employee_sales_fault",
  // Reportes de órdenes (476): se escriben en un canal privado del chat y SOLO los leen sus miembros (RLS), ni siquiera otro admin.
  // El tipo, la orden y de dónde vino van en `data` (ver lib/chat/reportes.ts); lo que pasó, en `reason`.
  "employee_order_report",
] as const;

/** D-807: las dos acciones disciplinarias del menú «Acciones del empleado» (Roberto: «give warning or reprimand»). */
export const ACCIONES_DISCIPLINARIAS = ["employee_warning", "employee_reprimand"] as const;
export type AccionDisciplinaria = (typeof ACCIONES_DISCIPLINARIAS)[number];
export function esAccionDisciplinaria(k: unknown): k is AccionDisciplinaria {
  return k === "employee_warning" || k === "employee_reprimand";
}
export type TipoDeHistorial = (typeof KINDS)[number];

export interface EntradaDeHistorial {
  id: string;
  at: string;
  kind: TipoDeHistorial;
  employee_id: string | null;
  employee_name: string | null;
  asset_id: string | null;
  asset_text: string | null;
  actor_id: string | null;
  actor_name: string | null;
  reason: string | null;
  detail: string | null;
  data: Record<string, unknown>;
  /** Falta de ventas (368) o reporte de orden (476) anulado: sigue aquí, marcado. */
  voided_at?: string | null;
  voided_by_name?: string | null;
  voided_reason?: string | null;
}

/** Lo que se escribe (lo demás lo pone el servidor: quién, cuándo, los nombres). */
export interface NuevaEntrada {
  kind: TipoDeHistorial;
  employeeId?: string | null;
  assetId?: string | null;
  assetText?: string | null;
  reason?: string | null;
  detail?: string | null;
  data?: Record<string, unknown>;
}

const ETIQUETAS: Record<TipoDeHistorial, { en: string; es: string }> = {
  employee_deactivated: { en: "Deactivated", es: "Dado de baja" },
  employee_leaving_edited: { en: "Leaving details edited", es: "Baja corregida" },
  employee_reactivated: { en: "Reactivated", es: "Reactivado" },
  hub_access_removed: { en: "Hub access removed", es: "Acceso al hub quitado" },
  hub_access_restored: { en: "Hub access restored", es: "Acceso al hub devuelto" },
  asset_created: { en: "Asset added", es: "Activo agregado" },
  asset_edited: { en: "Asset edited", es: "Activo editado" },
  asset_deleted: { en: "Asset deleted", es: "Activo borrado" },
  asset_assigned: { en: "Assigned", es: "Asignado" },
  asset_released: { en: "Released", es: "Liberado" },
  asset_released_on_leaving: { en: "Released (deactivation)", es: "Liberado (baja)" },
  asset_backed_up: { en: "Backed up", es: "Respaldado" },
  asset_status_changed: { en: "Status changed", es: "Estado cambiado" },
  asset_reassigned: { en: "Reassigned", es: "Reasignado" },
  employee_warning: { en: "Warning", es: "Amonestación" },
  employee_reprimand: { en: "Reprimand", es: "Reprimenda" },
  employee_insubordination: { en: "Insubordination (warehouse)", es: "Insubordinación (almacén)" },
  employee_zone_infraction: { en: "Zone infraction (warehouse)", es: "Infracción de zona (almacén)" },
  employee_positive_observation: { en: "Positive observation", es: "Observación positiva" },
  employee_profile_synced: { en: "Role profile applied", es: "Perfil de puesto aplicado" },
  employee_sales_fault: { en: "Sales fault", es: "Falta de ventas" },
  employee_order_report: { en: "Order report", es: "Reporte de orden" },
};

/** D-806: una amonestación necesita motivo (sin él no se registra); la nota es opcional. */
export const MIN_LETRAS_DE_MOTIVO = 5;
export function motivoDeAmonestacionValido(motivo: string | null | undefined): boolean {
  return (motivo ?? "").trim().length >= MIN_LETRAS_DE_MOTIVO;
}

export function etiquetaDeHistorial(kind: TipoDeHistorial, lang: "en" | "es"): string {
  return ETIQUETAS[kind][lang];
}

/** Las entradas que son del empleado (baja, alta, acceso) y no de un activo. */
export function esDeEmpleado(kind: TipoDeHistorial): boolean {
  return kind.startsWith("employee_") || kind.startsWith("hub_");
}

/** Lo mínimo que se acepta como motivo escrito: tres letras, como la razón de un rechazo (D-520). */
export const MINIMO_MOTIVO = 3;

export function motivoValido(s: string | null | undefined): boolean {
  return (s ?? "").trim().replace(/\s+/g, " ").length >= MINIMO_MOTIVO;
}

/** Las acciones que piden motivo y confirmación antes de hacerse (el dueño: «antes de hacer algo así tan deliberado
 *  como liberar»). Asignar y agregar no lo piden: se deshacen liberando o borrando. */
export const PIDEN_MOTIVO: readonly TipoDeHistorial[] = ["asset_released", "asset_backed_up", "asset_deleted", "hub_access_removed"];

/**
 * Una línea que cuenta la fila: «Dado de baja — Juan Pérez · motivo: …». Para la tabla, cada trozo va en su columna;
 * esto es para el tooltip, el CSV y las pruebas.
 */
export function textoDeEntrada(e: EntradaDeHistorial, lang: "en" | "es"): string {
  const partes = [etiquetaDeHistorial(e.kind, lang)];
  const sobre = [e.asset_text, e.employee_name].filter(Boolean).join(" → ");
  if (sobre) partes.push(sobre);
  if (e.detail) partes.push(e.detail);
  if (e.reason) partes.push((lang === "es" ? "motivo: " : "reason: ") + e.reason);
  return partes.join(" · ");
}

/** El texto con el que se guarda un activo en el historial: «✉️ ana@rdz…» o «📞 (956) 555-0123 ext. 12». El número va en
 * la forma única del hub (D-850) aunque la fila lo tenga guardado de antes («956-555-0123»). Las entradas YA escritas no
 * se reescriben: el historial cuenta lo que pasó y no se toca. */
export function textoDeActivoParaHistorial(a: { kind: "email" | "phone"; value: string; ext?: string | null }): string {
  if (a.kind === "email") return `✉️ ${a.value}`;
  return `📞 ${telefonoEstandar(a.value) || a.value}${a.ext ? ` ext. ${a.ext}` : ""}`;
}

/** Lo que cambió entre dos versiones de un activo, para `data` y para el detalle. */
export function cambiosDeActivo(antes: Record<string, unknown>, despues: Record<string, unknown>, campos: readonly string[]): Record<string, { de: unknown; a: unknown }> {
  const out: Record<string, { de: unknown; a: unknown }> = {};
  for (const c of campos) {
    const de = antes[c] ?? null, a = despues[c] ?? null;
    if (String(de ?? "") !== String(a ?? "")) out[c] = { de, a };
  }
  return out;
}

export function detalleDeCambios(cambios: Record<string, { de: unknown; a: unknown }>): string | null {
  const partes = Object.entries(cambios).map(([c, v]) => `${c}: ${v.de ?? "—"} → ${v.a ?? "—"}`);
  return partes.length ? partes.join(" · ") : null;
}


// ---- Ficha del empleado: el título cerrado de HISTORIAL (2026-12-10, el dueño: «abierto de inicio o con contador de faltas»).
/** Lo disciplinario que hace abrir solo el HISTORIAL: amonestación, reprimenda y los dos reportes negativos de almacén. */
export const KINDS_QUE_ABREN = ["employee_warning", "employee_reprimand", "employee_insubordination", "employee_zone_infraction"] as const;

export interface ResumenDelHistorial { total: number; faltas: number; amonestaciones: number; abrir: boolean }

/**
 * Cuenta lo del expediente para el título. Las faltas de ventas solo cuentan con `verFaltas` (admin del hub; la RLS de la 365
 * ya no se las da a nadie más, esto es la segunda llave). Una falta borrada (368) no cuenta. Abre solo con faltas o amonestaciones.
 */
export function resumenDelHistorial(
  filas: readonly { kind: string; voided_at?: string | null }[], { verFaltas }: { verFaltas: boolean },
): ResumenDelHistorial {
  const visibles = filas.filter((f) => verFaltas || f.kind !== "employee_sales_fault");
  const faltas = visibles.filter((f) => f.kind === "employee_sales_fault" && !f.voided_at).length;
  const amonestaciones = visibles.filter((f) => (KINDS_QUE_ABREN as readonly string[]).includes(f.kind)).length;
  return { total: visibles.length, faltas, amonestaciones, abrir: faltas + amonestaciones > 0 };
}

/** «HISTORIAL · 1 falta de ventas · 2 amonestaciones», o «HISTORIAL · 5 registros»; sin resumen (cargando), solo el título. */
export function tituloDelHistorial(r: ResumenDelHistorial | null, lang: "en" | "es"): string {
  const es = lang === "es";
  const base = es ? "HISTORIAL" : "HISTORY";
  if (!r) return base;
  const n = (k: number, en1: string, enN: string, es1: string, esN: string) => `${k} ${es ? (k === 1 ? es1 : esN) : (k === 1 ? en1 : enN)}`;
  const partes: string[] = [];
  if (r.faltas) partes.push(n(r.faltas, "sales fault", "sales faults", "falta de ventas", "faltas de ventas"));
  if (r.amonestaciones) partes.push(n(r.amonestaciones, "warning", "warnings", "amonestación", "amonestaciones"));
  if (!partes.length) partes.push(n(r.total, "record", "records", "registro", "registros"));
  return [base, ...partes].join(" · ");
}
