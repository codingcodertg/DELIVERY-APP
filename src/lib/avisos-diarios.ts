import { DUENO_PROFILE_ID } from "@/lib/dueno";
import type { NotifSeed } from "@/lib/notifications";
import { SITIO_ACTUAL, sitioPublico } from "@/lib/sitio";
import { DIA_DEL_AVISO_SEMANAL, HORAS_DEL_AVISO_SEMANAL } from "@/lib/aviso-semanal-metas";
import {
  KIND_MERMA_RESUMEN_DEL_DIA, KIND_SIN_FECHA_UNA_SEMANA,
} from "@/lib/avisos-matriz";

// ============================================================
// Los avisos DIARIOS de la matriz del dueño (2026-12-07). Los corre `/api/cron/avisos-diarios`, que pg_cron llama cada
// hora con un boleto de un solo uso (migración 386). Aquí solo el plan, sin base: lo prueba `avisos-diarios.test.ts`.
//
//   · Fila 2  (18:00 Texas): resumen del día si hoy se subió merma → gerentes de esa tienda + AP (todo `accounting`).
//   · Fila 16 (9:00 Texas): orden sin fecha de entrega a la semana de crearse → su vendedor, una sola vez por orden.
//   · Lunes 8:00 Texas (2026-12-12): el aviso semanal de metas a choferes y almacén (`aviso-semanal-metas.ts`).
//   · Domingo 21:00 Texas (2026-12-10): recordatorio al dueño de reiniciar el proyecto de Supabase (se colgaba cada
//     ~15 días). Campana + correo; ver `planReinicioDeSupabase`.
//
// pg_cron corre en UTC y Texas cambia de horario: por eso se llama CADA HORA y aquí se decide por la hora de Texas;
// cada trabajo se reclama una vez por día en `avisos_de_corte` (clave `diario:<trabajo>`), así un reintento no duplica.
// ============================================================

export const HORA_RESUMEN_DE_MERMA = 18;
export const HORA_AVISOS_DE_LA_MANANA = 9;

export const HORA_REINICIO_DE_SUPABASE = 21;

export type TrabajoDiario = "merma" | "sin_fecha" | "reinicio_supabase" | "metas_semana";

/** Qué trabajos tocan a esta hora de Texas (0–23). */
export function trabajosDeLaHora(hora: number, diaDeLaSemana?: string): TrabajoDiario[] {
  const t: TrabajoDiario[] = [];
  if (hora === HORA_RESUMEN_DE_MERMA) t.push("merma");
  if (hora === HORA_AVISOS_DE_LA_MANANA) t.push("sin_fecha");
  if (hora === HORA_REINICIO_DE_SUPABASE && diaDeLaSemana === "Sun") t.push("reinicio_supabase");
  // Lunes 8 AM de Texas (2026-12-12): el aviso semanal de metas (`aviso-semanal-metas.ts`). 9 y 10 solo reintentan:
  // el reclamo del día deja pasar una sola corrida que termine bien.
  if (diaDeLaSemana === DIA_DEL_AVISO_SEMANAL && HORAS_DEL_AVISO_SEMANAL.includes(hora)) t.push("metas_semana");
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

// ---- Recordatorio semanal: reiniciar Supabase (2026-12-10) ----------------------------------------------------------
// El proyecto (plan Micro) se colgaba cada ~15 días con 504 en todo el hub; un reinicio lo arreglaba. El dueño aprobó
// un recordatorio el domingo a las 9 PM de Texas. Va al dueño (`DUENO_DE_LOS_AVISOS_DE_SISTEMA`, o la variable
// AVISO_DUENO_ID) por la campana y por correo. No suena en el teléfono: hoy ningún admin tiene registro de push.

export const KIND_REINICIO_DE_SUPABASE = "supabase_restart_reminder";
/** El perfil del dueño (admin). Se puede cambiar con AVISO_DUENO_ID sin tocar el código. */
export const DUENO_DE_LOS_AVISOS_DE_SISTEMA = DUENO_PROFILE_ID;

export function duenoDeLosAvisos(env: Record<string, string | undefined> = process.env): string {
  return env.AVISO_DUENO_ID?.trim() || DUENO_DE_LOS_AVISOS_DE_SISTEMA;
}

export const PASOS_DEL_REINICIO_EN = "Supabase Dashboard → project iwhcsvgujydebdyllcqu → Settings → General → Restart project. It takes 2–3 minutes; the hub is down meanwhile, so do it while nobody works.";
export const PASOS_DEL_REINICIO_ES = "Supabase Dashboard → proyecto iwhcsvgujydebdyllcqu → Settings → General → Restart project. Tarda 2–3 minutos y el hub no responde mientras tanto: hazlo cuando nadie esté trabajando.";

export function planReinicioDeSupabase(dueno: string): NotifSeed[] {
  return [{
    user_id: dueno, delivery_id: null, order_no: null, kind: KIND_REINICIO_DE_SUPABASE,
    message: `Weekly reminder: restart the Supabase project. ${PASOS_DEL_REINICIO_EN}`,
    message_es: `Recordatorio semanal: reinicia el proyecto de Supabase. ${PASOS_DEL_REINICIO_ES}`,
  }];
}

/** El correo del recordatorio (asunto y texto, en español: el dueño usa el hub en español). */
export function correoDelReinicio(): { asunto: string; texto: string } {
  return {
    asunto: "RTG Hub: reinicia Supabase esta noche",
    texto: `Recordatorio semanal (domingo 9 PM).\n\n${PASOS_DEL_REINICIO_ES}\n\nDespués abre ${sitioPublico(SITIO_ACTUAL)}/api/salud-base : debe decir "ok": true.\n\n— RTG Hub`,
  };
}
