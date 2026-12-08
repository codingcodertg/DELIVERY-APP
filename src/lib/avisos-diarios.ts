import type { NotifSeed } from "@/lib/notifications";
import {
  KIND_MERMA_RESUMEN_DEL_DIA, KIND_SIN_FECHA_UNA_SEMANA, KIND_SIN_LLAMADAS_24H, KIND_SIN_LLAMADAS_24H_GERENTE,
} from "@/lib/avisos-matriz";

// ============================================================
// Los avisos DIARIOS de la matriz del dueño (2026-12-07). Los corre `/api/cron/avisos-diarios`, que pg_cron llama cada
// hora con un boleto de un solo uso (migración 386). Aquí solo el plan, sin base: lo prueba `avisos-diarios.test.ts`.
//
//   · Fila 2  (18:00 Texas): resumen del día si hoy se subió merma → gerentes de esa tienda + AP (todo `accounting`).
//   · Fila 16 (9:00 Texas): orden sin fecha de entrega a la semana de crearse → su vendedor, una sola vez por orden.
//   · Fila 21 (9:00 Texas, martes a sábado): vendedor sin llamadas ni notas de leads en 24 h → él, y un resumen a los
//     gerentes de su tienda. Domingo y lunes no: las 24 h de atrás caerían en el fin de semana.
//
// pg_cron corre en UTC y Texas cambia de horario: por eso se llama CADA HORA y aquí se decide por la hora de Texas;
// cada trabajo se reclama una vez por día en `avisos_de_corte` (clave `diario:<trabajo>`), así un reintento no duplica.
// ============================================================

export const HORA_RESUMEN_DE_MERMA = 18;
export const HORA_AVISOS_DE_LA_MANANA = 9;

export type TrabajoDiario = "merma" | "sin_fecha" | "sin_llamadas";

/** Qué trabajos tocan a esta hora de Texas (0–23) y este día de la semana (0 = domingo). */
export function trabajosDeLaHora(hora: number, diaDeLaSemana: number): TrabajoDiario[] {
  const t: TrabajoDiario[] = [];
  if (hora === HORA_RESUMEN_DE_MERMA) t.push("merma");
  if (hora === HORA_AVISOS_DE_LA_MANANA) {
    t.push("sin_fecha");
    if (diaDeLaSemana >= 2 && diaDeLaSemana <= 6) t.push("sin_llamadas");
  }
  return t;
}

interface Persona { id: string; role: string; store?: string | null; full_name?: string | null }

/** Fila 2: una fila por gerente de la tienda y por cada AP, con cuántos reportes de merma se subieron hoy. */
export function planResumenDeMerma(args: { mermaDeHoy: readonly { store: string | null }[]; personas: readonly Persona[] }): NotifSeed[] {
  const porTienda = new Map<string, number>();
  for (const m of args.mermaDeHoy) {
    const t = (m.store ?? "").trim() || "?";
    porTienda.set(t, (porTienda.get(t) ?? 0) + 1);
  }
  if (!porTienda.size) return [];
  const seeds: NotifSeed[] = [];
  const total = [...porTienda.values()].reduce((a, b) => a + b, 0);
  const detalle = [...porTienda.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([t, n]) => `${t}: ${n}`).join(", ");
  for (const p of args.personas) {
    if (p.role === "accounting") {
      seeds.push({
        user_id: p.id, delivery_id: null, order_no: null, kind: KIND_MERMA_RESUMEN_DEL_DIA,
        message: `Scrap today: ${total} report${total === 1 ? "" : "s"} (${detalle})`,
        message_es: `Merma de hoy: ${total} reporte${total === 1 ? "" : "s"} (${detalle})`,
      });
    } else if (p.role === "manager" && p.store && porTienda.has(p.store)) {
      const n = porTienda.get(p.store)!;
      seeds.push({
        user_id: p.id, delivery_id: null, order_no: null, kind: KIND_MERMA_RESUMEN_DEL_DIA,
        message: `Scrap today at ${p.store}: ${n} report${n === 1 ? "" : "s"}`,
        message_es: `Merma de hoy en ${p.store}: ${n} reporte${n === 1 ? "" : "s"}`,
      });
    }
  }
  return seeds;
}

export interface OrdenSinFecha { id: string; order_no: number | null; order_code?: string | null; created_by: string | null; assigned_sales_rep: string | null }

/** Fila 16: al vendedor (`assigned_sales_rep`, o quien la creó), menos las que ya tienen ese aviso. */
export function planSinFecha(args: { ordenes: readonly OrdenSinFecha[]; yaAvisadas: ReadonlySet<string> }): NotifSeed[] {
  const seeds: NotifSeed[] = [];
  for (const o of args.ordenes) {
    if (args.yaAvisadas.has(o.id)) continue;
    const dueno = o.assigned_sales_rep || o.created_by;
    if (!dueno) continue;
    const x = o.order_code ? `#${o.order_code}` : o.order_no != null ? `#${o.order_no}` : "";
    seeds.push({
      user_id: dueno, delivery_id: o.id, order_no: o.order_no, kind: KIND_SIN_FECHA_UNA_SEMANA,
      message: `Order ${x} still has no delivery date a week after it was created`,
      message_es: `La orden ${x} sigue sin fecha de entrega a una semana de crearse`,
    });
  }
  return seeds;
}

/** RingCentral escribe los nombres sin acentos («Briseno»); el perfil, con ellos («Briseño»). Se comparan sin acentos. */
export function nombreParaComparar(n: string | null | undefined): string {
  return String(n ?? "").normalize("NFD").replace(/[\u{300}-\u{36f}]/gu, "").trim().toLowerCase();
}

/** Fila 21: el vendedor sin llamadas ni notas de leads en 24 h, y un resumen a los gerentes de su tienda. */
export function planSinLlamadas(args: {
  vendedores: readonly Persona[];
  gerentes: readonly Persona[];
  /** Nombres (`nombreParaComparar`) con al menos una llamada de RingCentral en 24 h. */
  conLlamada: ReadonlySet<string>;
  /** Ids con al menos una nota de lead en 24 h. */
  conNota: ReadonlySet<string>;
}): NotifSeed[] {
  const sin = args.vendedores.filter((v) => !args.conNota.has(v.id) && !args.conLlamada.has(nombreParaComparar(v.full_name)));
  const seeds: NotifSeed[] = sin.map((v) => ({
    user_id: v.id, delivery_id: null, order_no: null, kind: KIND_SIN_LLAMADAS_24H,
    message: "No calls in the last 24 hours — follow up with your existing and prospect customers",
    message_es: "Sin llamadas en las últimas 24 horas — dale seguimiento a tus clientes y prospectos",
  }));
  for (const g of args.gerentes) {
    const suyos = sin.filter((v) => !!g.store && v.store === g.store).map((v) => (v.full_name ?? "?").trim());
    if (!suyos.length) continue;
    seeds.push({
      user_id: g.id, delivery_id: null, order_no: null, kind: KIND_SIN_LLAMADAS_24H_GERENTE,
      message: `No calls in 24 h — remind them to follow up: ${suyos.join(", ")}`,
      message_es: `Sin llamadas en 24 h — recuérdales dar seguimiento: ${suyos.join(", ")}`,
    });
  }
  return seeds;
}
